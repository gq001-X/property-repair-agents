import test from 'node:test'
import assert from 'node:assert/strict'
import { followup } from '../agents/followup.mjs'
import { advance, intake } from '../core.mjs'
import { demo } from '../demo.mjs'
import { verifyCompletion } from '../skills/completion-verifier/index.mjs'

const agents = { ...demo, followup }

const scenarios = [
  ['凭据齐全且住户确认解决', true, '已解决', '结单', '待确认结单'],
  ['住户反馈仍有故障', true, '未解决', '返修', '待确认返修'],
  ['凭据缺失且住户确认解决', false, '已解决', '补资料', '待人工核实'],
  ['凭据齐全但住户未回复', true, '未回复', '补资料', '待人工核实'],
  ['凭据缺失且住户反馈仍有故障', false, '未解决', '返修', '待确认返修'],
  ['凭据标记类型异常', 'true', '已解决', '补资料', '待人工核实'],
  ['反馈状态异常', true, '未知', '补资料', '待人工核实'],
]

for (const [name, proof, feedback, suggestion, stage] of scenarios) {
  test(name, async () => {
    const review = Object.freeze({ proof, feedback })
    assert.deepEqual(followup(review), { suggestion })

    const ticket = await intake('三楼走廊灯坏了', agents)
    const id = ticket.id
    await advance(ticket, '确认派工', agents)
    await advance(ticket, '核验回访', agents, review)

    assert.equal(ticket.stage, stage)
    const entry = ticket.log.find(({ agent }) => agent === 'followup')
    assert.equal(entry.result, '完成')
    assert.deepEqual(JSON.parse(entry.basis), { suggestion })

    if (suggestion === '返修') {
      await advance(ticket, '确认返修', agents)
      assert.equal(ticket.id, id)
      assert.equal(ticket.stage, '待确认派工')
    } else if (suggestion === '结单') {
      await advance(ticket, '确认结单', agents)
      assert.equal(ticket.stage, '已结单')
    } else {
      await assert.rejects(advance(ticket, '确认结单', agents))
    }
  })
}

test('完工核验器可独立调用并区分未回复与未知反馈', () => {
  assert.deepEqual(verifyCompletion({ proof: true, feedback: '未回复' }), {
    hasProof: true,
    feedback: '未回复',
  })
  assert.deepEqual(verifyCompletion({}), { hasProof: false, feedback: null })
  assert.deepEqual(followup({ feedback: '已解决' }), { suggestion: '补资料' })
})

test('调度器收到缺少 proof 字段的回访任务时留痕并转人工', async () => {
  const ticket = await intake('三楼走廊灯坏了', agents)
  await advance(ticket, '确认派工', agents)
  await advance(ticket, '核验回访', agents, { feedback: '已解决' })
  assert.equal(ticket.stage, '待人工核实')
  assert.equal(ticket.log.find(({ agent }) => agent === 'followup').result, '转人工')
})
