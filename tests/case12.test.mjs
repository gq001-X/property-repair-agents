import { sampleRecords } from '../completion.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { intake, advance, reviewDraft, supplement, auditReport, validate } from '../core.mjs'
import { demo } from '../demo.mjs'
import { RESPONSE_TIME_TABLE } from '../skills/emergency-triage-matcher/index.mjs'
import { urgentCases, ordinaryCases, boundaryCases } from './case12.samples.mjs'

for (const [text, rule] of urgentCases) {
  test('急修先提醒一次 · ' + text, async () => {
    let calls = 0
    const agents = {
      ...demo,
      ownership(context) {
        assert.equal(calls, 1)
        return demo.ownership(context)
      },
    }
    const ticket = await intake(text, agents, () => { calls++ })
    assert.ok(ticket.owner)
    assert.equal(calls, 1)
    assert.equal(ticket.risk.level, '急修')
    assert.ok(ticket.risk.basis.includes(rule))
    assert.ok(ticket.risk.basis.includes(RESPONSE_TIME_TABLE[rule].responseTime))
  })
}

for (const text of ordinaryCases) {
  test('无急修提醒 · ' + text, async () => {
    const ticket = await intake(text, demo)
    assert.equal(ticket.alerted, false)
    assert.equal(ticket.risk.level, '普通')
  })
}

for (const [text, rule, stage, trade] of boundaryCases) {
  test('路由与责任边界 · ' + text, async () => {
    const ticket = await intake(text, demo)
    assert.ok(ticket.owner.basis.includes(rule), ticket.owner.basis)
    assert.equal(ticket.stage, stage)
    assert.equal(ticket.dispatch?.trade, trade)
    if (stage !== '待确认派工') await assert.rejects(advance(ticket, '确认派工', demo))
  })
}

test('原单补齐位置后保留提醒和第一版草稿', async () => {
  let calls = 0
  const alert = () => { calls++ }
  const initial = await intake('电梯卡住了，两个人关在里面，要求赔偿', demo, alert)
  const ticket = await supplement(initial, '三号楼', demo, alert)
  assert.equal(calls, 1)
  assert.equal(ticket.id, initial.id)
  assert.equal(ticket.stage, '待确认派工')
  assert.equal(ticket.dispatch.trade, '电梯维保')
  assert.match(ticket.notice.draft, /管家审核/)
  assert.equal(ticket.noticeRevision, 2)
  assert.equal(initial.noticeRevision, 1)
  await assert.rejects(supplement(ticket, '二楼', demo))
})

test('最长受理范围内，末尾险情仍可触发提醒', async () => {
  const ticket = await intake('灯坏了，'.repeat(195) + '电梯里有人被困', demo)
  assert.equal(ticket.alerted, true)
  assert.match(ticket.risk.basis, /P-01/)
})

test('工单记录按序保存受限输入、规则、审核、草稿快照和原单返修', async () => {
  const ticket = await intake('三楼走廊灯坏了，联系张三 138-0000-0000，abc@example.com', demo)
  const draft = ticket.notice.draft
  reviewDraft(ticket, '退回修改', 1)
  reviewDraft(ticket, '保存修改', 1, draft + '请留意后续通知。')
  assert.throws(() => reviewDraft(ticket, '审核通过', 1))
  reviewDraft(ticket, '审核通过', 2)
  assert.throws(() => reviewDraft(ticket, '审核通过', 2))
  await advance(ticket, '确认派工', demo)
  assert.equal(ticket.reviewState, '待审核')
  await advance(ticket, '核验回访', demo, { records: sampleRecords(ticket, true, '未解决') })
  await advance(ticket, '确认返修', demo)
  const report = auditReport(ticket)
  assert.doesNotMatch(JSON.stringify(report), /张三|138-0000|13800000000|abc@/)
  const notices = report.records.filter(event => event.agent === 'notice')
  assert.deepEqual(notices.map(event => event.version.revision), [1, 2, 3, 4, 5])
  assert.equal(notices[0].output.draft, draft)
  assert.equal(notices[1].version.source, '管家修改')
  assert.ok(notices.every(event => event.version.template))
  const owner = report.records.find(event => event.agent === 'ownership')
  assert.deepEqual(Object.keys(owner.input), ['location', 'fault'])
  assert.equal(owner.rule, 'R-PUB-01')
  report.records.forEach((entry, index) => {
    assert.equal(entry.ticketId, ticket.id)
    assert.equal(entry.seq, index + 1)
    assert.ok(entry.rule && entry.input && entry.output)
  })
  notices[0].output.draft = '覆盖副本'
  assert.equal(ticket.log.find(event => event.agent === 'notice').output.draft, draft)
})

test('拒绝删除费用提示、承诺赔偿、泄露联系方式或承诺到场时间', async () => {
  const ticket = await intake('家里漏水，要求赔偿', demo)
  for (const draft of ['待核实', ...['我们一定赔偿', '明天上午到达', '联系138 0000 0000', '物业全额赔付', '您需要付费'].map(text => ticket.notice.draft + text)]) {
    assert.throws(() => reviewDraft(ticket, '保存修改', 1, draft))
    assert.equal(ticket.noticeRevision, 1)
  }
})

test('异常模块不能下调已识别的急修或绕过赔偿复核', async () => {
  const ticket = await intake('三号楼整栋断电了，要求赔偿', {
    ...demo, priority: () => ({ level: '普通', basis: '误判' }), notice: () => ({ draft: '我们一定赔偿' }),
  })
  assert.equal(ticket.alerted, true)
  assert.equal(ticket.stage, '待人工核实')
  assert.equal(ticket.notice, null)
  assert.equal(ticket.dispatch, undefined)
  assert.equal(ticket.log.filter(entry => entry.result === '转人工').length, 2)
})

test('回访模块失败时保留人工核实，禁止越过核验确认返修', async () => {
  const ticket = await intake('三楼走廊灯坏了', demo)
  await advance(ticket, '确认派工', demo)
  await advance(ticket, '核验回访', { ...demo, followup: () => null }, { records: sampleRecords(ticket, true, '未解决') })
  assert.equal(ticket.stage, '待人工核实')
  await assert.rejects(advance(ticket, '确认返修', demo))
})

test('委托单六项缺一不可，禁止跨模块读取联系方式', () => {
  const job = {
    agent: 'ownership', goal: '归属研判', context: { location: '走廊', fault: '灯坏' },
    permission: '只读建议', expected: ['scope', 'basis'], done: '字段齐全', failure: '转人工',
  }
  assert.doesNotThrow(() => validate(job))
  for (const key of ['goal', 'context', 'permission', 'expected', 'done', 'failure']) {
    assert.throws(() => validate({ ...job, [key]: undefined }))
  }
  assert.throws(() => validate({ ...job, context: { ...job.context, phone: '联系电话' } }))
})
