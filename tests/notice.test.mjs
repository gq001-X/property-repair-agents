import { sampleRecords } from '../completion.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { notice, reviewNotice } from '../agents/notice.mjs'
import { intake, advance } from '../core.mjs'
import { demo } from '../demo.mjs'
import {
  NOTICE_TEMPLATES,
  detectPrivacyLeakage,
  detectUnconfirmedVisitTime,
  detectCompensationPromise,
  findDraftIssues,
  selectTemplate,
  fillTemplate,
  buildNoticeDraft,
} from '../skills/notice-template-validator/index.mjs'

/* 用演示页的完整模块组合验证住户沟通接口。 */
const agents = { ...demo, notice }

/* ===== 工具函数层：可独立调用 ===== */

test('校验工具函数：隐私泄露检测', () => {
  assert.deepEqual(detectPrivacyLeakage('请联系管家处理'), [])
  assert.ok(detectPrivacyLeakage('联系电话13800000000').length > 0)
  assert.deepEqual(detectPrivacyLeakage(''), [])
  assert.deepEqual(detectPrivacyLeakage(null), [])
})

test('校验工具函数：未经确认的到场时间检测', () => {
  assert.deepEqual(detectUnconfirmedVisitTime('已确认安排电工上门处理您的报修'), [])
  assert.ok(detectUnconfirmedVisitTime('我们明天上午就到').length > 0)
  assert.ok(detectUnconfirmedVisitTime('师傅将在两小时内到达').length > 0)
})

test('校验工具函数：赔偿承诺检测', () => {
  assert.deepEqual(detectCompensationPromise('费用与赔偿事项需由管家审核后答复'), [])
  assert.ok(detectCompensationPromise('我们保证赔偿您的全部损失').length > 0)
  assert.ok(detectCompensationPromise('由我们承担全部赔付责任').length > 0)
})

test('校验工具函数：汇总问题清单', () => {
  assert.deepEqual(findDraftIssues('您的报修已受理，请留意后续通知。'), [])
  const issues = findDraftIssues('明天上午上门，联系电话13800000000，我们保证赔偿')
  assert.equal(issues.length, 3)
})

test('模板层：按阶段选择并填充工种', () => {
  assert.equal(selectTemplate('已派工'), NOTICE_TEMPLATES['已派工'])
  assert.equal(selectTemplate('不存在的阶段'), NOTICE_TEMPLATES['待人工核实'])
  assert.match(fillTemplate(NOTICE_TEMPLATES['待确认派工'], { trade: '电工' }), /安排电工上门/)
  assert.match(fillTemplate(NOTICE_TEMPLATES['待确认派工'], { trade: '' }), /相关维修人员/)
  assert.match(fillTemplate(NOTICE_TEMPLATES['待确认派工'], { trade: '待核实' }), /相关维修人员/)
})

test('业务判断：费用诉求时草稿提示管家复核', () => {
  const result = buildNoticeDraft({ fault: '漏水', trade: '水暖工', money: true, stage: '待人工核实' })
  assert.match(result.draft, /管家审核/)
  assert.equal(result.needsManagerReview, true)
  assert.deepEqual(result.issues, [])

  const review = reviewNotice({ fault: '漏水', trade: '水暖工', money: false, stage: '已派工' })
  assert.equal(review.valid, true)
})

test('业务判断：草稿出现问题会被标注待修改', () => {
  const result = buildNoticeDraft({ fault: '灯坏', trade: '电工', money: false, stage: '已派工' })
  assert.equal(result.needsManagerReview, false)
  assert.ok(!result.draft.includes('【待修改'))

  const bad = buildNoticeDraft({ fault: '', trade: '', money: false, stage: '' })
  assert.ok(bad.draft.trim().length > 0)
})

/* ===== 场景一：正常报修，接入现有调度器 ===== */

test('正常场景：派工确认前后草稿随阶段更新', async () => {
  const t = await intake('三楼走廊灯坏了', agents)
  assert.equal(t.stage, '待确认派工')
  assert.match(t.notice.draft, /安排电工上门/)
  assert.match(t.notice.draft, /等待管家确认派工/)
  assert.ok(!t.notice.draft.includes('【待修改'))

  await advance(t, '确认派工', agents)
  assert.equal(t.stage, '已派工')
  assert.match(t.notice.draft, /已确认安排电工/)
})

test('正常场景：完工后草稿切换到结单话术', async () => {
  const t = await intake('三楼走廊灯坏了', agents)
  await advance(t, '确认派工', agents)
  await advance(t, '核验回访', agents, { records: sampleRecords(t, true, '已解决') })
  assert.equal(t.stage, '待确认结单')
  assert.match(t.notice.draft, /结单建议已提交/)

  await advance(t, '确认结单', agents)
  assert.equal(t.stage, '已结单')
  assert.match(t.notice.draft, /已完成并结单/)
})

/* ===== 场景二：信息缺失 ===== */

test('信息缺失：仅有"报修"时草稿使用待补充话术', async () => {
  const t = await intake('报修', agents)
  assert.equal(t.stage, '待补充')
  assert.match(t.notice.draft, /还需要补充/)
  assert.ok(t.notice.draft.trim().length > 0)
  const noticeLog = t.log.find(entry => entry.agent === 'notice')
  assert.equal(noticeLog.result, '完成')
})

test('信息缺失：工种待核实时草稿不硬填工种', async () => {
  const t = await intake('走廊堵塞', agents)
  assert.equal(t.stage, '待人工核实')
  assert.match(t.notice.draft, /人工核实/)
  assert.ok(!t.notice.draft.includes('待核实上门'))
})

/* ===== 场景三：异常与人工复核 ===== */

test('异常场景：费用与赔偿诉求必须交管家审核', async () => {
  const t = await intake('家里漏水，要求赔偿', agents)
  assert.equal(t.fields.money, true)
  assert.equal(t.stage, '待人工核实')
  assert.match(t.notice.draft, /费用与赔偿事项需由管家审核/)

  const review = reviewNotice({ fault: t.fields.fault, trade: '待核实', money: true, stage: t.stage })
  assert.equal(review.needsManagerReview, true)
  assert.equal(review.valid, true)
})

test('异常场景：通知模块离线时调度器转人工留痕', async () => {
  const t = await intake('三楼走廊灯坏了', { ...demo, notice: () => { throw Error('offline') } })
  assert.equal(t.notice, null)
  const logEntry = t.log.filter(entry => entry.agent === 'notice').pop()
  assert.equal(logEntry.result, '转人工')
})

test('异常场景：草稿缺失字段时保持留痕', async () => {
  const t = await intake('三楼走廊灯坏了', { ...demo, notice: () => ({}) })
  const logEntry = t.log.filter(entry => entry.agent === 'notice').pop()
  assert.equal(logEntry.result, '转人工')
})
