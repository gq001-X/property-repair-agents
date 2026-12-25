/* 维修派工 Agent · CASE 12 · 陈思宇
 * 职责：根据故障类型、责任范围与紧急程度，结合模拟工种技能表和值班表，
 *       推荐维修工种及接单人；无人可派时交由管家处理。
 * 分层：工种检索、排班筛选与派工草稿委托给 skills/dispatch-schedule-matcher，
 *       本模块只做合作接口.md 规定的字段装配，保持只读、不自动派单、不外发消息。
 */

import { matchDispatch } from '../skills/dispatch-schedule-matcher/index.mjs'

/**
 * 推荐维修工种与接单人（合作接口.md 规定的 dispatch 节点）。
 * 输入 { fault, scope, level }，返回 { trade, candidate }；无人可派时 candidate 为“无人可派”。
 */
export function dispatch(context) {
  const result = matchDispatch(context)
  return {
    trade: result.trade,
    candidate: result.candidate,
  }
}

/** 只读详情入口：返回候选、备选、忙碌/休班名单与判断依据，供派工看板与管家确认页使用。 */
export function inspectDispatch(context) {
  return matchDispatch(context)
}
