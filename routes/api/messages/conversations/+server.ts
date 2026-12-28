import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../http'
import { hiddenChannels, listConversations } from '../../../../service'

/** The signed-in person's list with unread counts, and the channels they hid. */
export const GET: RequestHandler = ({ locals, request }) =>
  messagesRoute({ request, locals }, 'Listing conversations (/api/messages)', async (userId, d) => ({
    conversations: await listConversations(d, userId),
    hidden: await hiddenChannels(d, userId),
  }))
