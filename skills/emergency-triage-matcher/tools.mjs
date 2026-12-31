/*
 * 急修分级器的独立工具层。
 * 这里只维护演示用急修清单、响应时限和文本信号识别，不读取或写入工单，
 * 不访问真实人员、真实设备或外部服务，也不触发任何提醒、派工或通知。
 */

import { groupReports } from './report-groups.mjs'

const SIGNAL_DEFINITIONS = Object.freeze([
  Object.freeze({
    key: 'elevatorTrap',
    label: '电梯困人',
    pattern: /被困|困在|困住|困人|出不来|被关|被锁|被卡在|无法出来|没法出来|出不去|无法出去|关在?里面|关在电梯|困里面|关在里边|困于|困着|被夹住|夹人|夹住|(?:困了|关着|锁着|卡着|困有)(?:[一二三四五六七八九十两几\d]+[个位名]?)?(?:人|乘客|住户|老人|小孩|孩子)|走不出来|没法出去|无法离开/g,
  }),
  Object.freeze({
    key: 'gasLeak',
    label: '燃气泄漏',
    pattern: /(?:燃气|煤气|天然气)(?:管道|管线|管|灶)?\s*(?:(?:(?:正在|一直在?|持续在?|在)\s*)?(?:泄漏|泄露|漏气)|味|有异味)/g,
  }),
  Object.freeze({
    key: 'smokeOrFire',
    label: '冒烟或火情',
    pattern: /冒烟|冒黑烟|冒白烟|浓烟|明火|着火|起火|火灾|烧起来了/g,
  }),
  Object.freeze({
    key: 'outage',
    label: '停电',
    pattern: /停电|断电|没电(?!梯|话|视|池)|没了电|停了电|断了电|没来电|没有电(?!梯|话|视|池)|没法供电|供电中断|供电故障|突然停了电/g,
  }),
  Object.freeze({
    key: 'leakage',
    label: '漏水',
    pattern: /漏水|渗水|渗漏|返水|积水|滴水|冒水|跑水|漏着水|漏了水|水管爆裂|爆管|水管破裂|往下淌水|往下流水|水往外喷|(?:水管|管道|立管|阀门|水龙头)(?:在|一直在|正在)?(?:喷水|爆了|裂了|往外漏|往下滴|(?:一直|持续)在?(?:漏|滴))|(?:漏|滴)个不停/g,
  }),
  Object.freeze({
    key: 'persistentLeak',
    label: '持续或大量漏水迹象',
    pattern: /(?:持续|一直|不停|不断|反复|严重|大量|大面积)(?:在)?(?:漏水|积水|渗水|滴水|冒水|往下滴水|往外漏)|(?:漏水|滴水)(?:不止|个?不停|未停|很严重)|(?:水管|管道|立管|阀门|水龙头)(?:一直|持续)(?:在)?(?:漏|滴)|(?:漏|滴)个不停|喷涌|水管爆裂|爆管|水管破裂|水往外喷|(?:水管|管道|立管|阀门)(?:在|一直在|正在)?(?:喷水|爆了|裂了)/g,
  }),
  Object.freeze({
    key: 'wideImpact',
    label: '大面积影响范围',
    pattern: /大面积|整栋楼?|整楼|全楼|整幢楼?|整个小区|全小区|整(?:个)?单元|多户|多个单元|多人|(?:[两二三四五六七八九十]+|[2-9]|\d{2,})\s*个?(?:户|人)/g,
  }),
])

const CLAUSE_BOUNDARY = /(?:[，,。.!！?？;；\n\r]+|但是|不过|而是|但|却|只是|结果|现在|同时|(?=外面|外边|门外|电梯外|轿厢外))/
const NEGATION_BEFORE = /(?:没有|没发生|未见|未发现|未发生|不存在|并非|不是|已(?:经)?排除|不再|无|未|没)(?:发现|发生|出现|任何|人员|人|被|大面积|明显|持续|大量|电梯|轿厢|的)*$/
const NEGATION_AFTER = /^(?:情况|险情|问题|现象)?(?:已|已经)?(?:排除|解除|确认无|不存在|没有发生|恢复供电|修好)/

// 否定“闻到”仅影响紧邻的气味，不抹去同句的漏气事实或其他分句的险情。
const NO_GAS_SMELL = /(?:(?:没有|没|未曾|未|不再)(?:闻到|闻见|嗅到)|闻不到)(?:任何|一股|明显|很浓|刺鼻|的)*$/

// 只在困人信号前识别被否定的乘客，避免把否定扩展到相邻的其他险情。
const NO_PASSENGER = /(?:没有|未见|未发现|没发现|未有|不存在|排除|无|没)有?(?:任何|一[名个位])?(?:乘客|人员|住户|业主|居民|老人|小孩|孩子|人)被?$/
const OUTSIDE = /外面|外边|门外|梯外|轿厢外|(?:楼道里?|走廊上?)(?:也|现在|已经|还|暂时|并)?(?:没有人|没人|无人)/
const HISTORY = /(?<!从|自)(?:昨天|昨日|之前|此前|上次|前天)(?!起|以来|一直|至今)/
const STOPPED = /(?<!按钮|按键|指示灯)(?:卡住|卡在|不动|故障|打不开|门不开|停住|停在|停运|停了(?!电)|停摆|突然停(?!电)|不运行|坏了|没反应|无法启动)/g
const PASSENGER = /(?:[一二三四五六七八九十两几\d]+|俩)?[个位名]?(?:人(?!偶|像|形)|乘客|老人|小孩|孩子|我(?:们)?(?:的(?:孩子|家人|老人|小孩)|(?=和|跟|及|还|也|在|自己|一个人|本人|带着|被|出不来|$))|住户)/
const INSIDE = /里面|里边|梯里|梯内|轿厢内|轿厢里/
const OCCUPIED = new RegExp(`(?:${INSIDE.source})(?:还)?有?${PASSENGER.source}|${PASSENGER.source}(?:都|还)?在(?:${INSIDE.source}|电梯里)|把${PASSENGER.source}关在?里面`, 'g')
const CLEARED = /(?:没人|没有人|无人)(?:在内|在里面|了)?$|空梯|(?:^|有人|全部|均|都)已(?:经)?(?:脱困|救出|出来|离开)了?$|人都出来了/
const RELEASE_CONFIRMED = /^(?:确认|目前)?(?:被困人员|乘客|人|大家)(?:均|全部|都)?已(?:经)?(?:全部|都|安全)?(?:脱困|出来|被救出|离开轿厢)了?$/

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
  return value.normalize('NFKC').trim().replace(/[ \t]+/g, ' ')
}

function normalizeContext(input) {
  return input && typeof input === 'object' && !Array.isArray(input) ? input : {}
}

function isNegated(clause, start, end, key) {
  const before = clause.slice(Math.max(0, start - 12), start).replace(/\s+/g, '')
  const after = clause.slice(end, Math.min(clause.length, end + 8)).replace(/\s+/g, '')
  return NEGATION_BEFORE.test(before) || NEGATION_AFTER.test(after) ||
    (key === 'gasLeak' && clause.slice(start, end).endsWith('味') && NO_GAS_SMELL.test(before)) ||
    (key === 'elevatorTrap' && NO_PASSENGER.test(before))
}

function hasAffirmed(clause, pattern) {
  for (const match of clause.matchAll(pattern)) {
    if (!isNegated(clause, match.index, match.index + match[0].length)) return true
  }
  return false
}

function isPersonTrap(before, phrase) {
  if (/被困|困人|困住|出不来|困在|出不去|无法出来|无法出去|没法出来|没法出去/.test(phrase)) return true
  return /(?:人|住户|孩子|乘客|我)$/.test(before) && /被锁|被关/.test(phrase)
}

function scanReport(text, lift) {
  const mentions = []
  const hasLift = Boolean(lift) || /电梯|轿厢/.test(text)
  const clauses = text.split(CLAUSE_BOUNDARY).map(item => item.trim()).filter(Boolean)
  // 明确解困只结束本梯先前的险情。“一人已出来”不能代表全员脱困。
  const released = hasLift ? clauses.findLastIndex(clause => RELEASE_CONFIRMED.test(clause)) : -1
  const cabin = hasLift ? clauses.slice(released + 1).filter(c => !OUTSIDE.test(c) && !HISTORY.test(c)) : []
  let explicitTrap = false

  for (const [index, clause] of clauses.entries()) {
    const clauseMentions = []
    for (const definition of SIGNAL_DEFINITIONS) {
      for (const match of clause.matchAll(definition.pattern)) {
        // 电梯和被困描述可能分属两句，不能把普通的门锁故障判成困梯。
        const before = clause.slice(0, match.index)
        if (definition.key === 'elevatorTrap' && !hasLift && !isPersonTrap(before, match[0])) continue
        if (definition.key === 'outage' &&
            /(?:手机|电池|充电宝|笔记本|遥控器|电动车)(?:快|已经|突然|也)?$/.test(before)) continue
        const start = match.index
        const end = start + match[0].length
        const isTrap = definition.key === 'elevatorTrap'
        const negated = (isTrap && index < released) || isNegated(clause, start, end, definition.key)
        // “外面没人被困”和过去的否定只说明对应范围，不否定当前轿厢载人。
        if (isTrap && index > released && !(negated && (OUTSIDE.test(clause) || HISTORY.test(clause)))) {
          explicitTrap = true
        }
        const otherTrap = isTrap && !hasLift
        clauseMentions.push({
          key: otherTrap ? 'personTrap' : definition.key,
          label: otherTrap ? '人员被困' : definition.label,
          text: match[0],
          start,
          end,
          negated,
        })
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

  // 仅在本梯没有明确困人结论时，才用同一部梯的停滞和载人信号推断。
  const stopped = cabin.some(c => hasAffirmed(c, STOPPED))
  const occupied = cabin.some(c => hasAffirmed(c, OCCUPIED))
  if (!explicitTrap && stopped && occupied) {
    const empty = cabin.some(c => CLEARED.test(c))
    mentions.push({ key: 'elevatorTrap', label: '电梯困人', text: '停梯且有人', negated: empty })
  }
  return { mentions, cabin: cabin.join('，'), stopped, occupied: occupied && !cabin.some(c => CLEARED.test(c)) }
}

// 受理和独立分级共用同一份分组逻辑。原分句只用于本次提取。
export function analyzeReports(text) {
  return groupReports(text).map(({ site, lift, parts }) => {
    const description = parts.join('，')
    return { site, lift, description, ...scanReport(description, lift) }
  })
}

function scanText(text) {
  return analyzeReports(text).flatMap(({ lift, mentions }) =>
    mentions.map(item => lift ? { ...item, lift } : item))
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
          ...(item.lift && { lift: item.lift }),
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
