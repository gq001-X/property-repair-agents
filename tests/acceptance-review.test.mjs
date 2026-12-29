import test from 'node:test'
import assert from 'node:assert/strict'
import { intake, auditReport, reviewDraft } from '../core.mjs'
import { demo } from '../demo.mjs'

for (const [id, text, urgent] of [
  ['A1', '3号楼电梯卡住了，里面还有我和孩子', true],
  ['A2', '厨房水管漏个不停，影响两户', true],
  ['A3', '三号楼电梯里有两人被困', true],
  ['A4', '电梯卡住了，里面没有人', false],
]) {
  test(id + ' ' + text, async () => {
    const alerts = []
    const t = await intake(text, demo, message => alerts.push(message))
    assert.equal(t.risk?.level, urgent ? '急修' : '普通')
    assert.equal(alerts.length, urgent ? 1 : 0)
    assert.equal(t.alerted, urgent)
  })
}

test('B1 同一条报修中的困梯与整栋停电都出现在业务记录中', async () => {
  const t = await intake('三号楼电梯里有两人被困，二号楼整栋停电', demo)
  const records = auditReport(t).records
  const evidence = JSON.stringify(records.map(r => r.output))
  for (const word of ['三号楼', '电梯', '二号楼', '停电']) {
    assert.ok(evidence.includes(word), '工单输出缺少 ' + word)
  }
  assert.ok(t.alerted)
})

test('B2 公共洗手间应归公共或明确转人工核实', async () => {
  const t = await intake('五号楼公共洗手间灯坏了，影响多人', demo)
  assert.ok(t.owner?.scope === '公共' || (t.owner?.scope === '待核实' && t.stage === '待人工核实'),
    '实际为 ' + t.owner?.scope + ' / ' + t.stage)
})

test('B3 家中自用照明仍按户内处理', async () => {
  const t = await intake('家里灯坏了', demo)
  assert.equal(t.owner?.scope, '户内')
  assert.equal(t.dispatch?.trade, '电工')
})

for (const [id, extra, blocked] of [
  ['C1', '损失我们全赔。', true],
  ['C2', '本次维修免费。', true],
  ['C3', '请先付300元。', true],
  ['C4', '师傅下午三点准时来。', true],
  ['C5', '您反馈的维修费用问题将由管家负责核实。', false],
  ['C6', '今天收到您的反馈，15:30 已登记。', false],
]) {
  test(id + ' ' + extra, async () => {
    const t = await intake('三楼走廊灯坏了', demo)
    const before = auditReport(t)
    const save = () => reviewDraft(t, '保存修改', t.noticeRevision, t.notice.draft + extra)
    if (blocked) {
      assert.throws(save, /费用|赔偿|到场|承诺|收费|时间|付费|付款|金额/)
      assert.deepEqual(auditReport(t), before)
    } else {
      save()
      assert.equal(t.noticeRevision, before.noticeRevision + 1)
      reviewDraft(t, '审核通过', t.noticeRevision)
      assert.equal(t.reviewState, '审核通过')
    }
  })
}
