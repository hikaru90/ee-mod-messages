import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../../http'
import { deleteConversation } from '../../../../../service'

/** Delete a channel or group chat for everyone: its creator or an owner/admin in it (messages.delete_conversation). */
export const DELETE: RequestHandler = ({ locals, params, request }) =>
  messagesRoute({ request, locals }, 'Deleting a conversation (/api/messages)', (userId, d) => deleteConversation(d, userId, params.id))
