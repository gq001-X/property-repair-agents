---
name: emergency-triage-matcher
description: 从虚构报修描述中识别急修信号和否定描述，匹配急修清单与响应时限表，输出普通或急修等级、命中原因、人工复核标记及建议响应时限。
---

# 急修分级器

此 Skill 只处理演示环境中的虚构规则和文本，不读取真实住户资料、不访问真实设备或值班系统、不写入工单，也不触发真实提醒、派工或通知。响应时限是课堂演示参数，不是任何真实服务承诺。

## 输入

传入一个只读对象，与 `合作接口.md` 中 priority 的允许读取字段一致：

```js
{ fault: '电梯有人被困', impact: '', urgent: true }
```

- `fault`：故障现象；未知时使用空串。
- `impact`：影响范围；未知时使用空串。
- `urgent`：受理阶段给出的风险布尔标记。

急修判断不读取 `location`。电梯困人即使位置或影响范围缺失，也应先升级预警。

## 输出

业务入口 `assessPriority(context)` 返回：

- `level`：`普通` 或 `急修`
- `ruleId`、`ruleTitle`：命中的主规则编号和名称
- `matchedRuleIds`：本次命中的全部规则
- `responseMinutes`、`responseTime`：演示用建议响应时限
- `evidence`：命中的肯定信号
- `negatedSignals`：被识别为否定的信号
- `missing`：信息不足项
- `requiresManualReview`：是否建议人工复核
- `reason`：判断说明

## 独立工具

位于 `tools.mjs`，并从 `index.mjs` 重新导出，可以不经过业务判断层单独调用：

- `extractRiskSignals(context)`：提取肯定与否定风险信号，返回 `positive`、`negated`、`mentions` 和 `urgentFlag`
- `getPriorityRule(ruleId)`：按编号查询急修或普通规则
- `listPriorityRules(level?)`：查询全部规则或指定等级规则
- `EMERGENCY_CHECKLIST`：演示急修清单
- `RESPONSE_TIME_TABLE`：演示响应时限表

## 判断规则

1. `urgent=true` 是风险信号；未命中具体条款时使用 `P-U-01` 按安全优先原则升级并转人工核实。
2. 电梯困人、燃气泄漏、冒烟或火情命中时立即列为急修。
3. 漏水同时出现持续、反复、量大或积水迹象时列为急修。
4. 停电同时出现整栋、多户、多人或大面积影响时列为 P-05。受理入口对一户停电也设置风险标记，进入 P-U-01 提醒值班。单独调用分级器且传入 urgent=false 时，单户停电不触发 P-05。
5. “没有停电”“未发生停电”“电梯困人已排除”等否定片段不作为肯定命中；对比连接词后的新情况仍单独识别。
6. 否定文本与 `urgent=true` 冲突时不自动降级，使用 `P-U-01` 并标记人工复核。
7. 没有肯定信号且缺少故障、影响信息时暂列普通，同时提示补充信息后复核。
8. 受理入口与本模块共用整段信号扫描。断电、没电、供电中断按停电检查。
9. `analyzeReports` 复用 [groupReports](report-groups.mjs)，按楼栋、单元和梯号归集分句。`mentions` 中的 `lift` 标明对应电梯。仅合并同一部电梯的停滞和载人信号。梯外无人、其他电梯无人和历史否定不覆盖当前轿厢内的险情。
10. 有人员被困但没有电梯证据时记录 `personTrap`，按 P-U-01 提醒核实。多梯同时困人由受理入口保留各梯位置和人数。参见[电梯对照复测](../../doc/急修清单与响应时限表.md#电梯对照复测)。

## 边界

- 结果恒为只读；`priority` Agent 只向公共调度器返回 `level` 和 `basis`。
- 本 Skill 不发送模拟或真实提醒，模拟值班提醒仍由公共调度器执行。
- 真实急修派单、外部通知、人员联系方式、设备控制和响应时限承诺均不在本 Skill 范围内。
