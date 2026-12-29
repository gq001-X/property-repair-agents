import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, auditReport, intake, reviewDraft, supplement } from '../core.mjs'
import { demo } from '../demo.mjs'
import { assessPriority } from '../skills/emergency-triage-matcher/index.mjs'
import { matchTrades } from '../skills/dispatch-schedule-matcher/index.mjs'

// 同一报修拆开填写时，急修结论和一次填完一致，留痕中不夹带报修原文。
for (const [first, detail] of [
  ['3号楼电梯卡在五楼', '里面有两个人'],
  ['三号楼电梯突然停了', '轿厢内还有两名乘客'],
  ['二号电梯卡在五楼', '里面有两个人'],
]) {
  test('原单补录仍可识别困梯 · ' + first, async () => {
    let alerts = 0
    const notify = () => alerts++
    const initial = await intake(first, demo, notify)
    assert.equal(initial.alerted, false)
    const next = await supplement(initial, detail, demo, notify)
    const once = await intake(first + '，' + detail, demo)
    assert.equal(next.id, initial.id)
    assert.equal(alerts, 1)
    assert.match(next.risk.basis, /P-01/)
    assert.deepEqual(next.fields, once.fields)
    assert.equal(next.dispatch.trade, '电梯维保')
  })
}

test('多轮补录保留梯号、费用和停梯证据，不导出原文或联系方式', async () => {
  let alerts = 0
  const notify = () => alerts++
  const original = await intake('报修人张三 13800000000，二号电梯突然停了，要求赔偿', demo, notify)
  const second = await supplement(original, '里面有两个人，联系 test@example.com', demo, notify)
  assert.equal(second.alerted, true)
  const last = await supplement(second, '三号楼', demo, notify)
  assert.equal(last.fields.location, '三号楼二号电梯')
  assert.equal(last.fields.money, true)
  assert.equal(last.noticeRevision, 3)
  assert.equal(alerts, 1)
  assert.doesNotMatch(JSON.stringify([last, auditReport(last)]), /报修人|张三|13800000000|test@|突然停了/)
})

test('先补楼栋再描述轿厢，停梯证据保留在原单', async () => {
  const t = await supplement(await intake('电梯卡住', demo), '3号楼，轿厢里有两人', demo)
  assert.equal(t.fields.location, '3号楼电梯')
  assert.match(t.risk.basis, /P-01/)
})

test('首报与补录的长度限制分别生效', async () => {
  const ticket = await intake('三号楼电梯卡在五楼'.padStart(800, '啊'), demo)
  await assert.rejects(supplement(ticket, '啊'.repeat(601), demo), /600/)
  const next = await supplement(ticket, '里面有两个人'.padStart(600, '啊'), demo)
  assert.equal(next.risk.level, '急修')
})

for (const [left, right] of [
  ['1号楼1号电梯', '2号楼1号电梯'],
  ['一栋1单元A梯', '一栋2单元A梯'],
  ['1号楼电梯', '2号楼电梯'],
]) {
  test('跨楼栋或单元独立判定 · ' + left + ' / ' + right, async () => {
    const no = left + '没人被困'
    const yes = right + '卡在五楼，里面有两个人'
    for (const text of [no + '，' + yes, yes + '；' + no]) {
      const ticket = await intake(text, demo)
      assert.equal(assessPriority({ fault: text }).ruleId, 'P-01')
      assert.equal(ticket.alerted, true)
      assert.equal(ticket.fields.location, right.replace(/(1号电梯|A梯|电梯)$/, '五楼$1'))
      assert.equal(ticket.fields.impact, '两个人')
    }
    const unrelated = await intake(left + '卡住，' + right + '正常，里面有两个人', demo)
    assert.equal(unrelated.alerted, false)
  })
}

test('楼号单独成句时，新楼栋不拼到上一梯的位置中', async () => {
  const t = await intake('1号楼，1号电梯卡在五楼，里面有两个人，2号楼，1号电梯正常', demo)
  assert.equal(t.fields.location, '1号楼五楼1号电梯')
  assert.equal(t.fields.impact, '两个人')
})

test('轿厢外等候的人数不计入被困人数', async () => {
  const t = await intake('3号楼电梯卡住了，电梯外有3个人，轿厢里还有两人', demo)
  assert.equal(t.fields.impact, '两人')
  const unknown = await intake('3号楼电梯里有人被困，影响三户', demo)
  assert.equal(unknown.alerted, true)
  assert.match(unknown.fields.questions.join(''), /多少人/)
})

test('同一部电梯再次发生险情，只统计上次解困后的人数', async () => {
  const t = await intake('三号楼电梯里有两人被困，乘客已全部脱困，现在电梯又卡住了，里面有3人', demo)
  assert.equal(t.fields.impact, '3人')
  assert.match(t.risk.basis, /P-01/)
})

for (const tail of ['外面没人', '门外没有人', '电梯外无人', '外面没人被困']) {
  test('外部无人不抵消轿厢内的两人 · ' + tail, async () => {
    const ticket = await intake('3号楼电梯卡住了，轿厢里还有两人，' + tail, demo)
    assert.equal(ticket.alerted, true)
    assert.match(ticket.risk.basis, /P-01/)
    assert.equal(ticket.fields.impact, '两人')
  })
}

test('明确厢内无人仍保持普通，历史否定不覆盖新发生的停梯', async () => {
  for (const text of ['电梯卡住，里面没人，外面有人', '电梯停在五楼，确认轿厢内无人', '电梯卡住，里面有人，但无人被困']) {
    assert.equal((await intake(text, demo)).alerted, false, text)
  }
  assert.equal((await intake('一号电梯昨天没人被困，今天突然停在五楼，里面有2人', demo)).alerted, true)
  assert.equal((await intake('3号楼电梯从昨天就卡住了，里面还有两人', demo)).alerted, true)
  assert.equal((await intake('3号楼电梯卡住了，轿厢里还有两人外面没人', demo)).alerted, true)
})

test('两梯同时困人逐梯记录、一次预警、暂停单一派工', async () => {
  const calls = []
  const ticket = await intake('1号楼1号电梯里有2人被困，2号楼2号电梯内也有3人被困', demo, msg => calls.push(msg))
  const lifts = [{ location: '1号楼1号电梯', impact: '2人' }, { location: '2号楼2号电梯', impact: '3人' }]
  assert.deepEqual(ticket.fields.trappedLifts, lifts)
  assert.equal(calls.length, 1)
  for (const { location, impact } of lifts) {
    assert.ok(calls[0].includes(location) && calls[0].includes(impact))
  }
  assert.equal(ticket.stage, '待人工核实')
  assert.match(ticket.reason, /逐梯|分别/)
  assert.equal(ticket.dispatch, undefined)
  await assert.rejects(advance(ticket, '确认派工', demo))
  const report = auditReport(ticket)
  assert.deepEqual(report.records.find(r => r.agent === 'intake').output.trappedLifts, lifts)
  assert.equal(report.records.filter(r => r.result === '模拟值班提醒').length, 1)
})

test('重复同一部电梯不重复计数，另一部人数不详也保留记录', async () => {
  const t = await intake('3号楼A梯有人被困，B梯也有人被困，A梯门打不开', demo)
  assert.deepEqual(t.fields.trappedLifts.map(item => item.location), ['3号楼A梯', '3号楼B梯'])
  assert.equal(t.stage, '待人工核实')
  assert.match(t.reason, /人数/)
})

test('补录同号异楼的第二处困人时，保留两处记录且不重复提醒', async () => {
  let alerts = 0
  const notify = () => alerts++
  const initial = await intake('1号楼1号电梯里有人被困', demo, notify)
  const updated = await supplement(initial, '2号楼1号电梯里也有3人被困', demo, notify)
  assert.equal(alerts, 1)
  assert.equal(updated.stage, '待人工核实')
  assert.deepEqual(auditReport(updated).records.filter(r => r.agent === 'intake').at(-1).output.trappedLifts, [
    { location: '1号楼1号电梯', impact: '人数待核实' }, { location: '2号楼1号电梯', impact: '3人' },
  ])
})

for (const text of [
  '三楼走廊灯坏了，四楼电梯里有两位乘客被困',
  '三楼走廊灯坏了四楼电梯里有两位乘客被困',
  '四楼电梯里有两位乘客被困，三楼走廊灯坏了',
  '三楼走廊灯坏了，四楼电梯卡住了，里面有两位乘客',
]) {
  test('工单位置与急修现象一致 · ' + text, async () => {
    const ticket = await intake(text, demo)
    assert.equal(ticket.fields.location, '四楼电梯')
    assert.equal(ticket.fields.impact, '两位乘客')
    assert.equal(ticket.dispatch.trade, '电梯维保')
  })
}

test('火情和燃气使用各自描述里的位置', async () => {
  assert.equal((await intake('三楼走廊灯坏了，厨房着火了', demo)).fields.location, '厨房')
  assert.equal((await intake('厨房没有漏水，但走廊闻到很浓的煤气味', demo)).fields.location, '走廊')
})

test('卫生间被困保留急修提醒并按门锁故障推荐，不匹配电梯', async () => {
  const text = '卫生间门坏了，人被困在卫生间里，影响一人'
  const ticket = await intake(text, demo)
  assert.equal(ticket.alerted, true)
  assert.equal(ticket.risk.level, '急修')
  assert.doesNotMatch(ticket.risk.basis, /P-01|电梯/)
  assert.equal(ticket.dispatch.trade, '门锁维修工')
  assert.equal(matchTrades(text).some(x => x.trade === '电梯维保'), false)
  assert.equal(assessPriority({ fault: text }).level, '急修')
})

test('无明确设施的被困转人工，不擅自认定为困梯', async () => {
  const t = await intake('厨房有人被困，影响一人', demo)
  assert.equal(t.alerted, true)
  assert.equal(t.stage, '待人工核实')
  assert.notEqual(t.dispatch?.trade, '电梯维保')
  assert.doesNotMatch(t.risk.basis, /电梯/)
})

test('有人被锁在卫生间与单独的门锁故障分别分级', async () => {
  const t = await intake('卫生间门打不开，有人被锁在里面，影响一人', demo)
  assert.match(t.risk.basis, /P-U-01/)
  assert.equal(t.dispatch.trade, '门锁维修工')
  assert.equal((await intake('卫生间门打不开，影响一户', demo)).alerted, false)
})

for (const text of [
  '师傅将在15:30上门。', '师傅将在三点到场。', '预计１８：００抵达。', '明天上午到达。',
  '我们会在15:30到。', '物业承担全部维修费。',
  '物业会赔偿全部损失。', '维修费由物业承担。', '维修费共200元。', '本次维修不收费。',
]) {
  test('普通单和费用单在保存时均拦截 · ' + text, async () => {
    for (const report of ['三楼走廊灯坏了', '家里漏水，要求赔偿']) {
      const t = await intake(report, demo)
      const before = auditReport(t)
      assert.throws(() => reviewDraft(t, '保存修改', 1, t.notice.draft + text), /到场时间|费用|赔偿/)
      assert.deepEqual(auditReport(t), before)
    }
  })
}

test('事实时间、进度说明与保留审核提示的草稿可正常保存和审核', async () => {
  const t = await intake('家里漏水，要求赔偿', demo)
  reviewDraft(t, '保存修改', 1, t.notice.draft + '维修进展会另行通知。师傅今天收到您的反馈，15:30 已登记。')
  reviewDraft(t, '审核通过', 2)
  assert.equal(t.reviewState, '审核通过')
})
