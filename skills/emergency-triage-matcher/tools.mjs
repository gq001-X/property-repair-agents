/*
 * 急修分级器的独立工具层。
 * 这里只维护演示用急修清单、响应时限和文本信号识别，不读取或写入工单，
 * 不访问真实人员、真实设备或外部服务，也不触发任何提醒、派工或通知。
 */

const SIGNAL_DEFINITIONS = Object.freeze([
  Object.freeze({
    key: 'elevatorTrap',
    label: '电梯困人',
    patterns: Object.freeze([
      /电梯[^，。；]{0,10}(?:困人|有(?:人|人员)被困|人员被困|有(?:人|人员)?困住|被困|困住|出不来)/g,
      /(?:困人|有(?:人|人员)被困|人员被困|有人困住|人员困住).{0,8}(?:电梯|轿厢)/g,
      /(?:困人|有(?:人|人员)被困|人员被困)/g,
    ]),
  }),
  Object.freeze({
    key: 'gasLeak',
    label: '燃气泄漏',
    patterns: Object.freeze([
      /燃气泄漏|燃气泄露|煤气泄漏|煤气泄露|天然气泄漏|天然气泄露|燃气味|煤气味|天然气味/g,
    ]),
  }),
  Object.freeze({
    key: 'smokeOrFire',
    label: '冒烟或火情',
    patterns: Object.freeze([
      /冒烟|浓烟|明火|着火|起火|火灾/g,
    ]),
  }),
  Object.freeze({
    key: 'outage',
    label: '停电',
    patterns: Object.freeze([
      /停电|断电/g,
    ]),
  }),
  Object.freeze({
    key: 'leakage',
    label: '漏水',
    patterns: Object.freeze([
      /漏水|渗水|渗漏|返水|积水/g,
    ]),
  }),
  Object.freeze({
    key: 'persistentLeak',
    label: '持续或大量漏水迹象',
    patterns: Object.freeze([
      /持续漏水|一直漏水|不停漏水|漏水不止|漏水未停|不断漏水|反复漏水|严重漏水|大量漏水|喷涌|大量积水/g,
    ]),
  }),
  Object.freeze({
    key: 'wideImpact',
    label: '大面积影响范围',
    patterns: Object.freeze([
      /大面积|整栋楼?|全楼|整幢楼?|整个小区|全小区|多户|多个单元|多人|(?:两|二|三|四|五|六|七|八|九|十|\d+)\s*(?:户|人)/g,
    ]),
  }),
])

const CLAUSE_BOUNDARY = /(?:[，,。.!！?？;；\n\r]+|但是|不过|而是|但|却)/
const NEGATION_BEFORE =
  /(?:没有|没发生|没发现|未见|未发现|未发生|不存在|并非|不是|排除|不再|无|未|没)[^，。；]{0,8}$/
const NEGATION_AFTER = /^[^，。；]{0,4}(?:已|已经)?(?:排除|解除|确认无|不存在|没有发生)/

const EMERGENCY_RULES = [
  Object.freeze({
    id: 'P-01',
    level: '急修',
    title: '电梯困人',
    responseMinutes: 5,
    responseTime: '5 分钟内',
    summary: '发现人员被困电梯，应立即升级为急修并持续核实被困情况。',
  }),
  Object.freeze({
    id: 'P-02',
    level: '急修',
    title: '燃气泄漏',
    responseMinutes: 5,
    responseTime: '5 分钟内',
    summary: '发现燃气或煤气味、泄漏描述，应立即升级为急修并提醒远离现场。',
  }),
  Object.freeze({
    id: 'P-03',
    level: '急修',
    title: '冒烟或火情',
    responseMinutes: 5,
    responseTime: '5 分钟内',
    summary: '发现冒烟、明火或起火描述，应立即升级为急修。',
  }),
  Object.freeze({
    id: 'P-04',
    level: '急修',
    title: '持续或大量漏水',
    responseMinutes: 15,
    responseTime: '15 分钟内',
    summary: '漏水持续、反复、量大或已形成积水时，应升级为急修。',
  }),
  Object.freeze({
    id: 'P-05',
    level: '急修',
    title: '大面积停电',
    responseMinutes: 15,
    responseTime: '15 分钟内',
    summary: '停电且影响整栋、多户或多人时，应升级为急修。',
  }),
]

const FALLBACK_RULES = [
  Object.freeze({
    id: 'P-U-01',
    level: '急修',
    title: '受理风险标记',
    responseMinutes: 15,
    responseTime: '15 分钟内',
    summary: '未命中具体清单但受理端给出风险标记时，按安全优先原则转人工立即核实。',
  }),
  Object.freeze({
    id: 'P-NORMAL',
    level: '普通',
    title: '未命中急修清单',
    responseMinutes: 1440,
    responseTime: '24 小时内',
    summary: '已识别的肯定描述未命中急修清单，按普通报修安排。',
  }),
]

export const PRIORITY_RULES = Object.freeze([...EMERGENCY_RULES, ...FALLBACK_RULES])
export const EMERGENCY_CHECKLIST = Object.freeze([...EMERGENCY_RULES])
export const RESPONSE_TIME_TABLE = Object.freeze(
  Object.fromEntries(
    PRIORITY_RULES.map(rule => [
      rule.id,
      Object.freeze({
        responseMinutes: rule.responseMinutes,
        responseTime: rule.responseTime,
      }),
    ]),
  ),
)

const RULE_BY_ID = Object.freeze(
  Object.fromEntries(PRIORITY_RULES.map(rule => [rule.id, rule])),
)

function normalizeText(value) {
  if (typeof value !== 'string') return ''
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 500)
}

function normalizeContext(input) {
  return input && typeof input === 'object' && !Array.isArray(input) ? input : {}
}

function isNegated(clause, start, end) {
  const before = clause.slice(Math.max(0, start - 12), start).replace(/\s+/g, '')
  const after = clause.slice(end, Math.min(clause.length, end + 8)).replace(/\s+/g, '')
  return NEGATION_BEFORE.test(before) || NEGATION_AFTER.test(after)
}

function scanText(text) {
  const mentions = []
  const clauses = text.split(CLAUSE_BOUNDARY).map(item => item.trim()).filter(Boolean)

  for (const clause of clauses) {
    const clauseMentions = []
    for (const definition of SIGNAL_DEFINITIONS) {
      for (const pattern of definition.patterns) {
        for (const match of clause.matchAll(pattern)) {
          const start = match.index
          const end = start + match[0].length
          clauseMentions.push({
            key: definition.key,
            label: definition.label,
            text: match[0],
            start,
            end,
            negated: isNegated(clause, start, end),
          })
        }
      }
    }

    const negatedSpans = clauseMentions.filter(item => item.negated)
    for (const mention of clauseMentions) {
      const nestedInNegation =
        !mention.negated &&
        negatedSpans.some(
          negated =>
            negated.start <= mention.start &&
            negated.end >= mention.end &&
            (negated.start < mention.start || negated.end > mention.end),
        )
      if (!nestedInNegation) mentions.push(mention)
    }
  }

  return mentions
}

function freezeSignalList(signals) {
  return Object.freeze(
    signals.map(signal => Object.freeze({ key: signal.key, label: signal.label })),
  )
}

/**
 * 从故障、影响范围及风险标记中提取肯定和否定的风险信号。
 * 可独立调用；只读输入，不修改传入对象。
 */
export function extractRiskSignals(input = {}) {
  const context = normalizeContext(input)
  const fault = normalizeText(context.fault)
  const impact = normalizeText(context.impact)
  const mentions = [
    ...scanText(fault).map(item => ({ ...item, source: 'fault' })),
    ...scanText(impact).map(item => ({ ...item, source: 'impact' })),
  ]

  const keys = [...new Set(mentions.map(item => item.key))]
  const positive = keys
    .filter(key => mentions.some(item => item.key === key && !item.negated))
    .map(key => mentions.find(item => item.key === key))
  const negated = keys
    .filter(key => mentions.some(item => item.key === key && item.negated))
    .map(key => mentions.find(item => item.key === key))

  return Object.freeze({
    fault,
    impact,
    urgentFlag: context.urgent === true,
    positive: freezeSignalList(positive),
    negated: freezeSignalList(negated),
    mentions: Object.freeze(
      mentions.map(item =>
        Object.freeze({
          key: item.key,
          label: item.label,
          text: item.text,
          negated: item.negated,
          source: item.source,
        }),
      ),
    ),
  })
}

/** 按规则编号查询演示用急修或普通分级规则。 */
export function getPriorityRule(ruleId) {
  return RULE_BY_ID[ruleId] || null
}

/** 查询急修清单与响应时限；传入 level 时按等级筛选。 */
export function listPriorityRules(level) {
  if (level === undefined) return PRIORITY_RULES
  return Object.freeze(PRIORITY_RULES.filter(rule => rule.level === level))
}
