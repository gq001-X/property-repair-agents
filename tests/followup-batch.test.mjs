import test from 'node:test'
import assert from 'node:assert/strict'
import { followup, reviewFollowupBatch } from '../agents/followup.mjs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { associateCompletionRecords } from '../skills/completion-verifier/index.mjs'
import { advance, intake } from '../core.mjs'
import { demo } from '../demo.mjs'
import { lastDispatch, latestCompletion } from '../completion.mjs'

const agents = { ...demo, followup }
const anchor = { ticketId: 'T-DEMO', repairId: 'R-2' }

function sampleBatch(context = anchor, feedback = '已解决') {
  const reference = { ...context, proofId: 'P-1' }
  return {
    repairs: [{ ...reference, status: '已完工' }],
    proofs: [{ ...reference, verified: true }],
    callbacks: [{ ...reference, feedback }],
  }
}

test('按工单和派工轮次从混合批次查找三份资料并接入调度器', async () => {
  const ticket = await intake('三楼走廊灯坏了', agents)
  await advance(ticket, '确认派工', agents)
  const context = { ticketId: ticket.id, repairId: lastDispatch(ticket) }
  const current = sampleBatch(context)
  const otherTicket = sampleBatch({ ...context, ticketId: 'T-OTHER' }, '未解决')
  const otherRound = sampleBatch({ ...context, repairId: 'R-OLD' }, '未回复')
  const batch = Object.freeze(Object.fromEntries(Object.keys(current).map(key => [
    key, Object.freeze([...otherTicket[key], ...otherRound[key], ...current[key]].map(Object.freeze)),
  ])))
  const { records, code } = associateCompletionRecords(context, batch)
  assert.equal(code, 'MATCH')
  assert.strictEqual(records.repair, current.repairs[0])
  assert.strictEqual(records.proof, current.proofs[0])
  assert.strictEqual(records.callback, current.callbacks[0])
  await advance(ticket, '核验回访', agents, { records })
  assert.equal(ticket.stage, '待确认结单')
  assert.equal(latestCompletion(ticket).verification.code, 'MATCH')
  await advance(ticket, '确认结单', agents)
  assert.equal(ticket.stage, '已结单')
})

for (const [key, code] of [
  ['repairs', 'AMBIGUOUS_REPAIR'],
  ['proofs', 'AMBIGUOUS_PROOF'],
  ['callbacks', 'AMBIGUOUS_CALLBACK'],
]) {
  test('拒绝批次内重复关联 ' + key, () => {
    const batch = sampleBatch()
    batch[key].push({ ...batch[key][0] })
    assert.deepEqual(associateCompletionRecords(anchor, batch), { records: null, code })
    const result = reviewFollowupBatch(anchor, batch)
    assert.equal(result.records, null)
    assert.equal(result.code, code)
    assert.equal(result.suggestion, '补资料')
    assert.match(result.instruction, /请管家核对本轮/)
  })
}

test('同号凭据属于其他工单或旧轮次时，不能替代缺失凭据', () => {
  const batch = sampleBatch()
  const [proof] = batch.proofs
  batch.proofs = [{ ...proof, ticketId: 'T-OTHER' }, { ...proof, repairId: 'R-OLD' }]
  const { records, code } = associateCompletionRecords(anchor, batch)
  assert.equal(code, 'MISSING_REFERENCE')
  assert.equal(records.proof, null)
  assert.deepEqual(followup({ ...anchor, records }), { suggestion: '补资料' })
})

test('按维修记录查找凭据后，仍需单独核对回访所引用的凭据号', () => {
  const batch = sampleBatch()
  batch.callbacks[0].proofId = 'P-OTHER'
  batch.proofs.push({ ...batch.proofs[0], proofId: 'P-OTHER' })
  const { records, code } = associateCompletionRecords(anchor, batch)
  assert.equal(code, 'WRONG_PROOF')
  assert.equal(records.proof.proofId, 'P-1')
})

test('本轮未回复或故障未解决的核验结果分别为补资料和返修', () => {
  for (const [feedback, expected, suggestion] of [
    ['未回复', 'NO_REPLY', '补资料'],
    ['未解决', 'REWORK', '返修'],
  ]) {
    const { records, code } = associateCompletionRecords(anchor, sampleBatch(anchor, feedback))
    assert.equal(code, expected)
    assert.deepEqual(followup({ ...anchor, records }), { suggestion })
  }
})

test('缺少可信派工锚点或批次字段无效时拒绝关联', () => {
  assert.deepEqual(associateCompletionRecords({}, sampleBatch()), { records: null, code: 'NO_DISPATCH' })
  assert.deepEqual(associateCompletionRecords(anchor, {}), { records: null, code: 'INVALID_BATCH' })
})

test('答辩脚本可独立运行，复现原单返修重派、资料补全与人工结单', () => {
  const script = fileURLToPath(new URL('../skills/completion-verifier/demo.mjs', import.meta.url))
  const rows = execFileSync(process.execPath, [script], { encoding: 'utf8' })
    .trim().split('\n').map(line => JSON.parse(line))
  assert.equal(new Set(rows.map(row => row.ticketId)).size, 1)
  assert.notEqual(rows[0].repairId, rows[1].repairId)
  assert.deepEqual(rows.map(row => [row.code, row.suggestion, row.stage]), [
    ['REWORK', '返修', '待确认返修'],
    ['NO_REPAIR', '补资料', '已派工'],
    ['AMBIGUOUS_CALLBACK', '补资料', '已派工'],
    ['MISSING_REFERENCE', '补资料', '已派工'],
    ['NO_REPLY', '补资料', '已派工'],
    ['MATCH', '结单', '待确认结单'],
    ['MATCH', '结单', '已结单'],
  ])
})
