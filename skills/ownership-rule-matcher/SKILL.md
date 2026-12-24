---
name: ownership-rule-matcher
description: 根据模拟物业维修位置和设施类型检索责任条款，返回公共、户内或待核实，以及规则编号、依据和缺失信息。
---

# 责任规则匹配器

此 Skill 只处理演示环境中的虚构规则。它不访问住户资料、不调用外部服务，也不产生真实派工或通知。

## 输入

传入一个只读对象：

```js
{ location: '', fault: '' }
```

`location` 是报修位置，`fault` 是故障现象或设施类型；未知时使用空串。

## 输出

`matchResponsibilityRules(context)` 返回：

- `scope`：`公共`、`户内` 或 `待核实`
- `ruleId` 与 `ruleTitle`：命中的规则编号和名称
- `reason`：匹配依据
- `evidence`：位置、设施各自命中的证据
- `missing`：缺失信息或现场确认项
- `requiresManualReview`：是否必须转人工复核

规则编号表可通过 `RESPONSIBILITY_RULES` 读取，单条规则可通过 `getResponsibilityRule(ruleId)` 查询。

## 边界

- 公共区域内的通用设施命中 `R-PUB-01`，明确标注的公共或共用设施命中 `R-PUB-02`。
- 户内区域内的自用设施命中 `R-HOME-01`，明确标注的户内自用设施命中 `R-HOME-02`。
- 漏点或所属管段不明的漏水命中 `R-MANUAL-LEAK`。
- 位置与设施权属冲突、边界不明或必要字段缺失时分别命中人工复核规则。
- 所有 `待核实` 结果均要求现场确认。
