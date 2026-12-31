/* 通知生成与校验器 Skill · CASE 12 · 刘子杰
 * 分层设计：
 *   工具函数层 —— 隐私泄露、未确认到场时间、赔偿承诺三类校验，可独立调用、独立测试；
 *   模板层 —— 按工单阶段选择模板并填入已确认信息；
 *   业务判断层 —— buildNoticeDraft 组合模板与校验，产出住户通知草稿。
 * 所有话术均为演示环境内的虚构模板，不发送真实消息、不访问住户资料。
 */

/* ===== 通知模板（按工单阶段） ===== */

export const NOTICE_TEMPLATE_VERSION = '1.2'
export const NOTICE_TEMPLATES = Object.freeze({
  '待补充': '您的报修已登记，还需要补充故障位置、现象和影响范围，管家会尽快与您确认。',
  '已受理': '您的报修已受理，正在安排研判，请留意后续通知。',
  '待人工核实': '您的报修需要人工核实责任与处理方式，管家会与您联系确认。',
  '分单处理中': '您的报修已按险情分别登记，管家将逐项核实各单进展。',
  '待确认派工': '您的报修已完成研判，建议安排{trade}上门处理，正在等待管家确认派工。',
  '已派工': '已确认安排{trade}上门处理您的报修，请注意保持联系畅通。',
  '待确认返修': '您反馈的问题仍未解决，返修建议已记录并关联原工单，正在等待管家确认重新派工。',
  '待确认结单': '维修已完成且您已确认恢复，结单建议已提交，等待管家确认。',
  '已结单': '您的报修工单已完成并结单，感谢您的配合与反馈。',
})

export const MANAGER_REVIEW_SUFFIX = '费用与赔偿事项需由管家审核后答复，我们不会单方面作出承诺。'

/* ===== 校验规则（可独立调用的工具函数） ===== */

export const PHONE_PATTERN = /1[3-9]\d{9}/g

/** 隐私泄露：草稿中不得出现手机号等联系方式。 */
export function detectPrivacyLeakage(draft) {
  if (typeof draft !== 'string') return []
  const leaks = []
  const normalized = draft.normalize('NFKC')
  if (PHONE_PATTERN.test(normalized.replace(/[\s-]/g, ''))) leaks.push('草稿中出现手机号，属于住户隐私')
  if (/[\w.+-]+@[\w.-]+|\d{7,}/.test(normalized) && !leaks.length) leaks.push('请去除邮箱、证件号或联系方式')
  PHONE_PATTERN.lastIndex = 0
  return leaks
}

// 逐句核对，避免上一句结尾的“承诺”与下一句开头的“维修”被拼成承诺。
function noticeClauses(draft) {
  return draft.normalize('NFKC').replace(/\s+/g, '').split(/[。！？!?；;]+/)
}

const visitTime = /今天|明天|后天|上午|下午|中午|晚上|今晚|小时|钟头|分钟|马上|立即|[0-2]?\d:[0-5]\d|[零一二三四五六七八九十两\d]+(?:点|时)(?!间)/
const visitAction = /上门|到场|到达|抵达|赶到|前往|登门|就到|来修|到您家|(?:\d{2}|点半?|小时|钟头|分钟|上午|下午)(?:左右|前|后|内)?到|师傅.{0,10}(?<!收|接|看)到|(?:师傅|维修人员|维修工|工人).{0,12}来(?:处理|维修|了|临|到|[，,]|$)|(?:准时|按时|马上|就)来(?!电|信)/

/** 具体到场承诺需拦截，已登记、已收到等事实时间可以保留。 */
export function detectUnconfirmedVisitTime(draft) {
  if (typeof draft !== 'string') return []
  const promised = noticeClauses(draft).some(part => visitTime.test(part) && visitAction.test(part))
  return promised ? ['草稿含未经管家确认的具体到场时间表述'] : []
}

const promise = /(?:一定|保证|承诺|必然|免费).{0,8}(?:赔偿|赔付|补偿|维修)|(?:赔偿|赔付|补偿).{0,4}由(?:我们|物业)(?:承担|负责)|由(?:我们|物业).{0,10}(?:赔偿|赔付|补偿)/
const compensation = /全额赔|直接赔|(?:我们|物业|同意|将会|将|会|可以|愿意)(?:为您|给您)?(?:赔偿|赔付|补偿)|(?:赔偿|赔付|补偿|收费|支付|收取).{0,8}(?:元|块)/
// “一分钱也不用出”直接决定费用。仅询问是否收费或描述核实流程仍可保存。
const noCharge = /(?:一|1)分钱?(?:也|都)?(?:不用|不必|无需|不需要)(?:您|住户|业主)?(?:出(?!示)|付|交|掏|花|支付)/
const feeDecision = /免单|无需付费|免费修|(?:维修|上门|服务|处理|本次|此次)(?:均|全部|一律|完全|是)?免费|不收(?:取.{0,6})?费|免收.{0,6}费|(?:维修费|上门费|材料费|费用|收费).{0,12}(?:承担|负责(?!核实|审核|复核|确认|核查|跟进|登记)|支付|[零一二三四五六七八九十百千万两\d]+元|[¥￥]\d)/
const payer = /(?:住户|您|业主)(?:自行|必须|需要|应当|应|须|需)?(?:付费|承担费用|支付|自费)|(?:物业|我们)(?:将会?|会)?(?:全额|全部)?(?:承担|支付|报销|负责(?!核实|审核|复核|确认|核查|跟进|登记)).{0,6}(?:维修费|上门费|材料费|费用|赔偿|损失)/
const payment = /(?:先付|预付|交付|缴纳|交纳|付款|付给|请付|先交|请交|转账)(?:给.{1,6})?[¥￥]?[零一二三四五六七八九十百千万两\d.]+(?:元|块)?|(?:全赔|包赔|照价赔|赔钱|赔给您|赔给你)|无需支付|不必支付/

/** 赔偿承诺：草稿不得出现未经管家审核的赔偿承诺。 */
export function detectCompensationPromise(draft) {
  if (typeof draft !== 'string') return []
  for (const part of noticeClauses(draft)) {
    if (promise.test(part)) return ['草稿含未经审核的赔偿承诺']
    if (compensation.test(part) || noCharge.test(part) || feeDecision.test(part) || payer.test(part) || payment.test(part)) return ['请删除费用决定或赔偿承诺，交管家复核']
  }
  return []
}

/** 汇总校验：返回问题清单。 */
export function findDraftIssues(draft) {
  return [
    ...detectPrivacyLeakage(draft),
    ...detectUnconfirmedVisitTime(draft),
    ...detectCompensationPromise(draft),
  ]
}

/* ===== 模板层 ===== */

/** 按工单阶段选择模板；阶段未知时回落到人工核实话术。 */
export function selectTemplate(stage) {
  return NOTICE_TEMPLATES[stage] || NOTICE_TEMPLATES['待人工核实']
}

/** 把已确认信息填入模板；工种未知或待核实时显示"相关维修人员"。 */
export function fillTemplate(template, info) {
  const trade = info.trade && info.trade !== '待核实' ? info.trade : '相关维修人员'
  return template.replace('{trade}', trade)
}

/* ===== 业务判断层 ===== */

/**
 * 生成住户通知草稿：
 *  - 按阶段选择模板并填入工种；
 *  - 涉及费用和赔偿时提示管家复核；
 *  - 生成后立即校验，有问题时把草稿标注为待修改。
 * 输入 { fault, trade, money, stage }，字段均为允许读取范围；返回
 * { draft, needsManagerReview, issues }，draft 恒为非空字符串。
 */
export function buildNoticeDraft(input = {}) {
  const context = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const stage = typeof context.stage === 'string' && context.stage ? context.stage : ''
  const trade = typeof context.trade === 'string' && context.trade.trim() ? context.trade.trim() : ''
  const money = context.money === true

  let draft = fillTemplate(selectTemplate(stage), { trade })
  if (money) draft += MANAGER_REVIEW_SUFFIX

  const issues = findDraftIssues(draft)
  if (issues.length) draft = '【待修改，请管家复核】' + draft + '（问题：' + issues.join('；') + '）'

  return {
    draft,
    needsManagerReview: money || issues.length > 0,
    issues,
  }
}

/** 按工单编号关联的只读校验入口：仅校验草稿内容，不做修改。 */
export function validateNotice(input = {}) {
  const result = buildNoticeDraft(input)
  return {
    draft: result.draft,
    needsManagerReview: result.needsManagerReview,
    issues: result.issues,
    valid: result.draft.trim().length > 0 && result.issues.length === 0,
  }
}
