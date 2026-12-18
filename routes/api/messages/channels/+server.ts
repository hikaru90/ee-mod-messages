import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute, readJson, stringList } from '../../../../http'
import { createChannel, MessagesError } from '../../../../service'

/** New channel: { name, topic?, private, userIds?, groupIds? }. */
export const POST: RequestHandler = ({ locals, request }) =>
  messagesRoute({ request, locals }, 'Creating a channel (/api/messages)', async (userId, d) => {
    const b = await readJson(request)
    if (typeof b.name !== 'string') throw new MessagesError('invalid', 'messages_error_name_is_required')
    if (typeof b.private !== 'boolean')
      throw new MessagesError('invalid', 'messages_error_private_must_be_true_or_false')
    const conversation = await createChannel(d, userId, {
      name: b.name,
      topic: typeof b.topic === 'string' ? b.topic : '',
      private: b.private,
      userIds: stringList(b.userIds, 'userIds'),
      groupIds: stringList(b.groupIds, 'groupIds'),
    })
    return { conversation }
  })
