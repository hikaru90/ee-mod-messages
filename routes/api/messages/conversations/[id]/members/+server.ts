import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../../../http'
import { shownConversationMembers } from '../../../../../../service'

/** Who is in the conversation (the header's member count and avatars). */
export const GET: RequestHandler = ({ locals, params, request }) =>
  messagesRoute({ request, locals }, 'Loading conversation members (/api/messages)', async (userId, d) => ({
    members: await shownConversationMembers(d, userId, params.id),
  }))
