import test from 'node:test'
import assert from 'node:assert/strict'
import { dispatch, inspectDispatch } from '../agents/dispatch.mjs'
import { intake } from '../core.mjs'
import { demo } from '../demo.mjs'
import {
  TRADE_SKILLS,
  TRADE_NAMES,
  DUTY_ROSTER,
  matchTrades,
  getOnDutyStaff,
  selectAvailableStaff,
  matchDispatch,
  buildDispatchDraft,
  UNAVAILABLE,
  UNKNOWN_TRADE,
} from '../skills/dispatch-schedule-matcher/index.mjs'

/* 维修派工模块接入现有调度器：其他角色沿用 demo.mjs 模拟实现。 */
const agents = { ...demo, dispatch }

/* ===== 工具函数层：可独立调用 ===== */

test('工具函数：技能表检索按故障现象命中工种并排序', () => {
  const light = matchTrades('灯坏了')
  assert.equal(light[0].trade, '电工')
  assert.ok(light[0].hits.includes('灯'))

  const elevator = matchTrades('电梯有人被困')
  assert.equal(elevator[0].trade, '电梯维保')
  assert.deepEqual([...elevator[0].hits].sort(), ['电梯', '被困'].sort())

  const water = matchTrades('水龙头漏水')
  assert.equal(water[0].trade, '水暖工')
  assert.ok(water[0].hits.includes('水龙头') && water[0].hits.includes('漏水'))

  assert.deepEqual(matchTrades('房间有异响'), [])
  assert.deepEqual(matchTrades(''), [])
  assert.deepEqual(matchTrades(null), [])
  assert.ok(TRADE_SKILLS.length >= 4 && TRADE_NAMES.includes('电工'))
})

test('工具函数：值班表查询区分在岗、忙碌与休班', () => {
  const electricians = getOnDutyStaff('电工')
  assert.deepEqual(electricians.map(item => item.name), ['模拟电工 A', '模拟电工 B', '模拟电工 C'])

  const available = selectAvailableStaff('电工', '普通')
  assert.deepEqual(available.map(item => item.name), ['模拟电工 A', '模拟电工 C'])
  assert.ok(available.every(item => item.onDuty && !item.busy))

  const water = getOnDutyStaff('水暖工')
  assert.equal(water.length, 2)
  assert.ok(water.every(item => item.busy))
  assert.deepEqual(selectAvailableStaff('水暖工', '急修'), [])
  assert.deepEqual(getOnDutyStaff('不存在的工种'), [])

  // 急修优先持有急修资格的人员
  const roster = [
    Object.freeze({ id: 'X-1', name: '普通资格甲', trade: '电工', onDuty: true, busy: false, emergency: false }),
    Object.freeze({ id: 'X-2', name: '急修资格乙', trade: '电工', onDuty: true, busy: false, emergency: true }),
  ]
  assert.deepEqual(selectAvailableStaff('电工', '急修', roster).map(item => item.name), ['急修资格乙', '普通资格甲'])
  assert.deepEqual(selectAvailableStaff('电工', '普通', roster).map(item => item.name), ['普通资格甲', '急修资格乙'])
})

test('工具函数：模拟值班表为只读虚构数据', () => {
  assert.ok(Object.isFrozen(DUTY_ROSTER))
  assert.ok(DUTY_ROSTER.every(item => Object.isFrozen(item)))
  assert.ok(DUTY_ROSTER.every(item => item.name.startsWith('模拟')))
})

/* ===== 业务判断层：正常、信息缺失、异常 ===== */

test('正常匹配：公开区域照明故障推荐电工及首选接单人', () => {
  const input = { fault: '灯坏了', scope: '公共', level: '普通' }
  const snapshot = structuredClone(input)
  const result = dispatch(input)

  assert.deepEqual(Object.keys(result).sort(), ['candidate', 'trade'])
  assert.equal(result.trade, '电工')
  assert.equal(result.candidate, '模拟电工 A')
  assert.deepEqual(input, snapshot)

  const detail = inspectDispatch(input)
  assert.deepEqual(detail.candidates, ['模拟电工 A', '模拟电工 C'])
  assert.deepEqual(detail.backups, ['模拟电工 C'])
  assert.deepEqual(detail.busyStaff, ['模拟电工 B'])
  assert.equal(detail.requiresManualReview, false)
  assert.match(detail.reason, /电工/)
})

test('正常匹配：急修电梯故障推荐电梯维保', () => {
  const result = inspectDispatch({ fault: '电梯有人被困', scope: '公共', level: '急修' })
  assert.equal(result.trade, '电梯维保')
  assert.equal(result.candidate, '模拟维保 A')
  assert.equal(result.requiresManualReview, false)
  assert.deepEqual(result.offDutyStaff, ['模拟维保 B'])
})

test('人员忙碌：在岗水暖工均忙碌时无人可派并列出忙碌名单', () => {
  const result = inspectDispatch({ fault: '水龙头漏水', scope: '户内', level: '急修' })
  assert.equal(result.trade, '水暖工')
  assert.equal(result.candidate, UNAVAILABLE)
  assert.deepEqual(result.busyStaff, ['模拟水暖工 A', '模拟水暖工 B'])
  assert.deepEqual(result.offDutyStaff, ['模拟水暖工 C'])
  assert.equal(result.requiresManualReview, true)
  assert.match(result.reason, /均忙碌/)
  assert.deepEqual(result.candidates, [])
})

test('无人可派：技能表无匹配工种时返回待核实', () => {
  const result = inspectDispatch({ fault: '冒烟', scope: '公共', level: '急修' })
  assert.equal(result.trade, UNKNOWN_TRADE)
  assert.equal(result.candidate, UNAVAILABLE)
  assert.equal(result.requiresManualReview, true)
  assert.match(result.reason, /未匹配到/)
})

test('无人可派：工种存在但当前无在岗人员', () => {
  const result = inspectDispatch({ fault: '燃气泄漏', scope: '户内', level: '急修' })
  assert.equal(result.trade, '燃气维修工')
  assert.equal(result.candidate, UNAVAILABLE)
  assert.deepEqual(result.offDutyStaff, ['模拟燃气工 A'])
  assert.equal(result.requiresManualReview, true)
  assert.match(result.reason, /无在岗人员/)
})

test('人员忙碌：自定义空值班表同样转人工', () => {
  const result = matchDispatch({ fault: '灯不亮', scope: '公共', level: '普通' }, { roster: [] })
  assert.equal(result.trade, '电工')
  assert.equal(result.candidate, UNAVAILABLE)
  assert.equal(result.requiresManualReview, true)
})

test('信息缺失与异常输入：字段恒为非空字符串且不改动输入', () => {
  const cases = [
    {},
    { fault: '', scope: '公共', level: '普通' },
    { fault: '灯坏了', scope: '待核实', level: '普通' },
    { fault: '灯坏了', scope: '', level: '普通' },
    { fault: '灯坏了', scope: '公共', level: '' },
    { fault: '灯坏了', scope: '公共', level: '特急' },
    { fault: 42, scope: null, level: undefined },
    null,
    ['灯坏了', '公共', '普通'],
  ]
  for (const input of cases) {
    const snapshot = input && typeof input === 'object' ? structuredClone(input) : input
    const result = dispatch(input)
    assert.equal(typeof result.trade, 'string')
    assert.ok(result.trade.trim())
    assert.equal(typeof result.candidate, 'string')
    assert.ok(result.candidate.trim())
    assert.equal(result.candidate, UNAVAILABLE)
    assert.deepEqual(input, snapshot)

    const detail = inspectDispatch(input)
    assert.equal(detail.requiresManualReview, true)
    assert.ok(detail.reason.trim())
    assert.ok(detail.missing.length > 0)
  }

  const missingFault = inspectDispatch({ fault: '', scope: '公共', level: '普通' })
  assert.equal(missingFault.trade, UNKNOWN_TRADE)
  assert.ok(missingFault.missing.includes('故障现象'))

  const badScope = inspectDispatch({ fault: '灯坏了', scope: '待核实', level: '普通' })
  assert.equal(badScope.trade, UNKNOWN_TRADE)
  assert.match(badScope.reason, /待核实/)

  const missingLevel = inspectDispatch({ fault: '灯坏了', scope: '公共', level: '' })
  assert.equal(missingLevel.trade, '电工')
  assert.equal(missingLevel.candidate, UNAVAILABLE)
  assert.ok(missingLevel.missing.includes('紧急程度'))
})

test('只读边界：dispatch 只读取 fault、scope、level 三个字段', () => {
  const allowed = new Set(['fault', 'scope', 'level'])
  const guarded = new Proxy(
    { fault: '灯坏了', scope: '公共', level: '普通' },
    {
      get(target, prop) {
        if (typeof prop === 'string' && !allowed.has(prop)) throw Error(`读取了未授权字段 ${prop}`)
        return target[prop]
      },
    },
  )
  const result = dispatch(guarded)
  assert.equal(result.trade, '电工')
  assert.equal(result.candidate, '模拟电工 A')
})

test('草稿层：派工草稿均需管家确认', () => {
  const ok = buildDispatchDraft(inspectDispatch({ fault: '灯坏了', scope: '公共', level: '普通' }))
  assert.match(ok.draft, /电工 模拟电工 A/)
  assert.match(ok.draft, /备选：模拟电工 C/)
  assert.match(ok.draft, /管家确认/)
  assert.equal(ok.requiresManagerReview, true)

  const fail = buildDispatchDraft(inspectDispatch({ fault: '水龙头漏水', scope: '户内', level: '急修' }))
  assert.match(fail.draft, /无人可派/)
  assert.match(fail.draft, /管家人工协调/)
  assert.equal(fail.requiresManagerReview, true)

  const empty = buildDispatchDraft(null)
  assert.ok(empty.draft.trim().length > 0)
  assert.equal(empty.requiresManagerReview, true)
})

/* ===== 接入现有调度器：其他角色沿用 demo.mjs ===== */

test('正常场景：三楼走廊灯坏了推荐电工并等待管家确认', async () => {
  const t = await intake('三楼走廊灯坏了', agents)
  assert.equal(t.owner.scope, '公共')
  assert.equal(t.risk.level, '普通')
  assert.equal(t.stage, '待确认派工')
  assert.deepEqual(t.dispatch, { trade: '电工', candidate: '模拟电工 A' })
  assert.match(t.notice.draft, /等待管家确认派工/)

  const log = t.log.find(entry => entry.agent === 'dispatch')
  assert.equal(log.result, '完成')
  assert.match(log.basis, /模拟电工 A/)
})

test('正常场景：电梯急修接入调度器推荐电梯维保并已提醒值班端', async () => {
  let warned = false
  const t = await intake('走廊电梯有人被困，影响多人', agents, () => { warned = true })
  assert.ok(warned && t.alerted)
  assert.equal(t.owner.scope, '公共')
  assert.equal(t.risk.level, '急修')
  assert.equal(t.stage, '待确认派工')
  assert.deepEqual(t.dispatch, { trade: '电梯维保', candidate: '模拟维保 A' })
})

test('人员忙碌：户内急修水龙头漏水无人可派并转管家处理', async () => {
  const t = await intake('厨房水龙头漏水，影响一户', agents)
  assert.equal(t.owner.scope, '户内')
  assert.equal(t.risk.level, '急修')
  assert.deepEqual(t.dispatch, { trade: '水暖工', candidate: '无人可派' })
  assert.equal(t.stage, '待人工核实')
  assert.match(t.notice.draft, /人工核实/)

  const detail = inspectDispatch({ fault: t.fields.fault, scope: t.owner.scope, level: t.risk.level })
  assert.deepEqual(detail.busyStaff, ['模拟水暖工 A', '模拟水暖工 B'])
  assert.equal(detail.requiresManualReview, true)
})

test('无人可派：技能表无匹配工种时接入调度器转人工', async () => {
  const t = await intake('走廊冒烟', agents)
  assert.equal(t.fields.fault, '冒烟')
  assert.equal(t.owner.scope, '公共')
  assert.equal(t.risk.level, '急修')
  assert.deepEqual(t.dispatch, { trade: '待核实', candidate: '无人可派' })
  assert.equal(t.stage, '待人工核实')
})

test('无人可派：燃气维修工休班时接入调度器转人工', async () => {
  const t = await intake('厨房燃气泄漏，影响一户', agents)
  assert.equal(t.fields.fault, '燃气泄漏')
  assert.equal(t.owner.scope, '户内')
  assert.deepEqual(t.dispatch, { trade: '燃气维修工', candidate: '无人可派' })
  assert.equal(t.stage, '待人工核实')
})

test('信息缺失：报修内容不全时不进入派工节点', async () => {
  const t = await intake('报修', agents)
  assert.equal(t.stage, '待补充')
  assert.equal(t.dispatch, undefined)
  assert.ok(!t.log.some(entry => entry.agent === 'dispatch'))

  const partial = await intake('三楼灯坏了', agents)
  assert.equal(partial.stage, '待补充')
  assert.equal(partial.dispatch, undefined)
})

/* ===== 异常与需人工处理 ===== */

test('异常场景：派工模块抛错时调度器转人工并留痕', async () => {
  const t = await intake('三楼走廊灯坏了', { ...demo, dispatch: () => { throw Error('offline') } })
  assert.equal(t.dispatch, null)
  assert.equal(t.stage, '待人工核实')
  const log = t.log.filter(entry => entry.agent === 'dispatch').pop()
  assert.equal(log.result, '转人工')
})

test('异常场景：派工输出缺字段或为空时转人工留痕', async () => {
  for (const bad of [() => ({}), () => ({ trade: '', candidate: '模拟电工 A' }), () => ({ trade: '电工' }), () => null]) {
    const t = await intake('三楼走廊灯坏了', { ...demo, dispatch: bad })
    assert.equal(t.dispatch, null)
    assert.equal(t.stage, '待人工核实')
    const log = t.log.filter(entry => entry.agent === 'dispatch').pop()
    assert.equal(log.result, '转人工')
  }
})

test('异常场景：派工模块超时只停止等待并留痕', async () => {
  const t = await intake('三楼走廊灯坏了', { ...demo, dispatch: () => new Promise(() => {}) })
  assert.equal(t.stage, '待人工核实')
  const log = t.log.filter(entry => entry.agent === 'dispatch').pop()
  assert.equal(log.result, '转人工')
})

test('无副作用：多次调用结果一致且不修改值班表', () => {
  const rosterSnapshot = structuredClone(DUTY_ROSTER)
  const first = inspectDispatch({ fault: '灯坏了', scope: '公共', level: '普通' })
  const second = inspectDispatch({ fault: '灯坏了', scope: '公共', level: '普通' })
  assert.deepEqual(first, second)
  assert.deepEqual(DUTY_ROSTER, rosterSnapshot)
})
