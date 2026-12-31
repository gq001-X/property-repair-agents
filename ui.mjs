import {
  intake, advance, supplement, auditReport, reviewDraft, intakeAlert, describeTrappedLifts,
  describeIncidents, reviewKind, resolveManual, evidenceOptions, backupTrades, splitTicket, closeParent,
} from './core.mjs'
import { demo } from './demo.mjs'
import { followupInstruction } from './agents/followup.mjs'
import { lastDispatch, latestCompletion, sampleRecords } from './completion.mjs'
import { inspectDispatch } from './agents/dispatch.mjs'
import { MANAGER_REVIEW_SUFFIX } from './skills/notice-template-validator/index.mjs'
import {
  BOARD_KEY, boardStats, readBoard, saveBoard, listTickets, agentSteps, agentNames,
} from './board.mjs'

const el = id => document.getElementById(id)
const labels = { ...agentNames, router: '编排调度' }
const tickets = new Map()
let ticket
let selectedStep
let storageBlocked = false
const originalHint = el('storage').textContent

const icons = {
  inbox: 'M4 3h16v18H4z M7 8h10M7 12h7M7 16h5',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2',
  alert: 'M12 3l10 17H2z M12 9v4m0 3v.5',
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M7 12l3 3 7-7',
}
for (const node of document.querySelectorAll('[data-icon]')) {
  const ns = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(ns, 'svg')
  const path = document.createElementNS(ns, 'path')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', icons[node.dataset.icon])
  icon.append(path)
  node.append(icon)
}

function piece(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

function button(parent, title, onClick, primary = false) {
  const item = document.createElement('button')
  item.type = 'button'
  item.textContent = title
  item.onclick = onClick
  if (primary) item.className = 'primary'
  parent.append(item)
  return item
}


const samples = [
  '三楼走廊灯坏了', '三号楼整栋断电了', '电梯卡住了，两个人关在里面', '家里漏水，要求赔偿',
  '3号楼电梯卡住了，里面还有我和孩子', '厨房水管漏个不停，影响两户',
  '三号楼电梯里有两人被困，二号楼整栋停电', '五号楼公共洗手间灯坏了，影响多人',
  '电梯卡住了，里面没有人', '电梯有人被困', '厨房水龙头漏水，影响一户',
  '厨房公共给水立管漏水，影响多户', '三楼走廊灯坏了，没有停电', '报修',
]
for (const sample of samples) {
  button(el('samples'), sample, () => {
    el('desc').value = sample
    el('desc').focus()
  })
}

el('more').onclick = () => {
  const expanded = el('samples').classList.toggle('expanded')
  el('more').textContent = expanded ? '收起示例' : '全部示例'
  el('more').setAttribute('aria-expanded', String(expanded))
}

for (const [index, title, subtitle] of [
  [4, '急修优先', '先提醒，再补录被困人数'],
  [6, '多处险情', '分开派工，逐项核验结果'],
  [3, '人工复核', '核实归属，协调增援，审核草稿'],
]) {
  const b = button(el('scenarios'), '', () => {
    el('desc').value = samples[index]
    el('form').requestSubmit()
  })
  const desc = piece('span', '')
  desc.append(piece('strong', title), piece('small', subtitle))
  b.append(piece('b', '0' + (el('scenarios').children.length)), desc, piece('span', '→'))
}

function save() {
  if (storageBlocked) return
  try {
    saveBoard(localStorage, [...tickets.values()], ticket.id)
    el('storage').textContent = originalHint
  } catch {
    el('storage').textContent = '浏览器存储不可用或已满。最新操作仅保留在此页，请及时导出。'
  }
}

function showAlert(reason) {
  el('result').hidden = false
  el('welcome').hidden = true
  el('alert').textContent = '已提醒模拟值班端 · ' + reason
}

async function run(operation) {
  const workspace = document.querySelector('.workspace')
  if (workspace.inert) return
  workspace.inert = true
  el('error').textContent = ''
  try {
    const previousId = ticket?.id
    const previouslyAlerted = ticket?.alerted
    await operation()
    if (ticket.id !== previousId) {
      el('detail').value = ''
      el('trace').open = false
      selectedStep = null
    }
    tickets.set(ticket.id, ticket)
    save()
    render()
    if (matchMedia('(max-width: 850px)').matches) {
      const target = ticket.stage === '待补充' ? 'supplement' : 'flow'
      const firstAlert = ticket.alerted && (ticket.id !== previousId || !previouslyAlerted)
      el(firstAlert ? 'alert' : target).scrollIntoView({ block: 'start' })
    }
  } catch (error) {
    el('error').textContent = error.message
  } finally {
    workspace.inert = false
  }
}

el('form').onsubmit = event => {
  event.preventDefault()
  run(async () => {
    ticket = await intake(el('desc').value, demo, showAlert)
    el('filter').value = '全部'
    el('search').value = ''
  })
}

el('supplement').onsubmit = event => {
  event.preventDefault()
  run(async () => {
    ticket = await supplement(ticket, el('detail').value, demo, showAlert)
    el('detail').value = ''
  })
}

function selectTicket(id) {
  run(() => { ticket = tickets.get(id) })
}

function checkField(name, title, options) {
  const label = piece('label', title)
  const select = document.createElement('select')
  select.name = name
  select.required = true
  select.append(new Option('请选择', ''))
  for (const option of options) select.append(new Option(option, option))
  label.append(select)
  el('checks').append(label)
}

function renderManual() {
  const kind = reviewKind(ticket)
  el('manual').hidden = !kind
  el('checks').replaceChildren()
  if (!kind) return
  el('manualTitle').textContent = '管家复核 · ' + kind
  if (kind === '核实研判') {
    if (!ticket.owner || ticket.owner.scope === '待核实') checkField('scope', '现场归属', ['公共', '户内'])
    if (!ticket.risk) checkField('level', '复核分级', ticket.fields.urgent ? ['急修'] : ['急修', '普通'])
  } else if (kind === '协调增援') {
    checkField('trade', '模拟增援班组', backupTrades(ticket))
  } else if (kind === '补交回访') {
    checkField('proof', '完工凭据', ['已补齐', '仍缺失'])
    checkField('feedback', '本次回访', ['已解决', '未解决', '未回复'])
  }
  checkField('evidence', '核实依据', evidenceOptions[kind])
  el('resolve').textContent = {
    分单核实: '确认分单', 补交回访: '重新核验', 核实研判: '核实并重新匹配', 协调增援: '提名增援班组',
  }[kind]
}

el('manual').onsubmit = event => {
  event.preventDefault()
  const values = Object.fromEntries(new FormData(event.currentTarget))
  run(async () => {
    if (reviewKind(ticket) === '分单核实') {
      const children = await splitTicket(ticket, values.evidence, demo)
      for (const child of children) tickets.set(child.id, child)
    } else {
      if ('proof' in values) {
        values.records = sampleRecords(ticket, values.proof === '已补齐', values.feedback)
        delete values.proof
        delete values.feedback
      }
      await resolveManual(ticket, values, demo)
    }
  })
}

function renderLinks() {
  const links = el('links')
  links.replaceChildren()
  if (ticket.parentId) button(links, '返回原单', () => selectTicket(ticket.parentId))
  if (!ticket.childIds) return
  const children = ticket.childIds.map(id => tickets.get(id))
  for (const [i, child] of children.entries()) {
    button(links, '子单 ' + (i + 1) + ' · ' + child.fields.location + ' ' + child.fields.fault + ' · ' + child.stage,
      () => selectTicket(child.id))
  }
  if (ticket.stage === '分单处理中' && children.every(c => c.stage === '已结单')) {
    button(links, '确认原单结单', () => run(() => closeParent(ticket, children, demo)), true)
  }
}

function decisionRow(title, detail, urgent = false) {
  const row = document.createElement('p')
  const heading = document.createElement('strong')
  heading.textContent = title
  row.append(heading, detail)
  if (urgent) row.className = 'urgent'
  el('decision').append(row)
}

function renderDecision() {
  const { fields, owner, risk, dispatch } = ticket
  el('decision').replaceChildren()
  decisionRow(risk?.level || '分级异常', risk?.basis || '请值班人员人工复核', ticket.alerted)
  decisionRow(owner?.scope || '责任待核实', owner?.basis || '请管家现场核实')
  if (dispatch) {
    const detail = inspectDispatch({ fault: fields.fault, scope: owner.scope, level: risk.level })
    const name = dispatch.trade + ' · ' + dispatch.candidate
    const advice = dispatch.backup ? '管家已核实模拟增援班组' : ticket.stage === '待确认派工' || dispatch.candidate === '无人可派' ?
      detail.reason : '管家已确认派工'
    decisionRow(name, advice)
  }
  el('reason').textContent = ticket.stage === '待确认派工' ? '' : ticket.reason
}

function renderCompletion() {
  const region = el('completion')
  region.replaceChildren()
  const event = latestCompletion(ticket)
  const pending = ticket.stage === '已派工'
  region.hidden = !pending && !event
  if (region.hidden) return
  const check = event?.verification
  const records = event?.input.records
  const number = lastDispatch(ticket)
  const title = piece('div', '')
  title.className = 'line'
  title.append(piece('strong', '完工核验 · ' + (number || '待核实')),
    piece('b', pending ? '待回访' : check?.canClose ? '记录相符' : check?.needsRework ? '建议返修' : '待复核'))
  region.dataset.state = pending ? 'waiting' : check?.canClose ? 'matched' : 'attention'
  region.append(title)
  if (pending) {
    region.append(piece('p', '选择模拟回访结果，核对本单的维修记录、凭据和住户反馈。'))
    return
  }
  if (ticket.needsFollowup) region.append(piece('p', followupInstruction(check?.code)))
  if (!records) return
  const rows = piece('dl', '')
  for (const [label, row, note] of [
    ['维修记录', records.repair, records.repair?.status],
    ['完工凭据', records.proof, records.proof?.verified ? '已核实' : '未核实'],
    ['回访结果', records.callback, records.callback?.feedback],
  ]) {
    const value = piece('dd', '')
    const key = !row ? '未提供' : row.ticketId !== ticket.id ? '工单号不符'
      : row.repairId !== number ? '维修轮次不符' : '本单 · ' + number
    value.textContent = row ? [key, row.proofId || '无凭据号', note || '待核实'].join('  /  ') : key
    if (!row || row.ticketId !== ticket.id || row.repairId !== number ||
        !row.proofId || row.proofId !== records.proof?.proofId) value.className = 'unmatched'
    rows.append(piece('dt', label), value)
  }
  region.append(rows)
  if (!ticket.needsFollowup && check) region.append(piece('p', check.reason))
}

function renderActions() {
  const actions = el('actions')
  actions.replaceChildren()
  const next = { '待确认派工': '确认派工', '待确认返修': '确认返修', '待确认结单': '确认结单' }[ticket.stage]
  if (next) button(actions, next, () => run(() => advance(ticket, next, demo)), true)
  if (ticket.stage === '已派工') {
    const choices = [
      ['有凭据，住户确认已解决', true, '已解决'], ['住户反馈未解决', true, '未解决'],
      ['缺少完工凭据', false, '已解决'], ['住户未回复', true, '未回复'],
    ]
    for (const [title, proof, feedback] of choices) {
      button(actions, title, () => run(() => advance(ticket, '核验回访', demo, {
        records: sampleRecords(ticket, proof, feedback),
      })))
    }
    button(actions, '模拟凭据串单', () => run(() => {
      const records = sampleRecords(ticket, true, '已解决')
      records.proof.ticketId = 'DEMO-OTHER'
      return advance(ticket, '核验回访', demo, { records })
    }))
  }
}

function renderReview() {
  const actions = el('reviewActions')
  const revision = ticket.noticeRevision || 0
  actions.replaceChildren()
  el('edit').hidden = true
  el('reviewMessage').textContent = ''
  el('draft').textContent = ticket.notice?.draft || '告知模块异常，请管家人工起草。'
  el('version').textContent = ticket.notice ? 'V' + revision + ' · ' + ticket.reviewState : '需人工起草'
  if (ticket.reviewState === '待审核') {
    for (const action of ['审核通过', '退回修改']) {
      button(actions, action, () => run(() => reviewDraft(ticket, action, revision)))
    }
  }
  button(actions, ticket.notice ? '编辑草稿' : '人工起草', () => {
    el('edit').hidden = false
    el('revision').value = ticket.notice?.draft || (ticket.fields.money ? MANAGER_REVIEW_SUFFIX : '')
    el('revision').focus()
    actions.replaceChildren()
  })
  el('edit').onsubmit = event => {
    event.preventDefault()
    try {
      reviewDraft(ticket, ticket.notice ? '保存修改' : '人工起草', revision, el('revision').value)
      save()
      render()
    } catch (error) {
      el('reviewMessage').textContent = error.message
    }
  }
}
el('cancel').onclick = renderReview

function logItem(record) {
  const li = document.createElement('li')
  const title = document.createElement('strong')
  const revision = record.version ? ' · V' + record.version.revision : ''
  title.textContent = '#' + record.seq + '  ' + [labels[record.agent] || record.agent, record.result + revision, record.stage].join(' · ')
  const summary = document.createElement('small')
  summary.textContent = [new Date(record.time).toLocaleTimeString('zh-CN'), record.rule].filter(Boolean).join(' · ')
  const output = record.output
  const detail = record.verification ? output.suggestion + ' · ' + record.verification.reason
    : output?.basis || output?.draft || output?.suggestion || record.basis
  li.append(title, summary, output?.trade ? output.trade + ' · ' + output.candidate : detail)
  return li
}

function renderFlow() {
  const steps = agentSteps(ticket)
  el('steps').replaceChildren()
  el('flowHint').textContent = ticket ? '点击节点查看依据 · 序号对应执行记录' : '责任与急修并行研判'
  for (const step of steps) {
    const b = button(el('steps'), '', () => {
      selectedStep = selectedStep === step.key ? null : step.key
      renderFlow()
    })
    b.dataset.agent = step.key
    b.className = step.tone
    b.disabled = !ticket
    b.setAttribute('aria-expanded', String(step.key === selectedStep))
    b.setAttribute('aria-controls', 'evidence')
    b.append(piece('small', step.seq ? '#' + step.seq : '—'), piece('strong', step.label), piece('span', step.state))
  }
  const selected = steps.find(s => s.key === selectedStep)
  el('evidence').hidden = !selected
  if (!selected) return
  el('agentTitle').textContent = selected.label + ' · ' + selected.state
  el('events').replaceChildren(...selected.events.map(logItem))
  if (!selected.events.length) {
    el('events').textContent = selected.key === 'dispatch' ? ticket.reason : '等待派工和回访资料，分单后请查看各子单。'
  }
}

function summaryText(t) {
  const { fields } = t
  if (fields.incidents) return fields.incidents.map(x => x.location + x.fault).join(' / ')
  return (fields.location || '位置待补充') + ' · ' + (fields.fault || '现象待补充')
}

function renderHistory() {
  const all = [...tickets.values()]
  for (const [name, n] of Object.entries(boardStats(all))) el(name).textContent = n
  const list = listTickets(all, el('filter').value, el('search').value)
  const history = el('history')
  el('clear').disabled = !all.length && !storageBlocked
  history.replaceChildren()
  if (!list.length) history.append(piece('p', all.length ? '没有匹配的工单' : '受理后可在这里继续处理'))
  for (const t of list) {
    const b = button(history, '', () => selectTicket(t.id))
    b.setAttribute('aria-current', String(ticket?.id === t.id))
    const time = new Date(t.log.at(-1).time).toLocaleString('zh-CN', {
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    })
    const name = piece('strong', (t.parentId ? '子单 · ' : '') + summaryText(t))
    const meta = piece('small', time + ' · ' + t.id.slice(0, 8))
    const status = piece('span', t.stage)
    if (t.alerted && t.stage !== '已结单') {
      status.className = 'hot'
      status.textContent = '急修 · ' + t.stage
    }
    meta.append(status)
    b.append(name, meta)
  }
}

el('search').oninput = el('filter').onchange = renderHistory
el('clear').onclick = () => {
  if (!confirm('清空本浏览器保存的全部模拟工单和草稿？操作无法撤销。')) return
  try {
    localStorage.removeItem(BOARD_KEY)
    storageBlocked = false
    el('storage').textContent = originalHint
  } catch {
    el('storage').textContent = '当前浏览器无法访问本机存储，仅清空了此页工单。'
  }
  tickets.clear()
  ticket = null
  selectedStep = null
  el('filter').value = '全部'
  for (const id of ['search', 'desc', 'detail', 'revision']) el(id).value = ''
  for (const id of ['id', 'stage', 'alert', 'error', 'facts', 'draft', 'logs', 'links', 'decision', 'events']) {
    el(id).replaceChildren()
  }
  render()
}

function render() {
  renderHistory()
  renderFlow()
  el('result').hidden = !ticket
  el('welcome').hidden = Boolean(ticket)
  if (!ticket) return
  const fields = ticket.fields
  el('stage').textContent = ticket.stage
  el('id').textContent = '工单 ' + ticket.id
  el('facts').textContent = fields.incidents ?
    fields.incidents.length === fields.trappedLifts?.length ? '电梯困人　' + describeTrappedLifts(fields) : describeIncidents(fields) :
    '位置　' + (fields.location || '待补充') + '　 /　现象　' + (fields.fault || '待补充') +
    '　 /　影响　' + (fields.impact || '待补充')
  el('supplement').hidden = ticket.stage !== '待补充'
  el('question').textContent = fields.questions.join(' ')
  el('alert').textContent = ''
  if (ticket.alerted) {
    const reason = ticket.log.find(e => e.result === '模拟值班提醒')?.basis
    if (ticket.parentId) el('alert').textContent = '沿用原单模拟值班提醒 · ' + intakeAlert(fields)
    else showAlert(fields.incidents ? intakeAlert(fields) : reason)
  }
  renderDecision()
  renderCompletion()
  renderActions()
  renderLinks()
  renderManual()
  renderReview()
  el('logs').replaceChildren(...ticket.log.map(logItem))
}

el('download').onclick = () => {
  const report = JSON.stringify(auditReport(ticket), null, 2)
  const url = URL.createObjectURL(new Blob([report], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = '工单记录-' + ticket.id + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}


try {
  const board = readBoard(localStorage)
  for (const t of board.tickets) tickets.set(t.id, t)
  ticket = tickets.get(board.activeId)
} catch {
  storageBlocked = true
  el('storage').textContent = '本机记录不可读，本次仅临时展示。清空本机记录可重新启用保存。'
}
render()
