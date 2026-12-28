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

test('否定的困梯描述保留为反证，按钮故障仍可受理', async () => {
  const fault = '电梯里没有乘客被困，只是按钮坏了'
  const result = assessPriority({ fault })
  assert.equal(result.ruleId, 'P-NORMAL')
  assert.deepEqual(result.negatedSignals, ['电梯困人'])
  const ticket = await intake(fault, demo)
  assert.equal(ticket.fields.fault, '电梯按钮故障')
  assert.equal(ticket.fields.urgent, false)
  assert.equal(ticket.log.some(entry => entry.result === '模拟值班提醒'), false)
})

test('混合报修保留两种证据，提醒和派工指向发生困人的电梯', async () => {
  const fault = '一号电梯没人被困，二号电梯卡在五楼，里面有两个人'
  const signals = extractRiskSignals({ fault })
  assert.ok(signals.negated.some(item => item.key === 'elevatorTrap'))
  assert.ok(signals.positive.some(item => item.key === 'elevatorTrap'))
  assert.equal(assessPriority({ fault }).ruleId, 'P-01')
  const ticket = await intake(fault, demo)
  assert.equal(ticket.fields.fault, '电梯困人')
  assert.equal(ticket.fields.location, '五楼二号电梯')
  assert.equal(ticket.dispatch.trade, '电梯维保')
  assert.equal(ticket.log.filter(entry => entry.result === '模拟值班提醒').length, 1)
})

test('停梯与有人需属于同一部电梯，标点和报修顺序不改变分级', () => {
  for (const separator of ['，', '；', '。', '\n', '']) {
    for (const [first, second, rule] of [
      ['1号电梯无人被困', '2号电梯卡住了，里面有两个人', 'P-01'],
      ['1号电梯卡住了', '2号电梯内有人', 'P-NORMAL'],
    ]) {
      for (const fault of [first + separator + second, second + separator + first]) {
        assert.equal(assessPriority({ fault }).ruleId, rule, fault)
      }
    }
  }
})

test('受理保留涉险梯号前的楼栋，不借用另一部梯的楼层和人数', async () => {
  const ticket = await intake('一号电梯在三楼，里面有三人，4号楼2号梯卡在五楼，轿厢内还有两名乘客', demo)
  assert.equal(ticket.fields.location, '4号楼五楼2号梯')
  assert.equal(ticket.fields.impact, '两名乘客')
  assert.equal(ticket.risk.level, '急修')
  assert.equal(ticket.stage, '待确认派工')
  const single = await intake('3号楼，2号电梯卡住，轿厢内有2人', demo)
  assert.equal(single.fields.location, '3号楼2号电梯')
  assert.equal(single.stage, '待确认派工')
})

test('解困说明只作用于本梯此前的险情，部分脱困或新险情仍提醒', () => {
  for (const [fault, expected] of [
    ['电梯里有人被困，但是人已经出来了', 'P-NORMAL'],
    ['电梯里有两人被困，一人已经出来了', 'P-01'],
    ['电梯突然停住，里面有两人，一人已经出来了', 'P-01'],
    ['一号电梯有人被困，乘客已全部脱困，另一台卡在五楼，里面有两人', 'P-01'],
    ['电梯里有人被困，乘客已经脱困，现在电梯又卡住了，里面有两个人', 'P-01'],
  ]) assert.equal(assessPriority({ fault }).ruleId, expected, fault)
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
