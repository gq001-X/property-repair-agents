import { verifyCompletion } from '../skills/completion-verifier/index.mjs'

export function followup(context) {
  const { hasProof, feedback } = verifyCompletion(context)

  if (feedback === '未解决') return { suggestion: '返修' }
  if (hasProof && feedback === '已解决') return { suggestion: '结单' }
  return { suggestion: '补资料' }
}
