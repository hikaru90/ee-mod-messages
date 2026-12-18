import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { messagesRoute } from '../../../../http'
import { presentPeople } from '../../../../service'

/**
 * Pickers and the shell's presence stack: the company's members as the person is shown them
 * (privacy mode: hidden people left out, no emails) and its groups.
 */
export const GET: RequestHandler = ({ locals, request }) =>
  messagesRoute({ request, locals }, 'Listing people (/api/messages)', async (userId, d) => ({
    people: presentPeople(await d.privacy.forViewer(userId), await d.directory.listPeople()),
    groups: (await d.access.listGroups()).map((g) => ({ id: g.id, name: g.name })),
  }))
