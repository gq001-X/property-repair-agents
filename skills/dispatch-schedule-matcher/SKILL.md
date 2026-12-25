---
name: dispatch-schedule-matcher
description: 查询模拟工种技能表和值班表，按故障现象匹配工种，筛选在岗且空闲的接单人，输出推荐工种、候选人、备选方案及无法派工的原因。
---

# 工种与排班匹配器

此 Skill 只使用演示环境中的虚构技能表与排班数据。它不访问真实员工信息、不写入工单、不自动派单，也不发送任何派工或通知。

## 输入

传入一个只读对象（与合作接口.md 中 dispatch 的允许读取字段一致）：

```js
{ fault: '灯坏了', scope: '公共', level: '普通' }
```

`fault` 为故障现象，`scope` 为责任范围（`公共`、`户内`），`level` 为紧急程度（`普通`、`急修`）；未知时使用空串。

## 输出

`matchDispatch(context, options?)` 返回：

- `trade`：推荐工种；无法匹配或信息不足时为 `待核实`
- `candidate`：推荐接单人；无候选时恒为 `无人可派`
- `candidates`：全部在岗且空闲的候选人（按推荐顺序）
- `backups`：候补名单（`candidates` 去掉首位）
- `busyStaff`：该工种在岗但忙碌的人员
- `offDutyStaff`：该工种休班人员
- `matchedTrades`：技能表命中的全部工种（按得分排序）
- `scope`、`level`：规范化后的输入
- `reason`：匹配与筛选依据，或无法派工的原因
- `missing`：缺失的必要信息
- `requiresManualReview`：是否必须转管家处理

`options.roster` 可传入自定义值班表用于测试，默认使用 `DUTY_ROSTER`。

`buildDispatchDraft(result)` 返回 `{ draft, requiresManagerReview }`，仅在演示页展示，派工须经管家确认。

## 数据表

- `TRADE_SKILLS`：模拟工种技能表，覆盖电梯维保、燃气维修工、电工、水暖工、门锁维修工、土建维修工。
- `DUTY_ROSTER`：模拟值班表，每位人员含 `id`、`name`、`trade`、`onDuty`、`busy`、`emergency`、`zone`、`shift`，全部为虚构。
- `TRADE_NAMES`：全部工种名。

## 工具函数（可独立调用）

- `matchTrades(fault)`：检索技能表，按命中信号总长度降序返回 `{ trade, duty, hits, score }`
- `getOnDutyStaff(trade, roster?)`：查询该工种在岗人员（不区分忙碌）
- `selectAvailableStaff(trade, level?, roster?)`：筛选在岗且空闲人员；`急修` 时持急修资格者优先，同档保持值班表顺序

## 判断规则

- 只按 `fault`、`scope`、`level` 三个字段判断，不改动输入、值班表或工单。
- 缺少故障现象、责任范围不在 `公共`/`户内`、技能表无匹配工种、缺少紧急程度、在岗人员均忙碌、该工种无在岗人员时，`candidate` 均为 `无人可派`，`requiresManualReview` 为 true，原因写入 `reason`。
- 多工种同时命中时取技能表排序第一项，并在 `reason` 中注明其他命中工种。
- 派工结果仅为建议，须由管家确认，不自动派单。

## 边界

- 涉及真实排班系统、实际派工与外发通知均需另做服务端授权与人工审核。
- 本 Skill 输出恒为非空字符串字段，满足调度器委托契约校验。
