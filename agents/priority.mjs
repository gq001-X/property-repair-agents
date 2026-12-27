/*
 * 急修预警 Agent · CASE 12 · 叶奕辰
 * 只按公共接口装配 level 与 basis；规则、否定语义识别和响应时限均在
 * skills/emergency-triage-matcher 中实现。本模块只读，不自行提醒、派工或通知。
 */

import { assessPriority } from '../skills/emergency-triage-matcher/index.mjs'

function formatBasis(result) {
  const parts = [
    `规则 ${result.ruleId}（${result.ruleTitle}）：${result.reason.replace(/。$/, '')}`,
  ]
  if (result.negatedSignals.length) {
    parts.push(`已忽略否定描述：${result.negatedSignals.join('、')}`)
  }
  if (result.ruleId === 'P-01') {
    parts.push('位置缺失不影响先升级，后续仍需补齐位置用于处置')
  }
  if (result.requiresManualReview && result.ruleId !== 'P-NORMAL') {
    parts.push('标记人工复核')
  }
  parts.push(`建议响应时限：${result.responseTime}`)
  return `${parts.join('；')}。`
}

/** 急修分级入口：读取 fault、impact、urgent，返回 level 与 basis。 */
export function priority(context) {
  const result = assessPriority(context)
  return {
    level: result.level,
    basis: formatBasis(result),
  }
}
