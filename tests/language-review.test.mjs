import test from 'node:test'
import assert from 'node:assert/strict'
import { intake, auditReport, reviewDraft, supplement } from '../core.mjs'
import { demo } from '../demo.mjs'
import { assessPriority } from '../skills/emergency-triage-matcher/index.mjs'

for (const [description, rule] of [
  ['3号楼电梯卡住了，里面还有我和孩子', 'P-01'],
  ['3号楼电梯停了，里面还有个小孩', 'P-01'],
  ['电梯门不开，俩人还在里面', 'P-01'],
  ['电梯卡住，人还在里面', 'P-01'],
  ['电梯不动，我和孩子都在里面', 'P-01'],
  ['电梯把两个人关里面了', 'P-01'],
  ['厨房水管漏个不停，影响两户', 'P-04'],
  ['家里水龙头一直在漏，影响两户', 'P-04'],
  ['厨房水管滴个不停', 'P-04'],
]) {
  test('口语险情在受理和分级均命中 · ' + description, async () => {
    const order = []
    const t = await intake(description, {
      ...demo,
      ownership(input) { order.push('责任'); return demo.ownership(input) },
    }, () => order.push('提醒'))
    assert.deepEqual(order, ['提醒', '责任'])
    assert.match(t.risk.basis, new RegExp(rule))
    assert.equal(assessPriority({ fault: description }).ruleId, rule)
  })
}

test('不推测“我和孩子”的实际人数，后续补录不重复提醒', async () => {
  const t = await intake('3号楼电梯卡住了，里面还有我和孩子', demo)
  assert.equal(t.fields.impact, '')
  assert.match(t.fields.questions.join(''), /多少人/)
  const next = await supplement(t, '共两人', demo, () => assert.fail('重复提醒'))
  assert.equal(next.fields.impact, '两人')
  assert.equal(next.stage, '待确认派工')
})

test('活动漏点与非水管描述区分', async () => {
  assert.equal((await intake('厨房的水管在往外漏', demo)).alerted, true)
  assert.equal((await intake('厨房水管没有往外漏', demo)).alerted, false)
})

for (const text of [
  '电梯停了，里面没人，外面有我和孩子', '电梯卡住了，我和孩子在外面',
  '电梯没有卡住，里面有我和孩子', '电梯卡住了，里面没有人',
  '电梯里只有个小孩，电梯运行正常', '电梯按钮坏了，里面有孩子',
  '三号楼电梯卡住了，二号楼电梯里有我和孩子', '厨房水管没有漏个不停',
  '三号楼电梯卡住了，里面还有我的包', '电梯门不开，里面有我们的小推车',
]) {
  test('否定与跨位置对照 · ' + text, async () => {
    const t = await intake(text, demo)
    assert.equal(t.alerted, false)
    assert.equal(t.risk.level, '普通')
  })
}

test('同时提供公共和户内位置时保留冲突证据并交管家核实', async () => {
  const t = await intake('家里公共洗手间灯坏了，影响多人', demo)
  assert.equal(t.owner.scope, '待核实')
  assert.match(t.owner.basis, /R-MANUAL-CONFLICT/)
  assert.equal(t.stage, '待人工核实')
})

for (const [place, scope] of [
  ['公共洗手间', '公共'], ['共用卫生间', '公共'], ['自用洗手间', '户内'], ['家里', '户内'],
]) {
  test('区域属性 · ' + place, async () => {
    const t = await intake('五号楼' + place + '灯坏了，影响多人', demo)
    assert.equal(t.fields.location, '五号楼' + place)
    assert.equal(t.owner.scope, scope)
  })
}

for (const sentence of [
  '损失我们全赔。', '本次维修免费。', '请先付300元。', '请先付３００元。', '师傅下午三点准时来。',
  '物业将全额承担本次费用。', '我们会报销维修费。', '您无需支付任何费用。', '我们一定给你赔钱。',
  '我们的维修不收取任何费用。', '30分钟内师傅会来。', '明天维修人员来处理。',
]) {
  test('费用单退回后仍不可写入违规版本 · ' + sentence, async () => {
    const t = await intake('家里漏水，要求赔偿', demo)
    reviewDraft(t, '退回修改', 1)
    const before = auditReport(t)
    assert.throws(() => reviewDraft(t, '保存修改', 1, t.notice.draft + sentence), /赔偿|费用|到场/)
    assert.deepEqual(auditReport(t), before)
  })
}

for (const sentence of [
  '您反馈的维修费用问题将由管家负责核实。', '费用由管家负责审核。', '管家负责复核维修费明细。',
  '今天收到您的反馈，15:30 已登记。', '师傅今天来电询问进度。', '请等待费用复核结果。',
]) {
  test('事实与转交核实 · ' + sentence, async () => {
    const t = await intake('家里漏水，要求赔偿', demo)
    reviewDraft(t, '保存修改', 1, t.notice.draft + sentence)
    reviewDraft(t, '审核通过', 2)
    assert.equal(t.reviewState, '审核通过')
  })
}
