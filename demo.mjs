import { followup } from './agents/followup.mjs'
import { dispatch } from './agents/dispatch.mjs'
import { notice } from './agents/notice.mjs'
import { ownership } from './agents/ownership.mjs'
export const demo={
  ownership,
  priority:({urgent})=>({level:urgent?'急修':'普通',basis:urgent?'命中急修信号':'未发现预设急修信号'}),
  dispatch,
  notice,
  followup
}
