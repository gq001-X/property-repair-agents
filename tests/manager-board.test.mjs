import { sampleRecords } from '../completion.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  intake, supplement, advance, reviewDraft, auditReport, splitTicket, closeParent,
  reviewKind, resolveManual, backupTrades, evidenceOptions,
} from '../core.mjs'
import { demo } from '../demo.mjs'
import { BOARD_KEY, listTickets, boardStats, agentSteps, saveBoard, readBoard } from '../board.mjs'

const normal = '三楼走廊灯坏了'
const mixed = '三号楼电梯里有两人被困，二号楼整栋停电'
const splitProof = evidenceOptions.分单核实[0]
const ownership = { evidence: evidenceOptions.核实研判[0], scope: '户内' }
const backup = { evidence: evidenceOptions.协调增援[0], trade: '水暖工' }
const feedback = (t, proof = true, answer = '已解决') => ({
  evidence: evidenceOptions.补交回访[0], records: sampleRecords(t, proof, answer),
})
const copy = obj => JSON.parse(JSON.stringify(obj))

async function finish(t) {
  await advance(t, '确认派工', demo)
  await advance(t, '核验回访', demo, feedback(t))
  await advance(t, '确认结单', demo)
}

function memoryStore() {
  const store = new Map()
  return {
    getItem: key => store.get(key),
    setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key),
  }
}

test('管家查验归属、匹配增援、确认派工、核验再结单均沿用原编号与费用提示', async () => {
  const t = await intake('家里漏水，要求赔偿', demo)
  const id = t.id
  assert.equal(reviewKind(t), '核实研判')
  await resolveManual(t, ownership, demo)
  assert.equal(t.owner.scope, '户内')
  assert.equal(t.risk.level, '急修')
  assert.equal(reviewKind(t), '协调增援')
  assert.deepEqual(backupTrades(t), ['水暖工'])
  await resolveManual(t, backup, demo)
  assert.equal(t.stage, '待确认派工')
  assert.match(t.dispatch.candidate, /模拟增援班组/)
  assert.equal(t.noticeRevision, 3)
  await finish(t)
  assert.equal(t.stage, '已结单')
  assert.equal(t.id, id)
  const { records } = auditReport(t)
  assert.ok(records.every((r, i) => r.seq === i + 1 && r.ticketId === id))
  assert.ok(records.filter(r => r.agent === 'notice').every(r => r.output.draft.includes('管家审核')))
  assert.equal(records.filter(r => r.result === '模拟值班提醒').length, 1)
  assert.ok(records.some(r => r.agent === '管家演示' && r.output.scope === '户内' && r.input.evidence === ownership.evidence))
  await assert.rejects(resolveManual(t, ownership, demo))
})

test('无依据、擅降风险或不匹配的增援工种均不会改变原单', async () => {
  const t = await intake('家里漏水，要求赔偿', demo)
  const before = copy(t)
  for (const bad of [{ scope: '公共' }, { ...ownership, level: '普通' }, { ...ownership, scope: '无' }, backup]) {
    await assert.rejects(resolveManual(t, bad, demo))
    assert.deepEqual(copy(t), before)
  }
  await resolveManual(t, ownership, demo)
  await assert.rejects(resolveManual(t, { ...backup, trade: '电工' }, demo))
  await assert.rejects(advance(t, '确认派工', demo))
  assert.equal(t.stage, '待人工核实')
})

test('分级与归属模块均故障时有降级证据，急修不可降为普通', async () => {
  const fail = () => { throw Error('模拟异常') }
  const t = await intake('三号楼整栋停电', { ...demo, ownership: fail, priority: fail })
  const steps = agentSteps(t)
  assert.equal(steps.filter(s => s.state === '异常转人工').length, 2)
  assert.ok(t.alerted)
  await assert.rejects(resolveManual(t, { ...ownership, level: '普通' }, demo))
  await resolveManual(t, { ...ownership, scope: '公共', level: '急修' }, demo)
  assert.equal(t.stage, '待确认派工')
  assert.equal(t.dispatch.trade, '电工')
  assert.equal(agentSteps(t).find(s => s.key === 'priority').state, '急修')
  assert.equal(agentSteps(t).flatMap(s => s.events).filter(e => e.result === '转人工').length, 2)
})

test('派工失败只能人工协调匹配的工种，不能选休班人员', async () => {
  const t = await intake(normal, { ...demo, dispatch: () => null })
  assert.equal(reviewKind(t), '协调增援')
  await assert.rejects(resolveManual(t, { ...backup, trade: '模拟电工 B' }, demo))
  await resolveManual(t, { ...backup, trade: '电工' }, demo)
  assert.equal(t.stage, '待确认派工')
  assert.equal(agentSteps(t).find(s => s.key === 'dispatch').state, '已增援')
})

test('告知失败可人工起草，沿用全部校验与审核限制', async () => {
  const t = await intake('家里漏水，要求赔偿', { ...demo, notice: () => null })
  assert.equal(t.reviewState, '需人工起草')
  assert.throws(() => reviewDraft(t, '人工起草', 0, '损失我们全赔。'))
  assert.throws(() => reviewDraft(t, '人工起草', 0, '请等待。'))
  reviewDraft(t, '人工起草', 0, (await intake('家里漏水，要求赔偿', demo)).notice.draft)
  assert.equal(t.noticeRevision, 1)
  assert.throws(() => reviewDraft(t, '人工起草', 0, '覆盖'))
  reviewDraft(t, '审核通过', 1)
  assert.equal(t.reviewState, '审核通过')
})

for (const [proof, answer] of [[false, '已解决'], [true, '未回复']]) {
  test('回访资料不足不能改派或提前结单，可补交 · ' + proof + answer, async () => {
    const t = await intake(normal, demo)
    await advance(t, '确认派工', demo)
    await advance(t, '核验回访', demo, feedback(t, proof, answer))
    assert.equal(reviewKind(t), '补交回访')
    await assert.rejects(resolveManual(t, backup, demo))
    await assert.rejects(resolveManual(t, { evidence: evidenceOptions.补交回访[0], proof: 'true', feedback: '已解决' }, demo))
    await resolveManual(t, feedback(t, proof, answer), demo)
    await assert.rejects(advance(t, '确认结单', demo))
    await resolveManual(t, feedback(t), demo)
    assert.equal(t.stage, '待确认结单')
    await advance(t, '确认结单', demo)
    assert.equal(t.stage, '已结单')
  })
}

test('回访故障后补交未解决反馈，进入原单返修', async () => {
  const t = await intake(normal, demo)
  await advance(t, '确认派工', demo)
  await advance(t, '核验回访', { ...demo, followup: () => null }, feedback(t))
  await resolveManual(t, feedback(t, true, '未解决'), demo)
  assert.equal(t.stage, '待确认返修')
  await advance(t, '确认返修', demo)
  await finish(t)
  assert.equal(t.stage, '已结单')
})

for (const text of [mixed, '二号楼整栋停电，三号楼电梯里有两人被困', '三号楼电梯里有两人被困，整栋停电']) {
  test('困梯与断电完整保留，分开派工、关联结单 · ' + text, async () => {
    const messages = []
    const t = await intake(text, demo, msg => messages.push(msg))
    assert.equal(t.dispatch, undefined)
    assert.equal(messages.length, 1)
    assert.match(messages[0], /三号楼电梯/)
    assert.match(messages[0], /整栋停电/)
    await assert.rejects(advance(t, '确认派工', demo))
    await assert.rejects(splitTicket(t, '', demo))
    await assert.rejects(resolveManual(t, ownership, demo))
    const children = await splitTicket(t, splitProof, demo)
    assert.equal(children.length, 2)
    assert.deepEqual(auditReport(t).childIds, children.map(c => c.id))
    assert.ok(children.every(c => auditReport(c).parentId === t.id))
    assert.equal(children.flatMap(c => c.log).filter(r => r.result === '模拟值班提醒').length, 0)
    const lift = children.find(c => c.dispatch.trade === '电梯维保')
    const power = children.find(c => c.dispatch.trade === '电工')
    assert.equal(lift.fields.location, '三号楼电梯')
    assert.equal(lift.fields.impact, '两人')
    assert.equal(power.fields.location, text.includes('二号楼') ? '二号楼' : '三号楼')
    assert.match(power.risk.basis, /P-05/)
    assert.equal(power.fields.impact, '整栋')
    await assert.rejects(splitTicket(t, splitProof, demo))
    await finish(lift)
    await assert.rejects(closeParent(t, children, demo))
    await assert.rejects(closeParent(t, [lift, lift], demo))
    await finish(power)
    await assert.rejects(closeParent(t, [lift, { ...power, parentId: '其他工单' }], demo))
    await closeParent(t, children, demo)
    assert.equal(t.stage, '已结单')
    await assert.rejects(closeParent(t, children, demo))
  })
}

test('多梯拆分后仅向人数缺失的子单追问，沿用原单提醒', async () => {
  const t = await intake('1号楼1号电梯里有人被困，2号楼2号电梯有3人被困，要求赔偿', demo)
  const [a, b] = await splitTicket(t, splitProof, demo)
  assert.equal(a.stage, '待补充')
  assert.equal(b.stage, '待确认派工')
  const next = await supplement(a, '有两人', demo, () => assert.fail('重复提醒'))
  assert.equal(next.stage, '待确认派工')
  assert.equal(next.fields.impact, '两人')
  assert.equal(next.parentId, t.id)
  assert.match(next.notice.draft, /管家审核/)
})

test('看板按原报修统计，按编号、状态、位置、险情检索并恢复关联', async () => {
  const t = await intake(mixed, demo)
  const children = await splitTicket(t, splitProof, demo)
  const old = await intake(normal, demo)
  await finish(old)
  const all = [t, ...children, old]
  assert.deepEqual(boardStats(all), { total: 2, active: 1, urgent: 1, closed: 1 })
  assert.equal(listTickets(all, '急修中').length, 3)
  assert.equal(listTickets(all, '待确认派工').length, 2)
  assert.equal(listTickets(all, '已结单', old.id.slice(-6).toUpperCase())[0], old)
  assert.equal(listTickets(all, '处理中', '二号楼').length, 2)
  assert.equal(listTickets(all, '全部', '停电').length, 2)
  const storage = memoryStore()
  saveBoard(storage, all, children[1].id)
  const board = readBoard(storage)
  assert.equal(board.activeId, children[1].id)
  assert.deepEqual(board.tickets, copy(all))
  storage.removeItem(BOARD_KEY)
  assert.deepEqual(readBoard(storage), { tickets: [], activeId: null })
})

test('看板数据损坏、断链与存储空间不足可识别，避免误用残缺记录', async () => {
  const s = memoryStore()
  const t = await intake(mixed, demo)
  await splitTicket(t, splitProof, demo)
  for (const raw of ['坏记录', '{}', JSON.stringify({ activeId: t.id, tickets: [t] })]) {
    s.setItem(BOARD_KEY, raw)
    assert.throws(() => readBoard(s))
  }
  assert.throws(() => saveBoard({ setItem() { throw Error('空间不足') } }, [t], t.id), /空间不足/)
})

test('刷新后原单仍能关联停梯和载人证据，缓存不含原始描述及联系方式', async () => {
  const s = memoryStore()
  const t = await intake('报修人张三，电话 138-0000-0000，abc@example.com，3号楼电梯卡在五楼', demo)
  saveBoard(s, [t], t.id)
  assert.doesNotMatch(s.getItem(BOARD_KEY), /报修人|张三|138-0000|13800000000|abc@|卡在五楼/)
  const next = await supplement(readBoard(s).tickets[0], '里面有两个人', demo)
  assert.equal(next.id, t.id)
  assert.equal(next.alerted, true)
  assert.equal(next.fields.location, '3号楼五楼电梯')
})

test('协作图根据日志展示并行研判、阻塞、模拟提醒、版本和确认结果', async () => {
  assert.equal(agentSteps().filter(s => s.state === '待执行').length, 6)
  const t = await intake('电梯里有人被困', demo)
  const step = key => agentSteps(t).find(s => s.key === key)
  assert.equal(step('dispatch').state, '已暂缓')
  assert.equal(step('priority').events[0].result, '模拟值班提醒')
  assert.ok(step('priority').events[0].seq < step('ownership').seq)
  reviewDraft(t, '审核通过', 1)
  assert.equal(step('notice').state, '审核通过')
  const next = await supplement(t, '三号楼，里面有两人', demo)
  await finish(next)
  const completed = agentSteps(next)
  assert.ok(completed.every(s => s.events.length && s.seq === s.events.at(-1).seq))
  assert.equal(completed.at(-1).state, '确认结单')
})
