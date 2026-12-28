import { extractRiskSignals, liftReports } from '../emergency-triage-matcher/tools.mjs'

const building = /(?:[一二三四五六七八九十百零〇两\dA-Za-z]+(?:号楼|栋|幢|座|单元|楼|层|号梯|室))+/g
const area = /走廊|大厅|楼道|楼梯|厨房|卫生间|洗手间|阳台|客厅|卧室|地下室|电梯|轿厢|管井|配电间|车库|园区|外墙|家里|家中|户内|室内|单元门|屋面/
const fitting = /(?:公共|共用|户内|自用)?(?:水龙头|洗手盆|马桶|淋浴|热水器|给水立管|排水立管|雨水管|污水主管|管道|管线|立管|主管|水表|表前|表后|管井)/
const ordinary = /跳闸|灯(?:泡|具|光)?(?:突然|一直|都|全都)?(?:坏|不亮|不工作|不通电|灭了|闪烁)|堵塞|门锁损坏|门锁坏了|门禁故障|门打不开|电梯故障|电梯卡住|电梯停运/
const householdCount = /(?:[一二三四五六七八九十百两]+|\d+)\s*(?:个?户|[个名位]?(?:人|乘客|住户))/
const cost = /费用|收费|赔偿|赔付|补偿|付费|赔钱|多少钱|承担费用|谁出钱|免费|报销|买单|支付|索赔|自费/

function locationOf(text, lift) {
  const addressText = lift ? text.replaceAll(lift, '，') : text
  const address = [...new Set(addressText.match(building))].join('').slice(0, 60)
  return address + (lift || text.match(area)?.[0] || '')
}

function impactOf(text, wide) {
  if (wide) return wide
  return text.match(householdCount)?.[0] || text.match(/走廊|楼道|家里|家中|户内|公共区域/)?.[0] || ''
}

// 下游只收到标准故障词。先扫描完整描述，避免第一处普通故障掩盖后文的险情。
function mainFault(text, signals, impact, lift) {
  const has = key => signals.has(key)
  if (has('elevatorTrap')) return (lift || /电梯|轿厢/.test(text)) ? '电梯困人' : '有人被困'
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

export function extract(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 800) {
    throw Error('请填写 1 至 800 字的报修描述')
  }
  const clean = text.normalize('NFKC').trim()
    .replace(/[\w.+-]+@[\w.-]+|1[3-9](?:[ -]?\d){9}|\d{7,}/g, '[已隐藏]')
  const risk = extractRiskSignals({ fault: clean })
  const signals = new Set(risk.positive.map(item => item.key))
  const trap = risk.mentions.find(item => item.key === 'elevatorTrap' && !item.negated)
  const lift = trap?.lift
  // 只取涉险电梯的人数和楼层，避免把其他电梯的位置拼入工单。
  const description = trap ? liftReports(risk.fault).get(lift || '') : clean
  const wide = risk.mentions.find(item => item.key === 'wideImpact' && !item.negated && (!trap || item.lift === lift))
  const impact = impactOf(description, wide?.text)
  const fault = mainFault(clean, signals, impact, lift)
  const location = locationOf(description, lift)
  const questions = []
  if (!location) questions.push('故障在哪栋楼、哪一层或哪个区域？')
  if (fault === '电梯困人' && (/^(电梯|轿厢)$/.test(location) || location === lift)) {
    questions.push('被困电梯在哪栋楼、哪个单元？如知道电梯编号或所在楼层，请一并提供。')
  }
  if (!fault) questions.push('具体发生了什么故障？')
  if (!impact) questions.push('影响一户、多户还是公共区域？')
  const urgent = risk.positive.some(item => item.key !== 'wideImpact')
  return { location, fault, impact, questions, urgent, money: cost.test(clean) }
}
