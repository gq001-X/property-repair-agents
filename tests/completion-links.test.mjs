import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, intake, auditReport, resolveManual, evidenceOptions, splitTicket } from '../core.mjs'
import { followupInstruction } from '../agents/followup.mjs'
import { demo } from '../demo.mjs'
import { lastDispatch, latestCompletion, sampleRecords } from '../completion.mjs'
import { readBoard } from '../board.mjs'
import { verifyCompletion } from '../skills/completion-verifier/index.mjs'

async function dispatched() {
  const ticket = await intake('三楼走廊灯坏了', demo)
  await advance(ticket, '确认派工', demo)
  return ticket
}
const review = (t, records, agents = demo) => advance(t, '核验回访', agents, { records })
const amend = (t, records) => resolveManual(t, { records, evidence: evidenceOptions.补交回访[0] }, demo)
const reload = t => readBoard({ getItem: () => JSON.stringify({ tickets: [t], activeId: t.id }) }).tickets[0]

for (const part of ['repair', 'proof', 'callback']) {
  for (const [key, code] of [['ticketId', 'WRONG_TICKET'], ['repairId', 'WRONG_REPAIR'], ['proofId', 'WRONG_PROOF']]) {
    test('三方核对 · ' + part + ' 的 ' + key + ' 单独不符时拦截', async () => {
      const t = await dispatched()
      const records = sampleRecords(t, true, '已解决')
      records[part][key] = 'OTHER'
      await review(t, records)
      assert.equal(t.stage, '待人工核实')
      assert.equal(latestCompletion(t).verification.code, code)
      assert.equal(latestCompletion(t).input.records[part][key], 'OTHER')
      assert.match(followupInstruction(code), { WRONG_TICKET: /当前工单/, WRONG_REPAIR: /最近一次派工/, WRONG_PROOF: /凭据号/ }[code])
      await assert.rejects(advance(t, '确认结单', demo))
    })
  }
}

for (const [name, code, change] of [
  ['缺少维修单', 'NO_REPAIR', r => { delete r.repair }],
  ['缺少回访单', 'NO_CALLBACK', r => { delete r.callback }],
  ['引用的凭据不存在', 'MISSING_REFERENCE', r => { delete r.proof }],
  ['维修仍在进行', 'NOT_FINISHED', r => { r.repair.status = '维修中' }],
  ['字符串不能作为已核实标记', 'NO_PROOF', r => { r.proof.verified = 'true' }],
  ['回访没有工单号', 'WRONG_TICKET', r => { delete r.callback.ticketId }],
  ['空白凭据号不能互相印证', 'WRONG_PROOF', r => { for (const row of Object.values(r)) row.proofId = ' ' }],
]) {
  test('资料异常 · ' + name, async () => {
    const t = await dispatched()
    const records = sampleRecords(t, true, '已解决')
    change(records)
    await review(t, records)
    assert.equal(latestCompletion(t).verification.code, code)
    assert.equal(t.reason, latestCompletion(t).verification.reason)
    assert.equal(t.stage, '待人工核实')
  })
}

test('缺少派工锚点、只有布尔值或显式空记录均不能结单', async () => {
  const t = await dispatched()
  assert.equal(verifyCompletion({ records: sampleRecords(t, true, '已解决') }).code, 'NO_DISPATCH')
  const flags = { proof: true, feedback: '已解决' }
  await advance(t, '核验回访', demo, flags)
  assert.equal(t.stage, '待人工核实')
  assert.equal(latestCompletion(t).result, '转人工')
  await assert.rejects(resolveManual(t, { ...flags, records: null, evidence: evidenceOptions.补交回访[0] }, demo))
})

test('别单整套记录即使相互一致，也不能用于本单', async () => {
  const a = await dispatched(), b = await dispatched()
  await review(a, sampleRecords(b, true, '已解决'))
  assert.equal(latestCompletion(a).verification.code, 'WRONG_TICKET')
  assert.equal(b.stage, '已派工')
})

test('同一原单下的子单不能互用回访结果或错误触发返修', async () => {
  const root = await intake('三号楼电梯里有两人被困，二号楼整栋停电', demo)
  const [a, b] = await splitTicket(root, evidenceOptions.分单核实[0], demo)
  for (const child of [a, b]) await advance(child, '确认派工', demo)
  const records = sampleRecords(a, true, '已解决')
  records.callback = sampleRecords(b, true, '未解决').callback
  await review(a, records)
  assert.equal(latestCompletion(a).verification.code, 'WRONG_TICKET')
  await assert.rejects(advance(a, '确认返修', demo))
})

test('返修重派后原单号不变，但首轮资料不能用于第二轮', async () => {
  const t = await dispatched()
  const first = sampleRecords(t, true, '未解决')
  await review(t, first)
  await advance(t, '确认返修', demo)
  await advance(t, '确认派工', demo)
  assert.equal(first.repair.ticketId, t.id)
  assert.notEqual(first.repair.repairId, lastDispatch(t))
  assert.equal(latestCompletion(t), null)
  first.callback.feedback = '已解决'
  await review(t, first)
  assert.equal(latestCompletion(t).verification.code, 'WRONG_REPAIR')
  await amend(t, sampleRecords(t, true, '已解决'))
  assert.equal(t.stage, '待确认结单')
  await advance(t, '确认结单', demo)
  assert.equal(t.stage, '已结单')
})

test('串单补交须复验，刷新后可确认且完整保留两次失败和成功记录', async () => {
  const t = await dispatched()
  const mixed = sampleRecords(t, true, '已解决')
  mixed.proof.ticketId = 'DEMO-OTHER'
  await review(t, mixed)
  await amend(t, mixed)
  assert.equal(t.stage, '待人工核实')
  await amend(t, sampleRecords(t, true, '已解决'))
  const restored = reload(t)
  assert.equal(restored.stage, '待确认结单')
  await advance(restored, '确认结单', demo)
  const rows = auditReport(restored).records.filter(x => x.agent === 'followup')
  assert.deepEqual(rows.map(x => x.verification.code), ['WRONG_TICKET', 'WRONG_TICKET', 'MATCH'])
  assert.equal(rows[0].input.records.proof.ticketId, 'DEMO-OTHER')
  assert.equal(rows[2].input.records.proof.ticketId, t.id)
})

test('只读委托不传附件或备注，提交后的外部修改不改动审计快照', async () => {
  const t = await dispatched(), r = sampleRecords(t, true, '已解决')
  r.proof.note = '联系人和附件'
  r.callback.extra = '其他信息'
  let context
  await review(t, r, { ...demo, followup: input => { context = input; return demo.followup(input) } })
  assert.ok(Object.isFrozen(context.records) && Object.isFrozen(context.records.proof))
  assert.equal(context.records.proof.note, undefined)
  r.proof.ticketId = 'OTHER'
  assert.equal(latestCompletion(t).input.records.proof.ticketId, t.id)
  assert.doesNotMatch(JSON.stringify(auditReport(t)), /联系人和附件|其他信息/)
})

test('Agent 强行建议结单时，调度器独立复核并记录降级', async () => {
  const t = await dispatched()
  await review(t, sampleRecords(t, false, '已解决'), { ...demo, followup: () => ({ suggestion: '结单' }) })
  assert.equal(t.stage, '待人工核实')
  assert.match(t.reason, /建议与本轮核验不符/)
  assert.equal(latestCompletion(t).result, '转人工')
})

test('结单前再次检查记录，旧版缺少依据的待确认工单刷新后转补交', async () => {
  const t = await dispatched()
  await review(t, sampleRecords(t, true, '已解决'))
  latestCompletion(t).input.records.proof.ticketId = 'OTHER'
  await assert.rejects(advance(t, '确认结单', demo), /重新核对/)
  latestCompletion(t).input = { proof: true, feedback: '已解决' }
  const restored = reload(t)
  assert.equal(restored.stage, '待人工核实')
  assert.equal(restored.needsFollowup, true)
  await amend(restored, sampleRecords(restored, true, '已解决'))
  assert.equal(restored.stage, '待确认结单')
})
