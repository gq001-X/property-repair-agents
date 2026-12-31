import { verifyCompletion } from './skills/completion-verifier/index.mjs'

// 序号在同一工单中唯一，刷新可恢复。返修后再次派工产生另一条确认记录。
export function lastDispatch(ticket) {
  const entry = ticket.log.findLast(row => row.agent === '管家演示' && row.result === '确认派工')
  return entry && entry.ticketId === ticket.id ? 'R-' + entry.seq : null
}

// 仅供本机课堂按钮生成模拟记录。外部记录必须原样核对，不能补写或替换它们的编号。
export function sampleRecords(ticket, proof, feedback) {
  const link = { ticketId: ticket.id, repairId: lastDispatch(ticket) }
  const proofId = proof === true ? 'P-' + (ticket.log.length + 1) : null
  return {
    repair: { ...link, status: '已完工', proofId },
    proof: proofId ? { ...link, proofId, verified: true } : null,
    callback: { ...link, proofId, feedback },
  }
}

// 不把工作台对象、自由备注、附件和联系方式交给 Agent 或写入审计记录。
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value) ? value : null
function pick(row, fields) {
  return row == null ? null : Object.freeze({
    ticketId: id(row.ticketId), repairId: id(row.repairId),
    proofId: row.proofId == null ? null : id(row.proofId) ?? '', ...fields,
  })
}

export function completionContext(ticket, review) {
  const source = review?.records
  const answer = source?.callback?.feedback
  const records = source == null ? null : Object.freeze({
    repair: pick(source.repair, { status: source.repair?.status === '已完工' ? '已完工' : '待核实' }),
    proof: pick(source.proof, { verified: source.proof?.verified === true }),
    callback: pick(source.callback, { feedback: ['已解决', '未解决', '未回复'].includes(answer) ? answer : null }),
  })
  return { ticketId: ticket.id, repairId: lastDispatch(ticket), records }
}

export function latestCompletion(ticket) {
  const entry = ticket.log.findLast(row => row.agent === 'followup')
  if (!entry || entry.input?.repairId !== lastDispatch(ticket)) return null
  return entry
}

export function confirmable(ticket, action) {
  const entry = latestCompletion(ticket)
  if (!entry || entry.ticketId !== ticket.id || entry.input.ticketId !== ticket.id || entry.result !== '完成') return false
  const check = verifyCompletion(entry.input)
  return action === '确认结单' ? check.canClose && entry.output?.suggestion === '结单'
    : action === '确认返修' && check.needsRework && entry.output?.suggestion === '返修'
}
