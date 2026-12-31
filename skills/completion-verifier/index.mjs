// 只看当前工单的一次派工。工单和派工编号来自调度日志，不能由待验资料指定。
const replies = new Set(['已解决', '未解决', '未回复'])
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value)
const stop = (code, reason) => ({ code, reason, canClose: false, needsRework: false })

// 从演示批次中组装待验资料。先按可信的派工锚点筛选，再按凭据号查找。
export function associateCompletionRecords(context, batch) {
  const { ticketId, repairId } = context ?? {}
  if (!validId(ticketId) || !validId(repairId)) {
    return { records: null, code: 'NO_DISPATCH' }
  }

  const { repairs, proofs, callbacks } = batch ?? {}
  if (![repairs, proofs, callbacks].every(Array.isArray)) {
    return { records: null, code: 'INVALID_BATCH' }
  }

  const sameDispatch = row => row?.ticketId === ticketId && row.repairId === repairId
  const matchingRepairs = repairs.filter(sameDispatch)
  const matchingCallbacks = callbacks.filter(sameDispatch)
  if (matchingRepairs.length > 1 || matchingCallbacks.length > 1) {
    return { records: null, code: matchingRepairs.length > 1 ? 'AMBIGUOUS_REPAIR' : 'AMBIGUOUS_CALLBACK' }
  }

  const [repair = null] = matchingRepairs
  const [callback = null] = matchingCallbacks
  const proofId = repair?.proofId
  const matchingProofs = validId(proofId)
    ? proofs.filter(row => sameDispatch(row) && row.proofId === proofId)
    : []
  if (matchingProofs.length > 1) return { records: null, code: 'AMBIGUOUS_PROOF' }

  const records = { repair, proof: matchingProofs[0] ?? null, callback }
  return { records, code: verifyCompletion({ ticketId, repairId, records }).code }
}

export function verifyCompletion(context) {
  const { ticketId, repairId, records } = context ?? {}
  const { repair, proof, callback } = records ?? {}
  if (!validId(ticketId) || !validId(repairId)) return stop('NO_DISPATCH', '缺少有效工单号或本轮派工记录')
  if (!repair) return stop('NO_REPAIR', '缺少维修记录')
  if (!callback) return stop('NO_CALLBACK', '缺少回访记录')

  // 先验来源，再读结论。串单或串轮次的“未解决”也不能触发本单返修。
  const items = [['维修记录', repair], ['回访记录', callback]]
  if (proof != null) items.push(['完工凭据', proof])
  for (const [label, row] of items) {
    if (row.ticketId !== ticketId) return stop('WRONG_TICKET', label + '与当前工单号不符')
    if (row.repairId !== repairId) return stop('WRONG_REPAIR', label + '不属于本轮维修')
  }
  if (repair.status !== '已完工') return stop('NOT_FINISHED', '维修记录尚未确认完工')
  if (proof != null && (!validId(proof.proofId) || repair.proofId !== proof.proofId ||
    callback.proofId !== proof.proofId)) return stop('WRONG_PROOF', '维修、凭据与回访引用的凭据号不一致')
  if (proof == null && (repair.proofId != null || callback.proofId != null)) {
    return stop('MISSING_REFERENCE', '记录引用的完工凭据未找到')
  }
  if (!replies.has(callback.feedback)) return stop('INVALID_REPLY', '住户反馈缺失或无效')
  if (callback.feedback === '未解决') {
    return { code: 'REWORK', reason: '本轮回访仍有故障，请在原工单确认返修', canClose: false, needsRework: true }
  }
  if (proof?.verified !== true) return stop('NO_PROOF', '缺少已核实的完工凭据')
  if (callback.feedback === '未回复') return stop('NO_REPLY', '住户未回复，请再次回访')
  return { code: 'MATCH', reason: '三项记录相符，住户确认已解决', canClose: true, needsRework: false }
}
