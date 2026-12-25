---
name: completion-verifier
description: 核验演示工单的完工凭据标记和住户反馈，供完工回访 Agent 决定后续建议。
---

# 完工核验器

独立调用 `verifyCompletion({ proof, feedback })`，返回 `{ hasProof, feedback }`。

- 仅当 `proof` 为布尔值 `true` 时，`hasProof` 为真。
- `feedback` 保留“已解决”“未解决”“未回复”之一。缺失或未知值返回 `null`。
- 仅读取调用方传入的虚构演示数据。当前接口提供凭据齐全标记和反馈状态。若需要按原工单关联并核验明细，调度器需传入工单编号及对应的维修记录、凭据和回访记录。

由回访 Agent 根据核验结果给出建议，后续操作由管家确认。
