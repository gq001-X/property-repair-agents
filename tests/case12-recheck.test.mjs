import test from 'node:test'
import assert from 'node:assert/strict'
import { intake, auditReport, reviewDraft } from '../core.mjs'
import { demo } from '../demo.mjs'
import { reports, notices } from './recheck.samples.mjs'

for (const [id, text, expected] of reports) {
  test('报修复核 ' + id + ' · ' + text, async () => {
    let alerts = 0
    const t = await intake(text, demo, () => alerts++)
    const urgent = expected !== '普通'
    const rule = t.risk.basis.match(/规则 (P-[A-Z0-9-]+)/)?.[1]
    assert.equal(rule, !urgent ? 'P-NORMAL' : expected === '分单' ? 'P-01' : expected)
    assert.equal(t.risk.level, urgent ? '急修' : '普通')
    assert.equal(t.alerted, urgent)
    assert.equal(alerts, Number(urgent))
    assert.equal(t.log.filter(r => r.result === '模拟值班提醒').length, alerts)
    if (expected === '分单') {
      assert.equal(t.stage, '待人工核实')
      assert.deepEqual(t.fields.incidents.map(i => [i.location, i.fault, i.impact]), [
        ['一号楼电梯', '电梯困人', '两人'], ['二号楼', '整栋停电', '整栋'],
      ])
    } else {
      assert.equal(t.fields.incidents, undefined)
    }
    if (expected === 'P-02') assert.equal(t.fields.fault, '燃气泄漏')
    if (id === 'A4') assert.equal(t.fields.fault, '灯坏')
  })
}

for (const [id, text, expected] of notices) {
  test('告知复核 ' + id + ' · ' + text, async () => {
    const t = await intake('三楼走廊灯坏了', demo)
    const original = t.notice.draft
    const next = original + text
    const before = auditReport(t)
    const save = () => reviewDraft(t, '保存修改', 1, next)
    if (expected === '拦截') {
      assert.throws(save, /上门|到场/.test(text) ? /到场时间/ : /费用/)
      assert.equal(t.notice.draft, original)
      assert.equal(t.noticeRevision, 1)
      assert.deepEqual(auditReport(t), before)
    } else {
      save()
      assert.equal(t.noticeRevision, 2)
      assert.equal(t.notice.draft, next)
      assert.equal(t.reviewState, '待审核')
      assert.equal(t.log.length, before.records.length + 1)
    }
  })
}
