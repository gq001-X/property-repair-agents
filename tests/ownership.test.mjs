import test from 'node:test'
import assert from 'node:assert/strict'
import { ownership } from '../agents/ownership.mjs'
import { intake } from '../core.mjs'
import { demo } from '../demo.mjs'
import {
  RESPONSIBILITY_RULES,
  getResponsibilityRule,
  matchResponsibilityRules,
} from '../skills/ownership-rule-matcher/index.mjs'

const agents = { ...demo, ownership }

test('规则匹配器检索公共区域规则并保留输入不变', () => {
  const input = { location: '三楼公共走廊', fault: '照明灯具不亮' }
  const snapshot = structuredClone(input)
  const match = matchResponsibilityRules(input)

  assert.equal(match.scope, '公共')
  assert.equal(match.ruleId, 'R-PUB-01')
  assert.equal(match.ruleTitle, '公共区域内的通用设施')
  assert.equal(match.requiresManualReview, false)
  assert.deepEqual(match.missing, [])
  assert.ok(match.evidence.location.matches.includes('公共通行区域'))
  assert.deepEqual(input, snapshot)
  assert.ok(RESPONSIBILITY_RULES.some(rule => rule.id === match.ruleId))
  assert.equal(getResponsibilityRule(match.ruleId).scope, '公共')
})

test('公共走廊接入调度器后继续由现有模拟角色处理', async () => {
  const ticket = await intake('三楼走廊灯坏了', agents)

  assert.equal(ticket.owner.scope, '公共')
  assert.match(ticket.owner.basis, /规则 R-PUB-01/)
  assert.match(ticket.owner.basis, /缺失信息：无/)
  assert.equal(ticket.stage, '待确认派工')
  assert.ok(ticket.dispatch)
  assert.equal(ticket.dispatch.trade, '电工')

  const ownershipLog = ticket.log.find(entry => entry.agent === 'ownership')
  assert.equal(ownershipLog.result, '完成')
  assert.match(ownershipLog.basis, /R-PUB-01/)
})

test('户内设施按户内责任规则研判并可接入调度器', async () => {
  const match = matchResponsibilityRules({
    location: '户内卫生间',
    fault: '洗手盆水龙头漏水',
  })
  assert.equal(match.scope, '户内')
  assert.equal(match.ruleId, 'R-HOME-01')
  assert.equal(match.requiresManualReview, false)
  assert.ok(match.evidence.facility.matches.includes('住户自用设备'))

  const ticket = await intake('家里灯坏了', agents)
  assert.equal(ticket.owner.scope, '户内')
  assert.match(ticket.owner.basis, /规则 R-HOME-01/)
  assert.equal(ticket.stage, '待确认派工')
})

test('明确公共设施可单独参与研判并保留缺失位置', () => {
  const match = matchResponsibilityRules({
    location: '',
    fault: '公共给水立管漏水',
  })

  assert.equal(match.scope, '公共')
  assert.equal(match.ruleId, 'R-PUB-02')
  assert.equal(match.requiresManualReview, false)
  assert.deepEqual(match.missing, ['故障位置（用于现场复核）'])
  assert.ok(match.evidence.facility.matches.includes('公共主管线'))
})

test('漏点不明时缺少管段信息并转现场确认', async () => {
  const match = matchResponsibilityRules({ location: '家里', fault: '漏水' })

  assert.equal(match.scope, '待核实')
  assert.equal(match.ruleId, 'R-MANUAL-LEAK')
  assert.equal(match.requiresManualReview, true)
  assert.deepEqual(match.missing, ['漏点位置与所属管段'])

  const ticket = await intake('家里漏水，要求赔偿', agents)
  assert.equal(ticket.owner.scope, '待核实')
  assert.match(ticket.owner.basis, /规则 R-MANUAL-LEAK/)
  assert.match(ticket.owner.basis, /转现场确认并标记人工复核/)
  assert.equal(ticket.stage, '待人工核实')
  assert.equal(ticket.dispatch, undefined)
})

test('位置与设施权属冲突时转人工复核', () => {
  const result = ownership({
    location: '公共走廊',
    fault: '户内水龙头漏水',
  })

  assert.equal(result.scope, '待核实')
  assert.match(result.basis, /规则 R-MANUAL-CONFLICT/)
  assert.match(result.basis, /位置与设施的权属边界/)
  assert.match(result.basis, /人工复核/)
})

test('必要信息缺失或输入异常时返回待核实且保持接口完整', () => {
  for (const input of [
    {},
    { location: '', fault: '' },
    { location: 42, fault: null },
    null,
    ['公共走廊', '灯坏了'],
  ]) {
    const result = ownership(input)
    assert.equal(result.scope, '待核实')
    assert.equal(typeof result.scope, 'string')
    assert.ok(result.scope.trim())
    assert.equal(typeof result.basis, 'string')
    assert.ok(result.basis.trim())
    assert.match(result.basis, /规则 R-MANUAL-MISSING/)
    assert.match(result.basis, /缺失信息：/)
  }
})
