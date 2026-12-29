/* 工种与排班匹配器 Skill · CASE 12 · 陈思宇
 * 分层设计：
 *   工具函数层 —— 技能表检索 matchTrades、值班表查询 getOnDutyStaff、
 *                 在岗且空闲人员筛选 selectAvailableStaff，可独立调用、独立测试；
 *   业务判断层 —— matchDispatch 组合工种匹配与排班筛选，输出推荐工种、接单人、
 *                 候选与备选名单、无法派工原因及人工复核标记；
 *   草稿层 —— buildDispatchDraft 生成演示环境内的派工草稿，供管家确认页展示。
 * 所有人员、排班与技能表均为虚构数据；本 Skill 只读，不写工单、不发送派工或通知。
 */

/* ===== 模拟工种技能表（工种 → 可处理的故障信号） ===== */

export const TRADE_SKILLS = Object.freeze([
  Object.freeze({
    trade: '电梯维保',
    duty: '电梯困人、轿厢与层门故障',
    equipment: /电梯|轿厢|层门|[一二三四五六七八九十\dA-Za-z]号?梯/,
    patterns: Object.freeze([/电梯|轿厢|层门|困人|被困|困住|出不来/]),
  }),
  Object.freeze({
    trade: '燃气维修工',
    duty: '燃气管道与燃气泄漏',
    patterns: Object.freeze([/燃气|煤气|天然气/]),
  }),
  Object.freeze({
    trade: '电工',
    duty: '照明、配电线路与停送电',
    patterns: Object.freeze([/灯|照明|停电|断电|跳闸|电路|线路|导线|电线|插座|开关|配电|电表|漏电/]),
  }),
  Object.freeze({
    trade: '水暖工',
    duty: '给排水、洁具与管道堵塞',
    patterns: Object.freeze([
      /漏水|渗水|渗漏|返水/,
      /水龙头|洗手盆|马桶|坐便器|淋浴|热水器|地漏|阀门/,
      /给水|排水|污水|雨水|管道|管线|立管|主管|水管|下水|堵塞|暖气/,
    ]),
  }),
  Object.freeze({
    trade: '门锁维修工',
    duty: '入户门、单元门门锁与门禁',
    patterns: Object.freeze([/门锁|锁具|门禁|单元门|入户门|门.{0,2}(?:坏|损坏|打不开)/]),
  }),
  Object.freeze({
    trade: '土建维修工',
    duty: '墙面、地面、吊顶与屋面修补',
    patterns: Object.freeze([/墙面|地砖|瓷砖|天花板|吊顶|外墙|屋面|墙皮/]),
  }),
])

export const TRADE_NAMES = Object.freeze(TRADE_SKILLS.map(item => item.trade))

/* ===== 模拟值班表（虚构人员，仅用于演示） ===== */

function staff(id, name, trade, { onDuty, busy, emergency, zone, shift }) {
  return Object.freeze({ id, name, trade, onDuty, busy, emergency, zone, shift })
}

export const DUTY_ROSTER = Object.freeze([
  staff('E-01', '模拟电工 A', '电工', { onDuty: true, busy: false, emergency: true, zone: 'A区', shift: '白班' }),
  staff('E-02', '模拟电工 B', '电工', { onDuty: true, busy: true, emergency: true, zone: 'B区', shift: '白班' }),
  staff('E-03', '模拟电工 C', '电工', { onDuty: true, busy: false, emergency: false, zone: 'A区', shift: '白班' }),
  staff('W-01', '模拟水暖工 A', '水暖工', { onDuty: true, busy: true, emergency: true, zone: 'A区', shift: '白班' }),
  staff('W-02', '模拟水暖工 B', '水暖工', { onDuty: true, busy: true, emergency: false, zone: 'B区', shift: '白班' }),
  staff('W-03', '模拟水暖工 C', '水暖工', { onDuty: false, busy: false, emergency: false, zone: 'B区', shift: '夜班' }),
  staff('L-01', '模拟维保 A', '电梯维保', { onDuty: true, busy: false, emergency: true, zone: 'A区', shift: '白班' }),
  staff('L-02', '模拟维保 B', '电梯维保', { onDuty: false, busy: false, emergency: true, zone: 'B区', shift: '夜班' }),
  staff('K-01', '模拟锁具工 A', '门锁维修工', { onDuty: true, busy: false, emergency: false, zone: 'A区', shift: '白班' }),
  staff('T-01', '模拟土建工 A', '土建维修工', { onDuty: true, busy: true, emergency: false, zone: 'B区', shift: '白班' }),
  staff('G-01', '模拟燃气工 A', '燃气维修工', { onDuty: false, busy: false, emergency: true, zone: 'A区', shift: '夜班' }),
])

export const UNAVAILABLE = '无人可派'
export const UNKNOWN_TRADE = '待核实'
export const VALID_SCOPES = Object.freeze(['公共', '户内'])
export const VALID_LEVELS = Object.freeze(['普通', '急修'])

/* ===== 工具函数层（可独立调用） ===== */

function normalizeText(value) {
  if (typeof value !== 'string') return ''
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 500)
}

function normalizeRoster(roster) {
  if (!Array.isArray(roster)) return DUTY_ROSTER
  return roster.filter(item => item && typeof item === 'object' && typeof item.trade === 'string')
}

/** 在工种技能表中检索故障信号，按命中信号总长度降序返回，同分保持表内顺序。 */
export function matchTrades(fault) {
  const text = normalizeText(fault)
  if (!text) return Object.freeze([])

  const matches = []
  TRADE_SKILLS.forEach((spec, index) => {
    if (spec.equipment && !spec.equipment.test(text)) return
    const hits = []
    for (const pattern of spec.patterns) {
      const found = text.match(new RegExp(pattern.source, 'g'))
      if (found) {
        for (const item of found) if (!hits.includes(item)) hits.push(item)
      }
    }
    if (hits.length) {
      matches.push({
        trade: spec.trade,
        duty: spec.duty,
        hits: Object.freeze(hits),
        score: hits.reduce((sum, item) => sum + item.length, 0),
        index,
      })
    }
  })

  matches.sort((a, b) => b.score - a.score || a.index - b.index)
  return Object.freeze(
    matches.map(item =>
      Object.freeze({ trade: item.trade, duty: item.duty, hits: item.hits, score: item.score }),
    ),
  )
}

/** 查询某工种在值班表中的全部在岗人员（不区分是否忙碌）。 */
export function getOnDutyStaff(trade, roster = DUTY_ROSTER) {
  const name = normalizeText(trade)
  if (!name) return Object.freeze([])
  return Object.freeze(normalizeRoster(roster).filter(item => item.trade === name && item.onDuty === true))
}

/** 筛选在岗且空闲、可承接该工种的接单人；急修优先持有急修资格的人员，同档保持值班表顺序。 */
export function selectAvailableStaff(trade, level = '普通', roster = DUTY_ROSTER) {
  const available = getOnDutyStaff(trade, roster).filter(item => item.busy !== true)
  if (level === '急修') {
    return Object.freeze([...available].sort((a, b) => Number(b.emergency === true) - Number(a.emergency === true)))
  }
  return Object.freeze([...available])
}

/* ===== 业务判断层 ===== */

function buildResult(fields) {
  return Object.freeze({
    trade: fields.trade,
    candidate: fields.candidate,
    candidates: Object.freeze(fields.candidates || []),
    backups: Object.freeze(fields.backups || []),
    busyStaff: Object.freeze(fields.busyStaff || []),
    offDutyStaff: Object.freeze(fields.offDutyStaff || []),
    matchedTrades: Object.freeze(fields.matchedTrades || []),
    scope: fields.scope,
    level: fields.level,
    reason: fields.reason,
    missing: Object.freeze(fields.missing || []),
    requiresManualReview: fields.requiresManualReview === true,
  })
}

function unable({ trade = UNKNOWN_TRADE, matchedTrades = [], scope, level, missing = [], reason, busyStaff, offDutyStaff, candidates, backups }) {
  return buildResult({
    trade,
    candidate: UNAVAILABLE,
    candidates,
    backups,
    busyStaff,
    offDutyStaff,
    matchedTrades: matchedTrades.map(item => item.trade),
    scope,
    level,
    reason,
    missing,
    requiresManualReview: true,
  })
}

/**
 * 组合工种匹配与排班筛选，推荐工种及接单人。
 * 输入 { fault, scope, level }（只读取这三个字段），返回：
 *   trade、candidate（无候选恒为“无人可派”）、candidates、backups、
 *   busyStaff、offDutyStaff、matchedTrades、scope、level、reason、missing、requiresManualReview。
 * 结果只读，不改动输入、值班表或工单；不自动派单，须经管家确认。
 */
export function matchDispatch(input = {}, options = {}) {
  const context = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const fault = normalizeText(context.fault)
  const rawScope = normalizeText(context.scope)
  const rawLevel = normalizeText(context.level)
  const scope = VALID_SCOPES.includes(rawScope) ? rawScope : ''
  const level = VALID_LEVELS.includes(rawLevel) ? rawLevel : ''
  const roster = normalizeRoster(options && options.roster)

  const missing = []
  if (!fault) missing.push('故障现象')
  if (!rawScope || !scope) missing.push('责任范围')
  if (!rawLevel || !level) missing.push('紧急程度')

  if (!fault) {
    return unable({ scope: rawScope, level: rawLevel, missing, reason: '缺少故障现象，无法匹配工种，暂无人可派，请管家补齐信息。' })
  }

  if (!scope) {
    return unable({
      scope: rawScope,
      level: rawLevel || level,
      missing,
      reason: `责任范围“${rawScope || '未填写'}”不在可派工的公共或户内范围内，暂无人可派，请先核实责任。`,
    })
  }

  const matches = matchTrades(fault)
  if (!matches.length) {
    return unable({
      scope,
      level: level || rawLevel,
      missing,
      reason: `工种技能表未匹配到“${fault}”对应的工种，暂无人可派，请管家核实后人工派工。`,
    })
  }

  const top = matches[0]
  const matchedTrades = matches.map(item => item.trade)
  const dutyStaff = getOnDutyStaff(top.trade, roster)
  const busyStaff = dutyStaff.filter(item => item.busy === true).map(item => item.name)
  const offDutyStaff = roster.filter(item => item.trade === top.trade && item.onDuty !== true).map(item => item.name)

  if (!level) {
    return unable({
      trade: top.trade,
      matchedTrades: matches,
      scope,
      level: rawLevel,
      missing,
      busyStaff,
      offDutyStaff,
      reason: `工种技能表命中“${top.trade}”（信号：${top.hits.join('、')}），但缺少紧急程度，无法确定派工优先级，暂无人可派，请管家确认后派工。`,
    })
  }

  const available = selectAvailableStaff(top.trade, level, roster)
  if (!available.length) {
    if (dutyStaff.length) {
      return unable({
        trade: top.trade,
        matchedTrades: matches,
        scope,
        level,
        missing,
        busyStaff,
        offDutyStaff,
        reason: `工种技能表命中“${top.trade}”（信号：${top.hits.join('、')}）；值班表该工种在岗 ${dutyStaff.length} 人（${dutyStaff.map(item => item.name).join('、')}）均忙碌${offDutyStaff.length ? `，另有 ${offDutyStaff.length} 人休班` : ''}，暂无人可派，请管家协调。`,
      })
    }
    return unable({
      trade: top.trade,
      matchedTrades: matches,
      scope,
      level,
      missing,
      busyStaff,
      offDutyStaff,
      reason: `工种技能表命中“${top.trade}”（信号：${top.hits.join('、')}）；值班表该工种当前无在岗人员${offDutyStaff.length ? `（${offDutyStaff.join('、')}休班）` : ''}，暂无人可派，请管家协调。`,
    })
  }

  const candidates = available.map(item => item.name)
  const candidate = candidates[0]
  const backups = candidates.slice(1)
  const tieNote = matchedTrades.length > 1 ? `同时命中“${matchedTrades.slice(1).join('、')}”，按技能表顺序优先取“${top.trade}”；` : ''
  const reason = `工种技能表命中“${top.trade}”（信号：${top.hits.join('、')}）；${tieNote}值班表在岗且空闲 ${available.length} 人，推荐${level === '急修' ? '具备急修资格的' : ''} ${candidate} 接单${backups.length ? `，备选 ${backups.join('、')}` : ''}。等待管家确认后派工。`

  return buildResult({
    trade: top.trade,
    candidate,
    candidates,
    backups,
    busyStaff,
    offDutyStaff,
    matchedTrades,
    scope,
    level,
    reason,
    missing,
    requiresManualReview: false,
  })
}

/* ===== 派工草稿层（仅演示，需管家确认） ===== */

/** 根据匹配结果生成派工草稿，草稿不会自动送达任何人员或系统。 */
export function buildDispatchDraft(result) {
  const info = result && typeof result === 'object' ? result : {}
  const trade = typeof info.trade === 'string' && info.trade.trim() ? info.trade.trim() : UNKNOWN_TRADE
  const candidate = typeof info.candidate === 'string' && info.candidate.trim() ? info.candidate.trim() : UNAVAILABLE
  const level = typeof info.level === 'string' && info.level.trim() ? info.level.trim() : '普通'
  const backups = Array.isArray(info.backups) ? info.backups.filter(name => typeof name === 'string' && name) : []
  const reason = typeof info.reason === 'string' && info.reason.trim() ? info.reason.trim() : '暂无匹配依据'

  if (candidate !== UNAVAILABLE && trade !== UNKNOWN_TRADE) {
    return Object.freeze({
      draft: `【演示派工草稿】建议安排${trade} ${candidate} 上门处理（紧急程度：${level}）${backups.length ? `，备选：${backups.join('、')}` : ''}。依据：${reason}派工须经管家确认后生效。`,
      requiresManagerReview: true,
    })
  }

  return Object.freeze({
    draft: `【演示派工草稿】暂${UNAVAILABLE}（工种：${trade}）。原因：${reason}请管家人工协调处理。`,
    requiresManagerReview: true,
  })
}
