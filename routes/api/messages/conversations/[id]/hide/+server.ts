import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../../../http'
import { hideConversation, showConversation } from '../../../../../../service'

/** Out of my own list; a direct message's history so far goes with it (messages.hide_conversation). */
export const POST: RequestHandler = ({ locals, params, request }) =>
  messagesRoute({ request, locals }, 'Hiding a conversation (/api/messages)', async (userId, d) => {
    const { clearPushes } = await hideConversation(d, userId, params.id)
    if (clearPushes) (await import('../../../../../../live')).pushReadElsewhere(d, userId, params.id)
  })

/** Back into my list (messages.show_conversation). */
export const DELETE: RequestHandler = ({ locals, params, request }) =>
  messagesRoute({ request, locals }, 'Showing a hidden conversation (/api/messages)', async (userId, d) => ({
    conversation: await showConversation(d, userId, params.id),
  }))
