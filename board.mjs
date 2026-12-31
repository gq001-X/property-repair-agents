import { confirmable } from './completion.mjs'

// 看板按原始报修计数。列表保留全部子单，避免拆分后丢失独立处理入口。
export const BOARD_KEY = 'case12.repair.board.v1'
export const agentNames = Object.freeze({
  intake: '报修受理', ownership: '责任研判', priority: '急修预警',
  dispatch: '维修派工', notice: '住户沟通', followup: '完工回访',
})

export function boardStats(tickets) {
  const roots = tickets.filter(t => !t.parentId)
  return {
    total: roots.length,
    active: roots.filter(t => t.stage !== '已结单').length,
    urgent: roots.filter(t => t.stage !== '已结单' && t.alerted).length,
    closed: roots.filter(t => t.stage === '已结单').length,
  }
}

export function listTickets(tickets, filter = '全部', query = '') {
  const key = query.trim().toLowerCase()
  return tickets.filter(t => {
    if (filter === '处理中' && t.stage === '已结单') return false
    if (filter === '急修中' && (!t.alerted || t.stage === '已结单')) return false
    if (!['全部', '处理中', '急修中'].includes(filter) && t.stage !== filter) return false
    const fields = t.fields.incidents || [t.fields]
    return [t.id, t.parentId, t.stage, ...fields.flatMap(x => [x.location, x.fault])]
      .join(' ').toLowerCase().includes(key)
  }).sort((a, b) => b.log.at(-1).time.localeCompare(a.log.at(-1).time))
}

export function saveBoard(storage, tickets, activeId) {
  storage.setItem(BOARD_KEY, JSON.stringify({ activeId, tickets }))
}

export function readBoard(storage) {
  const raw = storage.getItem(BOARD_KEY)
  if (!raw) return { tickets: [], activeId: null }
  const { tickets, activeId } = JSON.parse(raw)
  if (!Array.isArray(tickets) || !tickets.length || !tickets.every(t =>
    typeof t?.id === 'string' && typeof t.stage === 'string' && Array.isArray(t.fields?.questions) &&
    Array.isArray(t.log) && t.log.length && t.log.every((r, i) =>
      r?.ticketId === t.id && r.seq === i + 1 && typeof r.time === 'string'))) {
    throw Error('本机记录格式异常')
  }
  const byId = new Map(tickets.map(t => [t.id, t]))
  if (!byId.has(activeId) || byId.size !== tickets.length || tickets.some(t =>
    (t.parentId && !byId.get(t.parentId)?.childIds?.includes(t.id)) ||
    (t.childIds && !t.childIds.every(id => byId.get(id)?.parentId === t.id)))) {
    throw Error('关联工单缺失')
  }
  // 旧版待确认记录没有单号核验依据，恢复后必须通过补交入口重新核验。
  for (const t of tickets) {
    if (['待确认结单', '待确认返修'].includes(t.stage) && !confirmable(t, t.stage.slice(1))) {
      t.stage = '待人工核实'
      t.needsFollowup = true
      t.reason = '请按本轮维修记录重新核验完工资料'
    }
  }
  return { tickets, activeId }
}

// 节点展示最近一次结果，序号和详情直接取自日志，保持并行任务真实的完成顺序。
export function agentSteps(ticket) {
  const log = ticket?.log || []
  return Object.entries(agentNames).map(([key, label]) => {
    const events = log.filter(e => e.agent === key || (e.agent === '管家演示' && (
      (key === 'ownership' && e.result === '核实研判') ||
      (key === 'priority' && e.result === '核实研判' && !e.input.level) ||
      (key === 'dispatch' && e.result === '协调增援') ||
      (key === 'notice' && e.rule === '告知审核') ||
      (key === 'followup' && ['确认返修', '确认结单', '确认原单结单'].includes(e.result))
    )))
    const last = events.at(-1)
    let state = '待执行'
    let tone = 'idle'
    if (last) {
      const out = last.output || {}
      tone = 'done'
      state = {
        intake: ticket.fields.questions.length ? '待补充' : '已提取',
        ownership: ticket.owner?.scope || '待核实',
        priority: ticket.risk?.level || '待复核',
        dispatch: out.candidate === '无人可派' ? '待增援' : out.backup ? '已增援' : '已推荐',
        notice: ticket.reviewState,
        followup: out.suggestion || last.result,
      }[key]
      if (last.result === '转人工') state = '异常转人工'
      if (['待核实', '待补充', '待增援', '异常转人工', '补资料', '退回修改', '返修'].includes(state)) tone = 'warn'
      if (key === 'priority' && ticket.alerted) tone = 'alert'
    } else if (key === 'dispatch' && ticket) {
      state = ticket.childIds ? '见子单' : '已暂缓'
    } else if (key === 'followup' && ticket?.childIds) {
      state = '见子单'
    }
    return { key, label, state, tone, events, seq: last?.seq }
  })
}
