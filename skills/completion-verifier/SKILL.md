---
name: completion-verifier
description: 核对同一工单、本轮维修记录、完工凭据和住户回访的引用关系，返回核验依据。
---

# 完工核验器

[核验函数](index.mjs)只读，输入为 `{ ticketId, repairId, records }`。调度器从当前工单读取 `ticketId`，从最近一次确认派工的日志序号生成 `repairId`。两者联合定位本轮维修。任何一条待验记录都不能替代这两个基准。

| 记录 | 关联字段 | 要核对的事实 |
| --- | --- | --- |
| `records.repair` | ticketId、repairId、proofId | status 必须是“已完工” |
| `records.proof` | ticketId、repairId、proofId | verified 必须是布尔值 true 才支持结单 |
| `records.callback` | ticketId、repairId、proofId | feedback 只能为已解决、未解决或未回复 |

## 独立复现

在仓库根目录运行 `node skills/completion-verifier/demo.mjs`，逐行查看模拟工单编号、派工轮次、核验码、建议及阶段。第一轮确认返修后，原工单编号保持不变，派工轮次更新。第二轮依次试验旧资料、重复回访、缺失凭据和住户未回复，最后补齐后由模拟管家确认结单。四次异常均为只读预检，工单阶段保持“已派工”。运行 `node --test tests/followup-batch.test.mjs` 可复核整段轨迹。

接入方可调用 Agent 的 `reviewFollowupBatch(context, batch)` 获得 `{ records, code, suggestion, instruction }`，并在提交调度器前处理重复资料。正式调度入口继续调用 `followup(context)` 并接收 `{ suggestion }`。

在仓库根目录运行 `node` 后逐行执行下列示例，或在工作台浏览器控制台执行。

```js
const { verifyCompletion } = await import('./skills/completion-verifier/index.mjs')
const link = { ticketId: 'T-01', repairId: 'R-7', proofId: 'P-9' }
const records = {
  repair: { ...link, status: '已完工' },
  proof: { ...link, verified: true },
  callback: { ...link, feedback: '已解决' },
}
const context = { ticketId: 'T-01', repairId: 'R-7', records }
console.log(verifyCompletion(context).code) // MATCH
records.proof.ticketId = 'T-02'
console.log(verifyCompletion(context).code) // WRONG_TICKET
```

## 判定顺序

### 从模拟批次关联资料

`associateCompletionRecords({ ticketId, repairId }, { repairs, proofs, callbacks })` 可独立调用。三类资料均以数组传入，无资料时传空数组。工具从可信的工单号和派工轮次筛出维修与回访，再用维修记录的凭据号查找同单、同轮的凭据，并交给 `verifyCompletion` 复核回访引用与凭据状态。

返回 `{ records, code }`。同轮有多份维修记录或回访记录，或同轮同凭据号命中多份凭据时，返回 `records: null` 和对应的 `AMBIGUOUS_REPAIR`、`AMBIGUOUS_CALLBACK` 或 `AMBIGUOUS_PROOF`，由管家核实来源。批次字段格式错误时返回 `INVALID_BATCH`。调用方可将关联出的 `records` 传给现有回访流程，调度器仍从工单日志独立确定本轮编号。见[批次关联测试](../../tests/followup-batch.test.mjs)。

### 回访核验

1. 逐一比对工单号与维修轮次，核查是否完工。其他子单的资料、返修前的记录、找不到的引用、互不相同或空白的凭据号都转人工核实。即使反馈为“未解决”，也不能据别单反馈返修。
2. 本轮明确未解决时建议返修。没有凭据且维修和回访均未引用凭据时，允许确认返修，禁止结单。确认返修保留工单号，重新派工产生新轮次。
3. 仅当三份记录相符、凭据已核实且反馈为“已解决”时才建议结单。未回复、资料缺失等情况给出补交指引。管家确认结单或返修前，系统再次核验最近一轮记录。

返回 `{ code, reason, canClose, needsRework }`。例如串单为 WRONG_TICKET，跨轮为 WRONG_REPAIR，凭据号不一致为 WRONG_PROOF。工作台保存每次核验的结构化快照与原因，补交不覆盖原记录。查看[专项测试](../../tests/completion-links.test.mjs)。

课堂按钮使用虚构记录。核验只判断资料间的引用和状态，不能证明实物已修复、照片真实或住户身份真实。
