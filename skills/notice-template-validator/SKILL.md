---
name: notice-template-validator
description: 按工单阶段生成住户通知草稿，检查隐私泄露、未经确认的到场时间和赔偿承诺，标出需修改内容和需管家复核的提示。
---

# 通知生成与校验器

此 Skill 只生成演示环境中的虚构通知草稿。它不发送真实消息、不访问住户资料，也不作出任何费用或赔偿决定。

## 输入

传入一个只读对象（与合作接口.md 中 notice 的允许读取字段一致）：

```js
{ fault: '', trade: '', money: false, stage: '已派工' }
```

`stage` 为工单阶段，`trade` 为维修工种，`money` 为费用或赔偿诉求标记；字段未知时使用空串或 false。

## 输出

`buildNoticeDraft(input)` 返回：

- `draft`：通知草稿，恒为非空字符串
- `needsManagerReview`：涉及费用、赔偿或草稿存在问题时为 true
- `issues`：草稿需修改内容清单

`validateNotice(input)` 额外返回 `valid`（草稿非空且无问题）。

## 模板

按工单阶段选择待补充、已受理、待人工核实、待确认派工、已派工、待确认返修、待确认结单、已结单。工种填入 `{trade}`，未知工种显示“相关维修人员”。阶段未知时回落到人工核实话术。

[话术表](../../doc/住户告知话术模板.md)使用模板版本 1.1。调度器为每张工单的每次成功起草或修改分配递增版本号，审核只对该版本生效。

## 校验规则（可独立调用）

- `detectPrivacyLeakage(draft)`：草稿不得出现手机号等住户隐私
- `detectUnconfirmedVisitTime(draft)` 逐句检查具体时间与上门、到场等动作的组合，允许保留登记时间
- `detectCompensationPromise(draft)` 检查赔偿承诺、费用承担方、收费金额和免单等决定
- `findDraftIssues(draft)`：汇总以上问题

检出问题时草稿会被标注"【待修改，请管家复核】"。`money` 为 true 时草稿追加管家复核提示。

## 边界

- 本 Skill 只起草稿，发送前必须经管家审核（由调度器与管家确认页保障）。
- 涉及真实账号、外部消息发送及费用决定均需服务端授权与人工审核。
