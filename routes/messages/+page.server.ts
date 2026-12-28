import { redirect } from '@sveltejs/kit'
import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { embedsOf, resolveMaxUploadBytes } from 'eigen-sdk/official'
import { CALL_BUTTON_EMBED } from 'eigen-sdk/official/published/calls/embeds'
import { mentionNamesOf } from 'eigen-sdk/official/published/coworkers/handle'
import { messagesContext } from '../../context'
import { hiddenChannels, hiddenPeople, listConversations, presentPeople, REACTION_EMOJI } from '../../service'

/**
 * /messages (phase-workspace C1): the person's channels and DMs with unread
 * counts, the pickers' people and groups, and the event id the page loaded
 * at — the live stream resumes from it so nothing committed in between is lost.
 * The header's call button is Calls' embed `calls.call-button` (Messages never imports Calls): null
 * while Calls is not loaded or switched off (no button, as before); a Calls without that embed throws.
 */
export const load = (async (event) => {
  const { locals, parent } = event
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  if (!locals.user) throw redirect(302, '/login')
  const { messagesDeps } = await import('../../live')
  const d = await messagesDeps()
  const cursor = await d.store.latestEventId()
  const [conversations, hidden, people, privacy, groups, role, callButton] = await Promise.all([
    listConversations(d, locals.user.id),
    hiddenChannels(d, locals.user.id),
    d.directory.listPeople(),
    d.privacy.forViewer(locals.user.id),
    d.access.listGroups(),
    d.directory.role(locals.user.id),
    embedsOf(messagesContext()).load(event, CALL_BUTTON_EMBED),
  ])
  const byId = new Map(people.map((p) => [p.id, p]))
  return {
    me: locals.user.id,
    /** Owner/admin may delete any channel message (moderation); the server checks again. */
    moderator: role === 'owner' || role === 'admin',
    reactionEmoji: [...REACTION_EMOJI],
    maxUploadBytes: resolveMaxUploadBytes(process.env),
    cursor,
    conversations,
    /** Channels this person hid (the list's Hidden channels). */
    hiddenChannels: hidden,
    /**
     * The pickers' people as this person is shown them (privacy mode: hidden people left out, no
     * emails), each with what @mention highlighting lights up for them (mentionNamesOf, read here
     * from the real address: the page no longer has it).
     */
    people: presentPeople(privacy, people).map((p) => ({ ...p, mentionNames: mentionNamesOf(byId.get(p.id)!) })),
    /** Hidden people (privacy mode) as content names them ("Hidden person", no picture): never "Former member". */
    hiddenPeople: hiddenPeople(privacy, people),
    groups: groups.map((g) => ({ id: g.id, name: g.name })),
    callButton,
  }
}) satisfies PageServerLoad
