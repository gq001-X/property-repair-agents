import test from 'node:test'
import assert from 'node:assert/strict'

import { demo } from '../demo.mjs'
import { intake } from '../core.mjs'
import { priority } from '../agents/priority.mjs'
import {
  EMERGENCY_CHECKLIST,
  RESPONSE_TIME_TABLE,
  assessPriority,
  extractRiskSignals,
  getPriorityRule,
  listPriorityRules,
} from '../skills/emergency-triage-matcher/index.mjs'

const scheduledAgents = { ...demo, priority }

test('priority 导出按接口返回 level 与 basis', () => {
  assert.equal(typeof priority, 'function')
  const result = priority({ fault: '灯坏了', impact: '走廊', urgent: false })
  assert.equal(result.level, '普通')
  assert.equal(typeof result.basis, 'string')
  assert.ok(result.basis.trim())
  assert.deepEqual(Object.keys(result).sort(), ['basis', 'level'])
})

test('普通灯坏保持普通且接入调度器后不提醒', async () => {
  const result = priority({ fault: '走廊灯坏了', impact: '走廊', urgent: false })
  assert.equal(result.level, '普通')
  assert.match(result.basis, /未命中急修清单/)

  const ticket = await intake('三楼走廊灯坏了', scheduledAgents)
  assert.equal(ticket.risk.level, '普通')
  assert.equal(ticket.alerted, false)
})

test('电梯困人缺少位置也立即升级并接入调度器提醒', async () => {
  const direct = priority({ fault: '电梯有人被困', impact: '', urgent: true })
  assert.equal(direct.level, '急修')
  assert.match(direct.basis, /P-01/)
  assert.match(direct.basis, /5 分钟内/)

  let context
  const ticket = await intake('电梯有人被困', {
    ...demo,
    priority(input) {
      context = input
      return priority(input)
    },
  })
  assert.deepEqual(Object.keys(context).sort(), ['fault', 'impact', 'urgent'])
  assert.equal(ticket.risk.level, '急修')
  assert.ok(ticket.alerted)
})

test('否定停电不被误报，并保留对比分句中的真险情', () => {
  for (const text of [
    '没有停电',
    '灯坏了，没有停电',
    '未发生停电',
    '没有发生大面积停电',
  ]) {
    const result = priority({ fault: text, impact: '', urgent: false })
    assert.equal(result.level, '普通', text)
    assert.match(result.basis, /否定描述/)
  }

  const stillUrgent = priority({
    fault: '没有停电，但有人被困在电梯里',
    impact: '',
    urgent: false,
  })
  assert.equal(stillUrgent.level, '急修')
  assert.match(stillUrgent.basis, /P-01/)

  const excluded = priority({ fault: '电梯困人已排除', impact: '', urgent: false })
  assert.equal(excluded.level, '普通')
  assert.match(excluded.basis, /否定描述/)
})

test('没有停电的完整报修接入调度器后保持普通', async () => {
  const ticket = await intake('三楼走廊灯坏了，没有停电', scheduledAgents)
  assert.equal(ticket.risk.level, '普通')
  assert.equal(ticket.alerted, false)
})

test('信息不足时暂列普通并标记人工复核', () => {
  const assessment = assessPriority({ fault: '', impact: '', urgent: false })
  assert.equal(assessment.level, '普通')
  assert.deepEqual(assessment.missing, ['故障现象', '影响范围'])
  assert.equal(assessment.requiresManualReview, true)

  const result = priority({ fault: '', impact: '', urgent: false })
  assert.equal(result.level, '普通')
  assert.match(result.basis, /缺少故障现象、影响范围/)
  assert.match(result.basis, /补充信息后复核/)
})

test('互相矛盾的风险标记按安全优先升级并转人工复核', () => {
  const assessment = assessPriority({ fault: '没有停电', impact: '', urgent: true })
  assert.equal(assessment.level, '急修')
  assert.equal(assessment.ruleId, 'P-U-01')
  assert.equal(assessment.requiresManualReview, true)

  const result = priority({ fault: '没有停电', impact: '', urgent: true })
  assert.equal(result.level, '急修')
  assert.match(result.basis, /安全优先/)
  assert.match(result.basis, /人工复核/)
})

test('大面积停电、持续漏水和危险环境信号命中对应急修规则', () => {
  const cases = [
    [{ fault: '停电', impact: '多户', urgent: false }, 'P-05'],
    [{ fault: '持续漏水', impact: '一户', urgent: false }, 'P-04'],
    [{ fault: '厨房有燃气味', impact: '', urgent: false }, 'P-02'],
    [{ fault: '配电箱冒烟', impact: '', urgent: false }, 'P-03'],
  ]
  for (const [input, ruleId] of cases) {
    assert.equal(priority(input).level, '急修', ruleId)
    assert.equal(assessPriority(input).ruleId, ruleId)
  }

  assert.equal(priority({ fault: '停电', impact: '一户', urgent: false }).level, '普通')
})

test('急修工具可独立查询且返回只读演示数据', () => {
  const signals = extractRiskSignals({
    fault: '没有停电也没有漏水',
    impact: '',
    urgent: false,
  })
  assert.deepEqual(signals.positive, [])
  assert.deepEqual(
    signals.negated.map(signal => signal.label),
    ['停电', '漏水'],
  )
  assert.equal(getPriorityRule('P-01').responseMinutes, 5)
  assert.equal(getPriorityRule('不存在'), null)
  assert.equal(RESPONSE_TIME_TABLE['P-05'].responseMinutes, 15)
  assert.ok(EMERGENCY_CHECKLIST.every(rule => rule.level === '急修'))
  assert.ok(listPriorityRules('普通').every(rule => rule.level === '普通'))
  assert.ok(Object.isFrozen(signals))
  assert.ok(Object.isFrozen(signals.positive))
})
