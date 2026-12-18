import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute, readJson } from '../../../../../http'
import {
  deleteMessage,
  editMessage,
  MessagesError,
} from '../../../../../service'

/** Edit own message { body }. */
export const PATCH: RequestHandler = ({ locals, params, request }) =>
  messagesRoute({ request, locals }, 'Editing a message (/api/messages)', async (userId, d) => {
    const b = await readJson(request)
    if (typeof b.body !== 'string') throw new MessagesError('invalid', 'messages_error_body_is_required')
    await editMessage(d, userId, params.id, b.body)
  })

/** Delete own message; owner/admin may delete any message in a channel (moderation, audited). */
export const DELETE: RequestHandler = ({ locals, params, request }) =>
  messagesRoute({ request, locals }, 'Deleting a message (/api/messages)', (userId, d) =>
    deleteMessage(d, userId, params.id),
  )
