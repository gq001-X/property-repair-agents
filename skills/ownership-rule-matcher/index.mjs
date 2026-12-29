const LOCATION_PUBLIC_SIGNALS = [
  [/公共|共用/, '公共属性'],
  [/走廊|楼道|楼梯|大厅|大堂|门厅/, '公共通行区域'],
  [/电梯|地下室|车库|设备间|配电间|水泵房|管井/, '公共设备或共用区域'],
  [/屋面|天台|外墙|园区|绿化|道路|广场/, '公共场地'],
  [/单元门|门禁|监控|消防/, '公共设施区域'],
]

const LOCATION_PRIVATE_SIGNALS = [
  [/户内|家里|家中|屋内|室内|住宅内|公寓内/, '户内属性'],
  [/(?<!公共|共用)(?:厨房|卫生间|洗手间|浴室|厕所|阳台|卧室|客厅|书房|储物间)/, '成套住宅内部区域'],
  [/自用|私有|专属/, '自用区域'],
]

const LOCATION_AMBIGUOUS_SIGNALS = [
  [/楼下|楼上|门口|附近|周边|外围|交界|分界/, '位置边界不明确'],
  [/不明|不清楚|不确定|待确认/, '位置尚未确认'],
]

const FACILITY_PUBLIC_SIGNALS = [
  [/整栋停电|全楼停电|全小区停电|整单元停电/, '楼栋或小区供电范围'],
  [/公共.{0,8}(?:管道|管线|立管|主管|照明|灯|电路|线路|门窗|门锁|设施|设备)/, '明确标注的公共设施'],
  [/共用.{0,8}(?:管道|管线|立管|主管|照明|灯|电路|线路|门窗|设施|设备)/, '共用设施'],
  [/公共走廊|公共楼道|公共大厅|电梯|消防|监控|门禁|单元门/, '公共设备或公共区域设施'],
  [/屋面|外墙|地下室|车库|园区|道路|雨水管|污水主管|给水立管|排水立管/, '公共构筑物或公共管线'],
  [/(?:给水|排水|污水|雨水)(?:主管|立管|干管)/, '公共主管线'],
]

const FACILITY_PRIVATE_SIGNALS = [
  [/户内|家里|家中|屋内|室内|住宅内|公寓内|自用|私有|专属/, '明确标注的户内设施'],
  [/厨房|卫生间|洗手间|浴室|厕所|阳台|卧室|客厅|书房/, '户内功能空间内的设施'],
  [/水龙头|洗手盆|马桶|坐便器|淋浴|热水器|家用|私家/, '住户自用设备'],
  [/空调外机/, '户内独立使用的附属设备'],
]

const FACILITY_AMBIGUOUS_SIGNALS = [
  [/水表|电表|燃气表|表前|表后|交界|分界|管井/, '设施权属分界不明确'],
  [/不明|不清楚|不确定|待确认/, '设施归属尚未确认'],
]

const LEAK_SIGNAL = /漏水|渗水|渗漏|返水/
const NON_EMPTY_TEXT = /[\p{L}\p{N}]/u

export const RESPONSIBILITY_RULES = Object.freeze([
  Object.freeze({
    id: 'R-PUB-01',
    scope: '公共',
    title: '公共区域内的通用设施',
    summary: '公共区域与其中的通用设施指向同一管理范围。',
  }),
  Object.freeze({
    id: 'R-PUB-02',
    scope: '公共',
    title: '明确公共或共用设施',
    summary: '故障对象已明确标注为公共或共用设施。',
  }),
  Object.freeze({
    id: 'R-HOME-01',
    scope: '户内',
    title: '户内区域的自用设施',
    summary: '户内区域与住户自用设施指向同一责任范围。',
  }),
  Object.freeze({
    id: 'R-HOME-02',
    scope: '户内',
    title: '明确户内自用设施',
    summary: '故障对象已明确标注为户内或住户自用设施。',
  }),
  Object.freeze({
    id: 'R-MANUAL-LEAK',
    scope: '待核实',
    title: '漏点或所属管段不明',
    summary: '存在漏水现象，但未说明漏点及所属管段，无法区分户内支管、公共立管或共用设施。',
  }),
  Object.freeze({
    id: 'R-MANUAL-CONFLICT',
    scope: '待核实',
    title: '位置与设施权属冲突',
    summary: '位置与设施分别指向公共和户内，规则匹配发生冲突。',
  }),
  Object.freeze({
    id: 'R-MANUAL-BOUNDARY',
    scope: '待核实',
    title: '责任边界证据不足',
    summary: '位置或设施处于权属分界，现有证据不足以确认责任范围。',
  }),
  Object.freeze({
    id: 'R-MANUAL-MISSING',
    scope: '待核实',
    title: '必要研判信息缺失',
    summary: '缺少位置或故障现象，无法检索并匹配责任规则。',
  }),
])

const RULE_BY_ID = Object.freeze(
  Object.fromEntries(RESPONSIBILITY_RULES.map(rule => [rule.id, rule])),
)

function normalizeText(value) {
  if (typeof value !== 'string') return ''
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 500)
}

function collectEvidence(text, signals) {
  const matches = []
  for (const [pattern, label] of signals) {
    if (pattern.test(text) && !matches.includes(label)) matches.push(label)
  }
  return matches
}

function inspectLocation(text) {
  const publicMatches = collectEvidence(text, LOCATION_PUBLIC_SIGNALS)
  const privateMatches = collectEvidence(text, LOCATION_PRIVATE_SIGNALS)
  const ambiguousMatches = collectEvidence(text, LOCATION_AMBIGUOUS_SIGNALS)
  let type = 'missing'
  if (publicMatches.length && privateMatches.length) type = 'conflict'
  else if (publicMatches.length) type = 'public'
  else if (privateMatches.length) type = 'private'
  else if (text) type = ambiguousMatches.length ? 'ambiguous' : 'unknown'

  return Object.freeze({
    text,
    type,
    matches: Object.freeze(
      type === 'public'
        ? publicMatches
        : type === 'private'
          ? privateMatches
          : type === 'conflict'
            ? [...publicMatches, ...privateMatches]
            : ambiguousMatches,
    ),
  })
}

function inspectFacility(text) {
  const publicMatches = collectEvidence(text, FACILITY_PUBLIC_SIGNALS)
  const privateMatches = collectEvidence(text, FACILITY_PRIVATE_SIGNALS)
  const ambiguousMatches = collectEvidence(text, FACILITY_AMBIGUOUS_SIGNALS)
  let type = 'missing'
  if (publicMatches.length && privateMatches.length) type = 'conflict'
  else if (publicMatches.length) type = 'public'
  else if (privateMatches.length) type = 'private'
  else if (text) type = ambiguousMatches.length ? 'ambiguous' : 'neutral'

  return Object.freeze({
    text,
    type,
    matches: Object.freeze(
      type === 'public'
        ? publicMatches
        : type === 'private'
          ? privateMatches
          : type === 'conflict'
            ? [...publicMatches, ...privateMatches]
            : ambiguousMatches,
    ),
  })
}

function chooseRule(location, facility) {
  if (
    location.type === 'conflict' ||
    facility.type === 'conflict' ||
    (location.type === 'public' && facility.type === 'private') ||
    (location.type === 'private' && facility.type === 'public')
  ) {
    return 'R-MANUAL-CONFLICT'
  }

  if (LEAK_SIGNAL.test(facility.text) && !['public', 'private'].includes(facility.type)) {
    return 'R-MANUAL-LEAK'
  }

  if (facility.type === 'ambiguous') {
    return 'R-MANUAL-BOUNDARY'
  }

  if (facility.type === 'missing') {
    return 'R-MANUAL-MISSING'
  }

  if (
    location.type === 'missing' &&
    !['public', 'private'].includes(facility.type)
  ) {
    return 'R-MANUAL-MISSING'
  }

  if (location.type === 'public' && ['public', 'neutral', 'ambiguous'].includes(facility.type)) {
    return 'R-PUB-01'
  }

  if (facility.type === 'public' && ['public', 'missing', 'ambiguous', 'unknown'].includes(location.type)) {
    return 'R-PUB-02'
  }

  if (location.type === 'private' && ['private', 'neutral', 'ambiguous'].includes(facility.type)) {
    return 'R-HOME-01'
  }

  if (facility.type === 'private' && ['private', 'missing', 'ambiguous', 'unknown'].includes(location.type)) {
    return 'R-HOME-02'
  }

  return 'R-MANUAL-BOUNDARY'
}

function missingInformation(ruleId, location, facility) {
  if (ruleId === 'R-MANUAL-LEAK') return Object.freeze(['漏点位置与所属管段'])
  if (ruleId === 'R-MANUAL-CONFLICT') return Object.freeze(['位置与设施的权属边界'])
  if (ruleId === 'R-MANUAL-MISSING') {
    const missing = []
    if (location.type === 'missing') missing.push('故障位置')
    if (facility.type === 'missing') missing.push('故障设施或现象')
    return Object.freeze(missing)
  }
  if (ruleId === 'R-MANUAL-BOUNDARY') {
    return Object.freeze(['能够确认责任边界的位置或设施属性'])
  }

  const reviewDetails = []
  if (location.type === 'missing') reviewDetails.push('故障位置（用于现场复核）')
  if (facility.type === 'ambiguous') reviewDetails.push('设施权属分界')
  return Object.freeze(reviewDetails)
}

function describeEvidence(location, facility) {
  const parts = []
  if (location.matches.length) parts.push(`位置命中${location.matches.join('、')}`)
  if (facility.matches.length) parts.push(`设施命中${facility.matches.join('、')}`)
  if (!parts.length && location.text) parts.push('位置未命中明确的公共或户内关键词')
  if (!parts.length && facility.text) parts.push('设施未命中明确的公共或户内关键词')
  return parts.join('；') || '未提供可匹配的位置和故障信息'
}

/**
 * 只读检索模拟责任规则。返回值包含规则编号、判断依据、缺失信息和人工复核标记。
 */
export function matchResponsibilityRules(input = {}) {
  const context = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const location = inspectLocation(normalizeText(context.location))
  const facility = inspectFacility(normalizeText(context.fault))
  const ruleId = chooseRule(location, facility)
  const rule = RULE_BY_ID[ruleId]
  const missing = missingInformation(ruleId, location, facility)

  return Object.freeze({
    scope: rule.scope,
    ruleId: rule.id,
    ruleTitle: rule.title,
    reason: `${rule.summary}${describeEvidence(location, facility)}。`,
    evidence: Object.freeze({ location, facility }),
    missing,
    requiresManualReview: rule.scope === '待核实',
  })
}

export function getResponsibilityRule(ruleId) {
  return RULE_BY_ID[ruleId] || null
}
