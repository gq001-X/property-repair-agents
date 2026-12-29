// 组内可跨分句组合证据，组间只共享明确的楼栋和单元，不共享人数、状态或楼层。
const BLOCK = /[一二三四五六七八九十百零〇两\dA-Za-z]+(?:号楼|栋|幢|座)/
const UNIT = /[一二三四五六七八九十百零〇两\dA-Za-z]+单元/
const FLOOR = /[一二三四五六七八九十百零〇两\d]+(?:楼|层)/
const LIFT_NAME = /(?:另(?:外)?一?[部台个]?|第?[一二三四五六七八九十百零〇两\d]{1,5}(?:号|#|部|台)|[A-Za-z]号?|[东西南北左右](?:侧|边)?)(?:电梯|梯)|另(?:外)?一?[部台](?=卡|停|门|里|内|突然|有人)/g
const NAMED_LIFT = new RegExp('(?:' + BLOCK.source + ')?(?:' + UNIT.source + ')?(' + LIFT_NAME.source + ')', 'g')
const LIFT = /电梯|轿厢/
const OTHER_PLACE = /走廊|楼道|大厅|厨房|卧室|卫生间|洗手间|客厅|阳台|户内|家里|车库|配电间|单元门/
const OTHER_RISK = /漏水|滴水|渗水|漏个不停|滴个不停|往外漏|水管爆裂|爆管|停电|断电|着火|起火|冒烟|燃气|煤气/
const FAULT = /灯.*(?:坏|闪|不亮)|门锁|门坏|打不开|故障|堵塞|被困|出不来/
// 连写的两处故障在新地址处断开，保留“电梯卡在五楼”一类描述中的楼层。
const NEW_ADDRESS = new RegExp('(?<=坏了?|不亮|故障|漏水|停电|断电|被困|正常)(?=' +
  [BLOCK, UNIT, FLOOR].map(pattern => pattern.source).join('|') + ')', 'g')

// 也接收没有逗号的连续梯号，如“1号梯卡住2号梯正常”。
function* fragments(text) {
  for (const clause of text.replace(NEW_ADDRESS, '，').split(/[，,。.!！?？;；、\r\n]+|但是|不过|而是|但|却|只是|同时/)) {
    if (!clause.trim()) continue
    const names = [...clause.matchAll(NAMED_LIFT)]
    if (!names.length) {
      yield { part: clause.trim() }
      continue
    }
    // 无标点时，前一梯的载人描述仍归前一梯。
    const prefix = clause.slice(0, names[0].index).trim()
    const separated = /(?:人|住户|乘客|小孩|孩子)$/.test(prefix)
    if (separated) yield { part: prefix }
    for (const [i, match] of names.entries()) {
      const start = i || separated ? match.index : 0
      yield { part: clause.slice(start, names[i + 1]?.index).trim(), name: match[1] }
    }
  }
}

export function groupReports(text) {
  const groups = []
  const lifts = new Map()
  let block = ''
  let unit = ''
  let current
  for (const { part, name } of fragments(text)) {
    const building = part.match(BLOCK)?.[0]
    if (building && building !== block) {
      block = building
      unit = ''
    }
    unit = part.match(UNIT)?.[0] || unit
    const site = block + unit
    const generic = part.match(LIFT)?.[0]
    const label = name && (name.endsWith('梯') ? name : current?.lift && name + '电梯')
    // 后续的非电梯险情另起一组，沿用楼栋，不能沿用轿厢人数。
    if (current?.lift && !generic && !label && OTHER_RISK.test(part)) current = undefined
    // “电梯卡住，3号楼，轿厢里有人”是在补地址。已知地址改成另一栋时要切断上下文。
    if (current && current.site !== site && (!label || label === current.lift)) {
      if (site.startsWith(current.site) && (!generic || current.lift)) {
        if (current.lift) {
          lifts.delete(current.site + '|' + current.identifier)
          lifts.set(site + '|' + current.identifier, current)
        }
        current.site = site
      } else {
        current = undefined
      }
    }
    if (label || generic) {
      // “轿厢里有人”通常沿用上一梯，明确改换楼栋、梯号或楼层时重新定位。
      const floor = part.match(FLOOR)?.[0]
      const continuation = !label && current?.lift && site === current.site &&
        (!floor || !current.floor || floor === current.floor)
      if (!continuation) {
        const identifier = label || floor || '电梯'
        const key = site + '|' + identifier
        current = lifts.get(key)
        if (!current) {
          current = { site, lift: label || generic, identifier, floor, parts: [] }
          lifts.set(key, current)
          groups.push(current)
        }
      }
    } else {
      const place = part.match(OTHER_PLACE)?.[0]
      if (!current || (place && place !== current.place && (FAULT.test(part) || OTHER_RISK.test(part)))) {
        current = { site, place, parts: [] }
        groups.push(current)
      }
    }
    current.parts.push(part)
  }
  return groups
}
