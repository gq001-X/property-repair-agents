/*
 * 急修分级器的业务判断层。
 * 组合 tools.mjs 的独立工具，决定命中哪条演示规则及建议响应时限；
 * 只生成只读建议，不自行提醒、派工或通知。
 */

import { extractRiskSignals, getPriorityRule } from './tools.mjs'

export {
  EMERGENCY_CHECKLIST,
  PRIORITY_RULES,
  RESPONSE_TIME_TABLE,
  extractRiskSignals,
  getPriorityRule,
  listPriorityRules,
} from './tools.mjs'

function hasSignal(signals, key) {
  return signals.positive.some(signal => signal.key === key)
}

function labelsFor(signals, keys) {
  const labels = []
  for (const key of keys) {
    const signal = signals.positive.find(item => item.key === key)
    if (signal && !labels.includes(signal.label)) labels.push(signal.label)
  }
  return labels
}

function buildAssessment({
  ruleId,
  matchedRuleIds,
  evidenceLabels,
  signals,
  missing = [],
  conflictingUrgent = false,
}) {
  const rule = getPriorityRule(ruleId)
  const negatedLabels = signals.negated
    .filter(signal => !signals.positive.some(positive => positive.key === signal.key))
    .map(signal => signal.label)

  let reason
  if (ruleId === 'P-NORMAL') {
    reason = missing.length
      ? `未发现肯定急修信号，但缺少${missing.join('、')}，暂按普通等级并请补充信息后复核。`
      : `已检查“${signals.fault || '空'}”及影响范围“${signals.impact || '空'}”，未命中急修清单。`
  } else if (ruleId === 'P-U-01') {
    reason = conflictingUrgent
      ? '收到 urgent=true 风险标记，但文本同时含否定描述；按安全优先原则升级并转人工核实。'
      : '受理时发现险情，按急修优先处理，请值班人员核实影响范围。'
  } else {
    reason = `命中“${evidenceLabels.join('、')}”，按急修清单升级。`
  }

  return Object.freeze({
    level: rule.level,
    ruleId: rule.id,
    ruleTitle: rule.title,
    responseMinutes: rule.responseMinutes,
    responseTime: rule.responseTime,
    matchedRuleIds: Object.freeze([...matchedRuleIds]),
    evidence: Object.freeze([...evidenceLabels]),
    negatedSignals: Object.freeze([...negatedLabels]),
    missing: Object.freeze([...missing]),
    requiresManualReview: ruleId === 'P-NORMAL' ? missing.length > 0 : conflictingUrgent || ruleId === 'P-U-01',
    reason,
  })
}

/**
 * 按演示急修清单评估普通/急修等级、命中原因和建议响应时限。
 * 只读取 fault、impact、urgent；电梯困人等急修判断不依赖位置字段。
 */
export function assessPriority(input = {}) {
  const signals = extractRiskSignals(input)
  const explicitMatches = []

  if (hasSignal(signals, 'elevatorTrap')) {
    explicitMatches.push({
      id: 'P-01',
      evidence: labelsFor(signals, ['elevatorTrap']),
    })
  }
  if (hasSignal(signals, 'gasLeak')) {
    explicitMatches.push({
      id: 'P-02',
      evidence: labelsFor(signals, ['gasLeak']),
    })
  }
  if (hasSignal(signals, 'smokeOrFire')) {
    explicitMatches.push({
      id: 'P-03',
      evidence: labelsFor(signals, ['smokeOrFire']),
    })
  }
  if (hasSignal(signals, 'leakage') && hasSignal(signals, 'persistentLeak')) {
    explicitMatches.push({
      id: 'P-04',
      evidence: labelsFor(signals, ['leakage', 'persistentLeak']),
    })
  }
  if (hasSignal(signals, 'outage') && hasSignal(signals, 'wideImpact')) {
    explicitMatches.push({
      id: 'P-05',
      evidence: labelsFor(signals, ['outage', 'wideImpact']),
    })
  }

  if (explicitMatches.length) {
    return buildAssessment({
      ruleId: explicitMatches[0].id,
      matchedRuleIds: explicitMatches.map(item => item.id),
      evidenceLabels: explicitMatches[0].evidence,
      signals,
    })
  }

  if (signals.urgentFlag || hasSignal(signals, 'personTrap')) {
    const conflictingUrgent =
      signals.positive.length === 0 && signals.negated.length > 0
    return buildAssessment({
      ruleId: 'P-U-01',
      matchedRuleIds: ['P-U-01'],
      evidenceLabels: hasSignal(signals, 'personTrap') ? ['人员被困，需核实设施'] : ['urgent=true 风险标记'],
      signals,
      conflictingUrgent,
    })
  }

  const missing = []
  if (!signals.fault) missing.push('故障现象')
  if (!signals.impact) missing.push('影响范围')
  return buildAssessment({
    ruleId: 'P-NORMAL',
    matchedRuleIds: ['P-NORMAL'],
    evidenceLabels: [],
    signals,
    missing,
  })
}
