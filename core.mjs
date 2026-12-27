export function extract(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 800)
    throw Error('请填写 1 至 800 字的报修描述')
  const clean = text.trim().replace(/1[3-9]\d{9}/g,'[电话已隐藏]')
  const location = clean.match(/(?:[一二三四五六七八九十\d]+[号栋单元楼层室]+)*(?:走廊|大厅|楼道|厨房|卫生间|电梯|地下室)|[一二三四五六七八九十\d]+[栋楼层室]|家里|户内/)?.[0] || ''
  const signal = clean.replace(/(?:没有|未发生|无|已排除)(?:人被困|人员被困|漏水|停电|困人|冒烟|燃气泄漏)/g,"")
  const fault = signal.match(/电梯.{0,8}(?:困人|被困|困住|出不来)|(?:(?:公共|共用|户内|自用)?(?:水龙头|洗手盆|马桶|淋浴|热水器|给水立管|排水立管|雨水管|污水主管|管道|管线|立管|主管)(?:处|正在|一直|开始|在)?)?漏水|停电|跳闸|灯.{0,4}(?:坏|不亮)|堵塞|门锁损坏|冒烟|燃气泄漏|有人被困/)?.[0] || ''
  const impact = clean.match(/整栋|全楼|多户|一户|多人|\d+人|走廊|楼道|家里|户内/)?.[0] || ''
  const questions = []
  if (!location) questions.push('故障在哪栋楼、哪一层或哪个区域？')
  if (location === '电梯' && fault.startsWith('电梯') && !/[一二三四五六七八九十\dA-Za-z]+(?:号楼|栋|座|单元|楼|层|号梯)/.test(clean)) {
    questions.push('被困电梯在哪栋楼、哪个单元？如知道电梯编号或所在楼层，请一并提供。')
  }
  if (!fault) questions.push('具体发生了什么故障？')
  if (!impact) questions.push('影响一户、多户还是公共区域？')
  return {location, fault, impact, questions, urgent:/被困|困人|困住|出不来|漏水|停电|冒烟|燃气泄漏/.test(signal), money:/费用|收费|赔偿|赔付/.test(clean)}
}

export const contracts = {
  ownership: ['归属研判',['location','fault'],['scope','basis']],
  priority: ['风险分级',['fault','impact','urgent'],['level','basis']],
  dispatch: ['建议派工',['fault','scope','level'],['trade','candidate']],
  notice: ['起草告知',['fault','trade','money','stage'],['draft']],
  followup: ['核验回访',['proof','feedback'],['suggestion']]
}

export function validate(job) {
  const spec = contracts[job.agent]
  if (!Object.hasOwn(contracts,job.agent) || job.goal !== spec[0] ||
      job.permission !== '只读建议' || job.done !== '字段齐全' || job.failure !== '转人工' ||
      JSON.stringify(job.expected)!==JSON.stringify(spec[2]) ||
      Object.keys(job.context).length!==spec[1].length ||
      !spec[1].every(k=>Object.hasOwn(job.context,k) && job.context[k]!=null))
    throw Error('委托契约不完整或权限不匹配')
}

export function audit(ticket,agent,result,basis) {
  ticket.log.push({seq:ticket.log.length+1,time:new Date().toISOString(),agent,result,basis,stage:ticket.stage})
}

export async function invoke(ticket,agents,name,values,timeout=3000) {
  const [goal,keys,expected]=contracts[name]
  let timer
  try {
    const context=Object.fromEntries(keys.map(k=>[k,values[k]]))
    const job={agent:name,goal,context,permission:'只读建议',expected:[...expected],done:'字段齐全',failure:'转人工'}
    validate(job)
    const out=await Promise.race([Promise.resolve().then(()=>agents[name](context)),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('超时')),timeout)})])
    if (!expected.every(k=>typeof out?.[k]==='string' && out[k].trim())) throw Error('字段缺失')
    const result=Object.fromEntries(expected.map(k=>[k,out[k]]))
    audit(ticket,name,'完成',JSON.stringify(result))
    return result
  } catch {
    audit(ticket,name,'转人工','调用失败、超时或输出无效')
    return null
  } finally {clearTimeout(timer)}
}

export async function intake(text,agents,onAlert=()=>{}) {
  const f=extract(text)
  const t={id:crypto.randomUUID(),fields:f,stage:'已受理',log:[],alerted:false}
  audit(t,'intake','提取',JSON.stringify(f))
  function alertDuty(reason){
    if(t.alerted)return
    t.alerted=true
    audit(t,'priority','模拟值班提醒',reason)
    onAlert(reason)
  }
  if(f.urgent)alertDuty('原文出现险情，请立即核实')
  const [owner,risk]=await Promise.all([
    invoke(t,agents,'ownership',f),
    invoke(t,agents,'priority',f).then(r=>{if(!r||r.level==='急修')alertDuty(r?.basis||'分级异常，请人工核实');return r})
  ])
  t.owner=owner
  t.risk=risk
  if(!owner||!risk||!['公共','户内'].includes(owner.scope)||!['普通','急修'].includes(risk.level)||f.questions.length){
    t.stage=f.questions.length?'待补充':'待人工核实'
  }else{
    t.dispatch=await invoke(t,agents,'dispatch',{...f,...owner,...risk})
    t.stage=t.dispatch && t.dispatch.candidate!=='无人可派'?'待确认派工':'待人工核实'
  }
  t.notice=await invoke(t,agents,'notice',{...f,trade:t.dispatch?.trade||'待核实',stage:t.stage})
  audit(t,'router',t.stage,f.money?'费用或赔偿必须复核':'等待人工操作')
  return t
}

export async function advance(t,action,agents,review={}){
  if(t.stage==='待确认派工' && action==='确认派工'){
    t.stage='已派工'
  }else if(t.stage==='已派工' && action==='核验回访'){
    const result=await invoke(t,agents,'followup',review)
    t.stage=review.feedback==='未解决'?'待确认返修':
      review.proof===true && review.feedback==='已解决' && result?.suggestion==='结单'?'待确认结单':'待人工核实'
  }else if(t.stage==='待确认结单' && action==='确认结单'){
    t.stage='已结单'
  }else if(t.stage==='待确认返修' && action==='确认返修'){
    t.stage='待确认派工'
  }else throw Error('当前工单不允许该操作')
  audit(t,'管家演示',action,t.stage)
  t.notice=await invoke(t,agents,'notice',{...t.fields,trade:t.dispatch.trade,stage:t.stage})
}
