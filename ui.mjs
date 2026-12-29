import { intake, advance, supplement, auditReport, reviewDraft, describeTrappedLifts, intakeAlert } from './core.mjs'
import { demo } from './demo.mjs'
import { inspectDispatch } from './agents/dispatch.mjs'

const el = id => document.getElementById(id)
const labels = {
  intake: '报修受理', ownership: '责任研判', priority: '急修预警', dispatch: '维修派工',
  notice: '住户沟通', followup: '完工回访', router: '编排调度',
}
let ticket

function button(parent, title, onClick, primary = false) {
  const item = document.createElement('button')
  item.type = 'button'
  item.textContent = title
  item.onclick = onClick
  if (primary) item.className = 'primary'
  parent.append(item)
}

const samples = [
  '三楼走廊灯坏了', '三号楼整栋断电了', '电梯卡住了，两个人关在里面',
  '电梯有人被困', '厨房水龙头漏水，影响一户', '家里漏水，要求赔偿',
  '厨房公共给水立管漏水，影响多户', '三楼走廊灯坏了，没有停电', '报修',
]
for (const sample of samples) {
  button(el('samples'), sample, () => {
    el('desc').value = sample
    el('desc').focus()
  })
}

function showAlert(reason) {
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
    render()
    if (matchMedia('(max-width: 850px)').matches) {
      const target = ticket.stage === '待补充' ? 'supplement' : 'result'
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
    el('detail').value = ''
    el('trace').open = false
  })
}

el('supplement').onsubmit = event => {
  event.preventDefault()
  run(async () => {
    const alreadyAlerted = ticket.alerted
    ticket = await supplement(ticket, el('detail').value, demo, showAlert)
    // 当补录揭示另一处险情时，更新页面的逐梯明细，原单仍只记录一次值班提醒。
    if (alreadyAlerted && ticket.fields.trappedLifts) showAlert(intakeAlert(ticket.fields))
    el('detail').value = ''
  })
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
    const advice = ticket.stage === '待确认派工' || dispatch.candidate === '无人可派' ?
      detail.reason : '管家已确认派工'
    decisionRow(name, advice)
  }
  el('reason').textContent = ticket.stage === '待确认派工' ? '' : ticket.reason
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
      button(actions, title, () => run(() => advance(ticket, '核验回访', demo, { proof, feedback })))
    }
  }
}

function renderReview() {
  const actions = el('reviewActions')
  const revision = ticket.noticeRevision
  actions.replaceChildren()
  el('edit').hidden = true
  el('reviewMessage').textContent = ''
  el('draft').textContent = ticket.notice?.draft || '告知模块异常，请管家人工起草。'
  el('version').textContent = ticket.notice ? 'V' + revision + ' · ' + ticket.reviewState : '需人工起草'
  if (!ticket.notice) return
  if (ticket.reviewState === '待审核') {
    for (const action of ['审核通过', '退回修改']) {
      button(actions, action, () => run(() => reviewDraft(ticket, action, revision)))
    }
  }
  button(actions, '编辑草稿', () => {
    el('edit').hidden = false
    el('revision').value = ticket.notice.draft
    el('revision').focus()
    actions.replaceChildren()
  })
  el('edit').onsubmit = event => {
    event.preventDefault()
    try {
      reviewDraft(ticket, '保存修改', revision, el('revision').value)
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
  title.textContent = [labels[record.agent] || record.agent, record.result + revision, record.stage].join(' · ')
  const summary = document.createElement('small')
  summary.textContent = [new Date(record.time).toLocaleTimeString('zh-CN'), record.rule].filter(Boolean).join(' · ')
  const output = record.output
  const detail = output?.basis || output?.draft || output?.suggestion || record.basis
  li.append(title, summary, output?.trade ? output.trade + ' · ' + output.candidate : detail)
  return li
}

function render() {
  const fields = ticket.fields
  el('stage').textContent = ticket.stage
  el('id').textContent = '工单 ' + ticket.id
  el('facts').textContent = fields.trappedLifts ? '电梯困人　' + describeTrappedLifts(fields) :
    '位置：' + (fields.location || '待补充') + '　现象：' + (fields.fault || '待补充') +
    '　影响：' + (fields.impact || '待补充')
  el('supplement').hidden = ticket.stage !== '待补充'
  el('question').textContent = fields.questions.join(' ')
  if (!ticket.alerted) el('alert').textContent = ''
  renderDecision()
  renderActions()
  renderReview()
  el('logs').replaceChildren(...ticket.log.map(logItem))
  el('result').hidden = false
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
