import { extract, supplementFields } from './skills/repair-intake/index.mjs'
import {
  findDraftIssues, MANAGER_REVIEW_SUFFIX, NOTICE_TEMPLATE_VERSION,
} from './skills/notice-template-validator/index.mjs'

export { extract }

export const contracts = {
  ownership: ['归属研判', ['location', 'fault'], ['scope', 'basis']],
  priority: ['风险分级', ['fault', 'impact', 'urgent'], ['level', 'basis']],
  dispatch: ['建议派工', ['fault', 'scope', 'level'], ['trade', 'candidate']],
  notice: ['起草告知', ['fault', 'trade', 'money', 'stage'], ['draft']],
  followup: ['核验回访', ['proof', 'feedback'], ['suggestion']],
}

export function validate(job) {
  const spec = contracts[job.agent]
  if (!Object.hasOwn(contracts, job.agent) || job.goal !== spec[0] ||
      job.permission !== '只读建议' || job.done !== '字段齐全' || job.failure !== '转人工' ||
      JSON.stringify(job.expected) !== JSON.stringify(spec[2]) || !job.context ||
      Object.keys(job.context).length !== spec[1].length ||
      !spec[1].every(key => Object.hasOwn(job.context, key) && job.context[key] != null)) {
    throw Error('委托契约不完整或权限不匹配')
  }
}

export function audit(ticket, agent, result, basis, details = {}) {
  ticket.log.push({
    ticketId: ticket.id, seq: ticket.log.length + 1, time: new Date().toISOString(),
    agent, result, basis, stage: ticket.stage, ...structuredClone(details),
  })
}

function recordDraft(ticket, draft, input, source) {
  const revision = (ticket.noticeRevision || 0) + 1
  const version = { revision, template: NOTICE_TEMPLATE_VERSION, source }
  ticket.noticeRevision = revision
  ticket.reviewState = '待审核'
  audit(ticket, 'notice', '完成', JSON.stringify({ draft }), {
    input, output: { draft }, rule: ticket.stage, version,
  })
}

function outputRule(name, output) {
  if (name === 'dispatch') return output.candidate === '无人可派' ? '转管家手动派工' : '工种匹配与在岗筛选'
  if (name === 'followup') return output.suggestion
  return output.basis.match(/规则 ([A-Z0-9-]+)/)?.[1] || '模块研判'
}

function checkOutput(name, output, input) {
  if (name === 'priority') {
    if (!['普通', '急修'].includes(output.level)) return '无效的紧急等级'
    if (input.urgent && output.level !== '急修') return '分级与受理险情冲突'
  }
  if (name === 'ownership' && !['公共', '户内', '待核实'].includes(output.scope)) return '责任范围无效'
  if (name === 'notice') {
    const issues = findDraftIssues(output.draft)
    if (issues.length) return issues.join('、')
    if (input.money && !output.draft.includes(MANAGER_REVIEW_SUFFIX)) return '缺少费用复核提示'
  }
}

export async function invoke(ticket, agents, name, values, timeout = 3000) {
  const [goal, keys, expected] = contracts[name]
  const context = Object.freeze(Object.fromEntries(keys.map(key => [key, values[key]])))
  const job = { agent: name, goal, context, permission: '只读建议', expected: [...expected], done: '字段齐全', failure: '转人工' }
  let timer
  let failure = '委托字段缺失或权限不匹配'
  try {
    validate(job)
    failure = '模块调用失败'
    const out = await Promise.race([
      Promise.resolve().then(() => agents[name](context)),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          failure = '等待模块响应超时'
          reject(Error(failure))
        }, timeout)
      }),
    ])
    failure = '返回字段缺失'
    if (!expected.every(key => typeof out?.[key] === 'string' && out[key].trim())) throw Error(failure)
    const result = Object.fromEntries(expected.map(key => [key, out[key]]))
    const invalid = checkOutput(name, result, context)
    if (invalid) {
      failure = invalid
      throw Error(invalid)
    }
    if (name === 'notice') {
      recordDraft(ticket, result.draft, context, '阶段模板')
    } else {
      audit(ticket, name, '完成', JSON.stringify(result), {
        input: context, output: result, rule: outputRule(name, result),
      })
    }
    return result
  } catch {
    audit(ticket, name, '转人工', failure, { input: context, output: null, rule: '失败降级' })
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function refreshNotice(ticket, agents) {
  const { fault, money } = ticket.fields
  const trade = ticket.dispatch?.trade || '待核实'
  ticket.notice = await invoke(ticket, agents, 'notice', { fault, trade, money, stage: ticket.stage })
  if (!ticket.notice) ticket.reviewState = '需人工起草'
}

// 课堂审核只更改本地版本状态，所有分支均无发送通道。
export function reviewDraft(ticket, action, revision, text) {
  if (!ticket.notice || revision !== ticket.noticeRevision) throw Error('草稿已更新，请查看最新版本')
  if (action === '保存修改') {
    const draft = text?.trim()
    if (!draft || draft.length > 500) throw Error('请填写 1 至 500 字的草稿')
    if (draft === ticket.notice.draft) throw Error('请先修改草稿')
    const invalid = checkOutput('notice', { draft }, ticket.fields)
    if (invalid) throw Error(invalid)
    ticket.notice = { draft }
    recordDraft(ticket, draft, { previousRevision: revision }, '管家修改')
    return
  }
  if (ticket.reviewState !== '待审核' || !['审核通过', '退回修改'].includes(action)) {
    throw Error('当前版本无法重复审核')
  }
  ticket.reviewState = action
  audit(ticket, '管家演示', action, '仅记录审核意见', {
    input: { revision }, output: { reviewState: action }, rule: '告知审核',
  })
}

export function auditReport(ticket) {
  return {
    ticketId: ticket.id, stage: ticket.stage, simulated: true,
    noticeRevision: ticket.noticeRevision || 0, reviewState: ticket.reviewState,
    records: structuredClone(ticket.log),
  }
}

export function describeTrappedLifts(fields) {
  return fields.trappedLifts.map(({ location, impact }) => location + '（' + impact + '）').join('、')
}

export function intakeAlert(fields) {
  return fields.trappedLifts ? '多部电梯困人，请立即逐梯核实。' + describeTrappedLifts(fields) :
    '受理时发现险情，请立即核实'
}

// 仅在审计记录保留业务字段组成的摘要，不保存包含联系方式的原始报修文本。
function summarize(fields) {
  return [
    fields.trappedLifts ? describeTrappedLifts(fields) : fields.location || '位置待补充',
    fields.fault || '现象待补充', !fields.trappedLifts && (fields.impact || '范围待补充'),
    fields.money && '涉及费用或赔偿',
  ].filter(Boolean).join('，')
}

function routeReason(ticket) {
  if (ticket.fields.trappedLifts) return '多部电梯困人，请管家逐梯核实位置和人数，分别派工。'
  if (ticket.fields.questions.length) return '信息缺失，先追问再派工'
  if (!ticket.owner || !ticket.risk) return '研判异常，请管家核实'
  if (ticket.owner.scope === '待核实') return '责任不清，需现场确认'
  if (!ticket.dispatch || ticket.dispatch.candidate === '无人可派') return '由管家手动派工'
  return '已推荐工种和接单人，等待管家确认'
}

async function processTicket(ticket, agents, onAlert) {
  const fields = ticket.fields
  audit(ticket, 'intake', '提取', summarize(fields), {
    input: { description: summarize(fields) }, output: fields, rule: '报修字段提取',
  })
  function alertDuty(reason) {
    if (ticket.alerted) return
    ticket.alerted = true
    audit(ticket, 'priority', '模拟值班提醒', reason, {
      input: { fault: fields.fault, urgent: fields.urgent }, output: { alerted: true }, rule: '急修优先',
    })
    onAlert(reason)
  }
  if (fields.urgent) alertDuty(intakeAlert(fields))
  const [owner, risk] = await Promise.all([
    invoke(ticket, agents, 'ownership', fields),
    invoke(ticket, agents, 'priority', fields).then(result => {
      if (!result || result.level === '急修') alertDuty(result?.basis || '分级异常，请人工核实')
      return result
    }),
  ])
  ticket.owner = owner
  ticket.risk = risk
  if (fields.questions.length) {
    ticket.stage = '待补充'
  } else if (fields.trappedLifts || !owner || !risk || owner.scope === '待核实') {
    ticket.stage = '待人工核实'
  } else {
    const input = { fault: fields.fault, scope: owner.scope, level: risk.level }
    ticket.dispatch = await invoke(ticket, agents, 'dispatch', input)
    ticket.stage = ticket.dispatch && ticket.dispatch.candidate !== '无人可派' ? '待确认派工' : '待人工核实'
  }
  ticket.reason = routeReason(ticket)
  audit(ticket, 'router', ticket.stage, ticket.reason, {
    input: { scope: owner?.scope, level: risk?.level, candidate: ticket.dispatch?.candidate },
    output: { stage: ticket.stage }, rule: ticket.reason,
  })
  await refreshNotice(ticket, agents)
  return ticket
}

export async function intake(text, agents, onAlert = () => {}) {
  return processTicket({
    id: crypto.randomUUID(), fields: extract(text), stage: '已受理', log: [], alerted: false,
  }, agents, onAlert)
}

export async function supplement(ticket, detail, agents, onAlert = () => {}) {
  if (ticket.stage !== '待补充') throw Error('当前工单无需补充')
  if (typeof detail !== 'string' || !detail.trim() || detail.length > 600) {
    throw Error('请填写 1 至 600 字的补充信息')
  }
  const fields = supplementFields(ticket.fields, detail)
  return processTicket({ ...ticket, fields, log: [...ticket.log] }, agents, onAlert)
}

export async function advance(ticket, action, agents, review = {}) {
  const previousStage = ticket.stage
  if (previousStage === '待确认派工' && action === '确认派工') {
    ticket.stage = '已派工'
  } else if (previousStage === '已派工' && action === '核验回访') {
    const result = await invoke(ticket, agents, 'followup', review)
    if (review.feedback === '未解决' && result?.suggestion === '返修') {
      ticket.stage = '待确认返修'
    } else if (review.proof === true && review.feedback === '已解决' && result?.suggestion === '结单') {
      ticket.stage = '待确认结单'
    } else {
      ticket.stage = '待人工核实'
    }
  } else if (previousStage === '待确认结单' && action === '确认结单') {
    ticket.stage = '已结单'
  } else if (previousStage === '待确认返修' && action === '确认返修') {
    ticket.stage = '待确认派工'
  } else {
    throw Error('当前工单不允许该操作')
  }
  ticket.reason = ticket.stage === '待人工核实' ? '请管家核实回访反馈与完工凭据' : ''
  audit(ticket, '管家演示', action, ticket.stage, {
    input: { previousStage }, output: { stage: ticket.stage }, rule: action,
  })
  await refreshNotice(ticket, agents)
}
