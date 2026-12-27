import {intake,advance} from './core.mjs'
import {demo} from './demo.mjs'
const el=id=>document.getElementById(id)
let ticket
function button(parent,title,fn){
  const b=document.createElement('button')
  b.type='button'
  b.textContent=title
  b.onclick=fn
  parent.append(b)
}
for(const sample of ['三楼走廊灯坏了','厨房水龙头漏水，影响一户','电梯有人被困','家里漏水，要求赔偿','报修']){
  button(el('samples'),sample,()=>{el('desc').value=sample})
}
async function run(fn){
  el('form').inert=true
  el('actions').inert=true
  try{await fn();render()}catch(e){el('alert').textContent=e.message}
  finally{el('form').inert=false;el('actions').inert=false}
}
el('form').onsubmit=e=>{
  e.preventDefault()
  el('result').hidden=true
  el('alert').textContent=''
  run(async()=>{ticket=await intake(el('desc').value,demo,reason=>{
    el('alert').textContent='已提醒模拟值班端 · '+reason
  })})
}
function render(){
  const t=ticket,f=t.fields
  el('stage').textContent=t.stage
  el('id').textContent='工单 '+t.id
  el('facts').textContent='位置：'+(f.location||'待补充')+'　现象：'+(f.fault||'待补充')+'　影响：'+(f.impact||'待补充')
  el('question').textContent=f.questions.join(' ')
  el('decision').textContent=[t.owner?.scope,t.owner?.basis,t.risk?.level,t.risk?.basis,t.dispatch?.trade,t.dispatch?.candidate].filter(Boolean).join(' · ')
  el('draft').textContent='待审核草稿：'+(t.notice?.draft||'请管家人工起草')
  const a=el('actions')
  a.replaceChildren()
  const next={'待确认派工':'确认派工','待确认返修':'确认返修','待确认结单':'确认结单'}[t.stage]
  if(next)button(a,next,()=>run(()=>advance(t,next,demo)))
  if(t.stage==='已派工'){
    for(const [title,proof,feedback] of [['有凭据，住户确认已解决',true,'已解决'],['住户反馈未解决',true,'未解决'],['缺少完工凭据',false,'已解决'],['住户未回复',true,'未回复']]){
      button(a,title,()=>run(()=>advance(t,'核验回访',demo,{proof,feedback})))
    }
  }
  el('logs').replaceChildren(...t.log.map(l=>{
    const li=document.createElement('li')
    li.textContent=[l.time,l.agent,l.result,l.basis].join(' · ')
    return li
  }))
  el('result').hidden=false
}
