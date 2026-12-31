import { sampleRecords } from './completion.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {extract,intake,advance,validate,invoke} from './core.mjs'
import {demo} from './demo.mjs'
const normal='三楼走廊灯坏了'
test('空值与长度',()=>{assert.throws(()=>extract(' '));assert.throws(()=>extract('灯'.repeat(801)))})
test('缺信息追问',()=>assert.equal(extract('报修').questions.length,3))
test('权限校验',()=>assert.throws(()=>validate({agent:'priority',permission:'写入'})))
test('不等责任结果就提醒',async()=>{
 let hit=false
 const t=await intake('电梯有人被困',{...demo,ownership:c=>{assert.ok(hit);return demo.ownership(c)}},()=>{hit=true})
 assert.ok(hit && t.alerted && !t.dispatch)
})
test('电梯困人先预警，缺楼号时追问位置，已有定位信息时不重复追问', async () => {
  const ticket = await intake('电梯里有人被困，楼号不清楚', demo)
  assert.ok(ticket.alerted)
  assert.equal(ticket.stage, '待补充')
  assert.ok(ticket.fields.questions.some(question => question.includes('哪栋楼')))
  assert.deepEqual(extract('三号楼电梯里有2人被困').questions, [])
  assert.deepEqual(extract('电梯里有2人被困，在3号楼').questions, [])
})
test('漏水和费用',async()=>{const t=await intake('家里漏水，要求赔偿',demo);assert.ok(t.alerted&&t.fields.money&&t.stage==='待人工核实')})
test('无可用工种',async()=>assert.equal((await intake('走廊堵塞',demo)).stage,'待人工核实'))
test('超时留痕',async()=>{const t={stage:'受理',log:[]};assert.equal(await invoke(t,{priority:()=>new Promise(()=>{})},'priority',extract(normal),12),null);assert.equal(t.log[0].result,'转人工')})
test('无效委托输出',async()=>assert.equal((await intake(normal,{...demo,ownership:()=>({})})).stage,'待人工核实'))
for(const [feedback,proof,result] of [['已解决',true,'待确认结单'],['未解决',true,'待确认返修'],['已解决',false,'待人工核实']]){
 test(result,async()=>{
  const t=await intake(normal,demo)
  assert.equal(t.dispatch.trade,'电工')
  await assert.rejects(advance(t,'确认结单',demo))
  await advance(t,'确认派工',demo)
  await advance(t,'核验回访',demo,{records:sampleRecords(t,proof,feedback)})
  assert.equal(t.stage,result)
  if(result==='待确认结单'){await advance(t,'确认结单',demo);assert.equal(t.stage,'已结单')}
  if(result==='待确认返修'){const id=t.id;await advance(t,'确认返修',demo);assert.equal(t.id,id);assert.equal(t.stage,'待确认派工')}
 })
}
test('明确否定与电话脱敏',()=>{
 const fields=extract('三楼走廊灯坏了，没有停电，13800000000')
 assert.equal(fields.urgent,false)
 assert.ok(!JSON.stringify(fields).includes('13800000000'))
})
test('分级失败转人工并提醒',async()=>{
 const t=await intake(normal,{...demo,priority:()=>{throw Error('offline')}})
 assert.ok(t.alerted && !t.dispatch)
})

test('厨房水龙头进入真实研判并保留急修信号',async()=>{
 const t=await intake('厨房水龙头漏水，影响一户',demo)
 assert.equal(t.fields.fault,'水龙头漏水')
 assert.equal(t.owner.scope,'户内')
 assert.match(t.owner.basis,/R-HOME-01/)
 assert.ok(t.alerted)
})
test('户内发现公共立管漏水保留冲突证据',async()=>{
 const t=await intake('厨房公共给水立管漏水，影响多户',demo)
 assert.equal(t.owner.scope,'待核实')
 assert.equal(t.stage,'待人工核实')
})
test('漏点未知不推定户内责任',async()=>{
 const t=await intake('家里漏水，漏点不清楚',demo)
 assert.equal(t.owner.scope,'待核实')
 assert.ok(t.alerted)
})

test('演示入口使用住户沟通模块并保留费用复核',async()=>{
 const t=await intake('三楼走廊灯坏了，要求赔偿',demo)
 assert.match(t.notice.draft,/等待管家确认派工/)
 await advance(t,'确认派工',demo)
 assert.match(t.notice.draft,/已确认安排电工/)
 assert.match(t.notice.draft,/费用与赔偿事项需由管家审核/)
})

test('演示入口匹配水暖工并拦截全忙和休班工种',async()=>{
 const water=await intake('厨房水龙头漏水，影响一户',demo)
 assert.equal(water.dispatch.trade,'水暖工')
 assert.equal(water.dispatch.candidate,'无人可派')
 assert.equal(water.stage,'待人工核实')
 const gas=await intake('厨房燃气泄漏，影响一户',demo)
 assert.equal(gas.dispatch.candidate,'无人可派')
 assert.equal(gas.stage,'待人工核实')
 await assert.rejects(advance(gas,'确认派工',demo))
})

test('演示回访接入正式模块，住户未回复时禁止结单',async()=>{
 const {followup}=await import('./agents/followup.mjs')
 assert.equal(demo.followup,followup)
 const t=await intake('三楼走廊灯坏了',demo)
 await advance(t,'确认派工',demo)
 await advance(t,'核验回访',demo,{records:sampleRecords(t,true,'未回复')})
 assert.equal(t.stage,'待人工核实')
 await assert.rejects(advance(t,'确认结单',demo))
})

test('演示页接入急修模块，正常、缺项急修与否定信号分开处理',async()=>{
 const {priority}=await import('./agents/priority.mjs')
 assert.equal(demo.priority,priority)
 for(const [desc,alerted] of [['三楼走廊灯坏了',false],['电梯有人被困',true],['三楼走廊灯坏了，没有停电',false],['厨房燃气泄漏，影响一户',true]]){
  const t=await intake(desc,demo)
  assert.equal(t.alerted,alerted)
  assert.match(t.risk.basis,/建议响应时限/)
 }
})
