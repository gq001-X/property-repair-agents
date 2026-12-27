import { priority } from './agents/priority.mjs'
import { followup } from './agents/followup.mjs'
import { dispatch } from './agents/dispatch.mjs'
import { notice } from './agents/notice.mjs'
import { ownership } from './agents/ownership.mjs'
export const demo={
  ownership,
  priority,
  dispatch,
  notice,
  followup
}
