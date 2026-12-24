import { matchResponsibilityRules } from '../skills/ownership-rule-matcher/index.mjs'

function formatBasis(match) {
  const missing = match.missing.length ? `缺失信息：${match.missing.join('、')}` : '缺失信息：无'
  const review = match.requiresManualReview ? '转现场确认并标记人工复核。' : ''
  return `规则 ${match.ruleId}：${match.reason}${missing}。${review}`
}

export function ownership(context) {
  const match = matchResponsibilityRules(context)
  return {
    scope: match.scope,
    basis: formatBasis(match),
  }
}
