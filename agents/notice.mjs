/* 住户沟通 Agent · CASE 12 · 刘子杰
 * 职责：根据已确认的工单状态，生成受理、派工、延期或完工通知草稿；
 *       涉及费用和赔偿时提示管家复核。
 * 分层：模板选择、信息填充与草稿校验委托给 skills/notice-template-validator，
 *       本模块只做接口装配，保持只读、不外发消息。
 */

import {
  buildNoticeDraft,
  validateNotice,
} from '../skills/notice-template-validator/index.mjs'

/**
 * 生成住户通知草稿（合作接口.md 规定的 notice 节点）。
 * 输入 { fault, trade, money, stage }，返回 { draft }；
 * 校验与复核标记随草稿一同留在 Skill 层结果中，供管家审核页使用。
 */
export function notice(context) {
  const result = buildNoticeDraft(context)
  return {
    draft: result.draft,
  }
}

/** 只读校验入口：复核现有输入对应的草稿是否合规。 */
export function reviewNotice(context) {
  return validateNotice(context)
}
