const feedbackOptions = new Set(['已解决', '未解决', '未回复'])

export function verifyCompletion(context) {
  const feedback = context?.feedback
  return {
    hasProof: context?.proof === true,
    feedback: feedbackOptions.has(feedback) ? feedback : null,
  }
}
