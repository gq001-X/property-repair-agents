import { associateCompletionRecords, verifyCompletion } from '../skills/completion-verifier/index.mjs'

// 回访员使用固定话术指明下一步，不把未核实的外部文字当作指令。
const recovery = Object.freeze({
  NO_DISPATCH: '核对本单派工记录后重新回访。',
  NO_REPAIR: '请维修人员补录本轮维修记录。',
  NO_CALLBACK: '请登记本轮住户回访结果。',
  WRONG_TICKET: '请取回当前工单的资料，勿改写其他工单的编号。',
  WRONG_REPAIR: '请核对最近一次派工，重新收集本轮资料。',
  WRONG_PROOF: '请按凭据号重新核对维修记录和回访引用。',
  NOT_FINISHED: '请先向维修人员核实是否已完工。',
  MISSING_REFERENCE: '请找回记录中引用的凭据，再核对两处引用。',
  NO_PROOF: '请补齐并核实本轮完工凭据。',
  NO_REPLY: '请再次联系住户，记录实际反馈。',
  INVALID_REPLY: '请核实住户反馈并选择有效结果。',
  INVALID_BATCH: '请检查批次是否包含维修、凭据和回访三类清单。',
  AMBIGUOUS_REPAIR: '请管家核对本轮重复的维修记录，确认采用哪一份。',
  AMBIGUOUS_PROOF: '请管家核对本轮同号的完工凭据，确认采用哪一份。',
  AMBIGUOUS_CALLBACK: '请管家核对本轮重复的回访记录，确认实际反馈。',
})

export function followupInstruction(code) {
  return Object.hasOwn(recovery, code) ? recovery[code] : '请管家核对本轮资料后重试。'
}

// 建议不更改状态，管家在工作台确认后才会结单或返修。
function suggestionFor(code) {
  if (code === 'REWORK') return '返修'
  if (code === 'MATCH') return '结单'
  return '补资料'
}

export function followup(context) {
  return { suggestion: suggestionFor(verifyCompletion(context).code) }
}

// 批次接入方可先向管家展示核验结果，再将匹配资料提交给调度器。
export function reviewFollowupBatch(context, batch) {
  const { records, code } = associateCompletionRecords(context, batch)
  const suggestion = suggestionFor(code)
  return {
    records,
    code,
    suggestion,
    instruction: suggestion === '结单' ? '请管家确认结单。'
      : suggestion === '返修' ? '请管家确认原单返修。'
        : followupInstruction(code),
  }
}
