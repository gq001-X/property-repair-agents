import { followup, reviewFollowupBatch } from '../../agents/followup.mjs'
import { lastDispatch, sampleRecords } from '../../completion.mjs'
import { advance, intake } from '../../core.mjs'
import { demo } from '../../demo.mjs'

const agents = { ...demo, followup }

async function dispatch() {
  const ticket = await intake('三楼走廊灯坏了', agents)
  await advance(ticket, '确认派工', agents)
  return ticket
}

function asBatch(...rows) {
  return {
    repairs: rows.map(row => row.repair),
    proofs: rows.map(row => row.proof).filter(Boolean),
    callbacks: rows.map(row => row.callback),
  }
}

function preview(ticket, batch) {
  return reviewFollowupBatch({ ticketId: ticket.id, repairId: lastDispatch(ticket) }, batch)
}

async function submit(ticket, result) {
  await advance(ticket, '核验回访', agents, { records: result.records })
}

function show(scenario, ticket, { code, suggestion, instruction }) {
  console.log(JSON.stringify({
    scenario, ticketId: ticket.id, repairId: lastDispatch(ticket),
    code, suggestion, instruction, stage: ticket.stage,
  }))
}

const ticket = await dispatch()
const other = await dispatch()
const first = sampleRecords(ticket, true, '未解决')
const unrelated = sampleRecords(other, true, '已解决')

const rework = preview(ticket, asBatch(unrelated, first))
await submit(ticket, rework)
show('混合批次中本单仍有故障', ticket, rework)
await advance(ticket, '确认返修', agents)
await advance(ticket, '确认派工', agents)

const stale = preview(ticket, asBatch(first, unrelated))
show('返修重派后只有旧轮和别单资料', ticket, stale)

const current = sampleRecords(ticket, true, '已解决')
const duplicateCallback = { ...current.callback, feedback: '未解决' }
const duplicate = preview(ticket, asBatch(current, { ...first, callback: duplicateCallback }))
show('本轮回访记录重复', ticket, duplicate)

const missing = preview(ticket, asBatch(first, { ...current, proof: null }))
show('本轮凭据缺失', ticket, missing)
const noReply = preview(ticket, asBatch(first, sampleRecords(ticket, true, '未回复')))
show('本轮住户未回复', ticket, noReply)

const ready = preview(ticket, asBatch(unrelated, first, current))
await submit(ticket, ready)
show('本轮资料相符，等待管家确认', ticket, ready)
await advance(ticket, '确认结单', agents)
show('模拟管家确认结单', ticket, ready)
