import { analyzeReports } from '../emergency-triage-matcher/tools.mjs'

const localAddress = /[一二三四五六七八九十百零〇两\dA-Za-z]+(?:楼|层|室)/g
const area = /(?:公共|共用|自用|私有)?(?:走廊|大厅|楼道|楼梯|厨房|卫生间|洗手间|厕所|浴室|阳台|客厅|卧室|地下室|电梯|轿厢|管井|配电间|车库|园区|外墙|家里|家中|户内|室内|单元门|屋面|区域)/g
const fitting = /(?:公共|共用|户内|自用)?(?:水龙头|洗手盆|马桶|淋浴|热水器|给水立管|排水立管|雨水管|污水主管|管道|管线|立管|主管|水表|表前|表后|管井)/
const ordinary = /跳闸|灯(?:泡|具|光)?(?:突然|一直|都|全都)?(?:坏|不亮|不工作|不通电|灭了|闪烁)|堵塞|门锁损坏|门锁坏了|门禁故障|门打不开|电梯故障|电梯卡住|电梯停运/
const householdCount = /(?:[一二三四五六七八九十百两]+|\d+)\s*(?:个?户|[个名位]?(?:人|乘客|住户))/
const passengerCount = /(?:[一二三四五六七八九十百两多]+|\d+)\s*[个名位]?(?:人|乘客|住户|小孩|孩子|老人)/
const cost = /费用|收费|赔偿|赔付|补偿|付费|赔钱|多少钱|承担费用|谁出钱|免费|报销|买单|支付|索赔|自费/

function locationOf(text, lift, site) {
  const addressText = lift ? text.replaceAll(lift, '，') : text
  const suffix = [...new Set(addressText.match(localAddress))].join('')
  const places = text.match(area) || []
  const place = places[0] || ''
  // 分句或同楼多梯可共用楼栋、单元。补录的楼号也可能出现在故障之后。
  const prefix = (site + suffix).slice(0, 60)
  if (lift) return prefix + (!prefix && !/电梯|轿厢/.test(place) ? place : '') + lift
  const qualified = places.find(p => /^(公共|共用|私有|自用)/.test(p))
  return prefix + place + (qualified && qualified !== place ? qualified : '')
}

function impactOf(text, wide) {
  if (wide) return wide
  return text.match(householdCount)?.[0] || text.match(/走廊|楼道|家里|家中|户内|公共区域/)?.[0] || ''
}

// 下游只收到标准故障词。先扫描完整描述，避免第一处普通故障掩盖后文的险情。
function mainFault(text, signals, impact) {
  const has = key => signals.has(key)
  if (has('elevatorTrap')) return '电梯困人'
  if (has('personTrap')) {
    return /门锁|门(?:坏|打不开|损坏|卡住|反锁)/.test(text) ? '门锁故障，有人被困' : '有人被困'
  }
  if (has('gasLeak')) return '燃气泄漏'
  if (has('smokeOrFire')) return '冒烟'
  if (has('leakage') || has('persistentLeak')) {
    const facility = text.match(fitting)?.[0] || ''
    return facility + (has('persistentLeak') ? '持续漏水' : '漏水')
  }
  if (has('outage')) {
    if (/整栋|整幢/.test(impact)) return '整栋停电'
    if (/全楼|整楼/.test(impact)) return '全楼停电'
    if (/整(?:个)?单元/.test(impact)) return '整单元停电'
    if (/全小区|整个小区/.test(impact)) return '全小区停电'
    return '停电'
  }
  if (/电梯|轿厢/.test(text) && /(?:按钮|按键)(?:坏了?|失灵|故障|没反应)/.test(text)) return '电梯按钮故障'
  return text.match(ordinary)?.[0] || ''
}

// 仅在待补充期间保留分句上下文。工单字段、委托和 JSON 日志中不写入报修原文。
const pendingDescriptions = new WeakMap()

function cleanText(text) {
  return text.normalize('NFKC').trim()
    .replace(/[\w.+-]+@[\w.-]+|1[3-9](?:[ -]?\d){9}|\d{7,}/g, '[已隐藏]')
}

function reportFields({ description, site = '', lift, mentions, cabin, stopped, occupied }) {
  const positive = mentions.filter(item => !item.negated)
  const signals = new Set(positive.map(item => item.key))
  const wide = positive.find(item => item.key === 'wideImpact')
  const impact = signals.has('elevatorTrap') ? cabin.match(passengerCount)?.[0] || '' : impactOf(description, wide?.text)
  const fault = mainFault(description, signals, impact)
  const location = locationOf(description, lift, site)
  const urgent = positive.some(item => item.key !== 'wideImpact')
  return { location, fault, impact, urgent, lift, signals, stopped, occupied }
}

// 一条描述可同时命中几类险情。持续漏水与漏水属于同一事件。
function incidentFields(report) {
  const positive = report.mentions.filter(m => !m.negated && m.key !== 'wideImpact')
  const types = new Set(positive.map(m => m.key))
  if (types.has('persistentLeak')) types.delete('leakage')
  if (types.size < 2) return [reportFields(report)]
  return [...types].map(key => reportFields({
    ...report,
    lift: key === 'elevatorTrap' ? report.lift : undefined,
    mentions: report.mentions.filter(m => m.key === key || m.key === 'wideImpact'),
  }))
}

export function questionsFor({ location, fault, impact }, lift) {
  const questions = []
  if (!location) questions.push('故障在哪栋楼、哪一层或哪个区域？')
  if (fault === '电梯困人' && (/^(电梯|轿厢)$/.test(location) || location === lift)) {
    questions.push('被困电梯在哪栋楼、哪个单元？如知道电梯编号或所在楼层，请一并提供。')
  }
  if (!fault) questions.push('具体发生了什么故障？')
  if (!impact) questions.push(fault === '电梯困人' ? '轿厢内有多少人被困？' : '影响一户、多户还是公共区域？')
  return questions
}

function analyze(clean) {
  const reports = analyzeReports(clean).flatMap(incidentFields)
  const priority = ['elevatorTrap', 'personTrap', 'gasLeak', 'smokeOrFire', 'persistentLeak', 'outage', 'leakage']
  const primary = priority.map(key => reports.find(r => r.signals.has(key))).find(Boolean) ||
    reports.find(r => r.fault) || reports.find(r => r.stopped || r.occupied) ||
    reports.find(r => r.location) || reports[0] || reportFields({ description: '', mentions: [] })
  const { location, fault, impact, urgent, lift } = primary
  const trappedLifts = reports.filter(r => r.signals.has('elevatorTrap'))
    .map(r => ({ location: r.location, impact: r.impact || '人数待核实' }))
  const fields = { location, fault, impact, questions: [], urgent, money: cost.test(clean) }
  const emergencies = reports.filter(r => r.urgent)
  if (emergencies.length > 1) {
    fields.incidents = emergencies.map(({ location, fault, impact, lift }) =>
      ({ location, fault, impact, questions: questionsFor({ location, fault, impact }, lift) }))
  }
  if (trappedLifts.length > 1) {
    fields.trappedLifts = trappedLifts
    fields.location = trappedLifts.map(r => r.location).join('、')
    fields.impact = trappedLifts.map(r => r.impact).join('、')
  }
  if (fields.incidents) return fields
  fields.questions = questionsFor(fields, lift)
  if (fields.questions.length) {
    pendingDescriptions.set(fields, clean)
    // 刷新页面后只恢复语义标记，不保留用户原话。
    if (lift && !urgent && (primary.stopped || primary.occupied)) {
      fields.cabinState = primary.stopped ? '停梯' : '载人'
    }
  }
  return fields
}

export function extract(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 800) {
    throw Error('请填写 1 至 800 字的报修描述')
  }
  return analyze(cleanText(text))
}

export function supplementFields(previous, detail) {
  const cabin = { 停梯: '卡住', 载人: '里面有人' }[previous.cabinState]
  const prior = pendingDescriptions.get(previous) ??
    [previous.location, previous.fault, previous.impact, cabin].filter(Boolean).join('，')
  const fields = analyze(prior + '，' + cleanText(detail))
  fields.money ||= previous.money
  return fields
}
