import { messagesMessages, type MessagesMessageKey } from './messages'
import type { Locale } from 'eigen-sdk/official'
import type { AccessLevel, AccessPort, GrantInput } from './access-port'
import { randomUUID } from 'node:crypto'
import { mentionHandleOf } from 'eigen-sdk/official/published/coworkers/handle'
import { isSingleEmoji } from './emoji'
import { attachmentMarker, quoteSnippet, type ReplyQuote } from './quote'
import type { AttachmentDto, ConversationSummary, MessageDto, MessagePage, SentBy } from './published/ports'
import { chatImageTooLargeMessage, isCompressibleChatImage, MAX_CHAT_IMAGE_UPLOAD_BYTES, type ChatImageFile, type ModulePrivacy, type ModulePrivacyView } from 'eigen-sdk/official'
import { mentionedIds } from './handles'
import { CALL_OUTCOMES, type Attachment, type CallSummary, type Conversation, type Directory, type Message, type MessagesStore, type Person } from './store'
import { startVoiceSummary, type VoiceSummaryPort } from './voice-summary'

/**
 * Messages core (plan/phase-workspace.md C1): channels and DMs between
 * members. Access: a channel goes through the access contract (public =
 * company grant, private = people/group grants, owner/admin always manage);
 * a DM is visible to its participants only. Anything a person may not see
 * answers "not found" — its existence never leaks.
 */

export type { AttachmentDto, ConversationSummary, MessageDto, MessagePage, ReactionDto, VoiceClipDto } from './published/ports'

export const MAX_BODY = 8000
export const MAX_DM_MEMBERS = 8
export const PAGE_SIZE = 50
export const MAX_ATTACHMENTS = 10
/**
 * The longest voice recording a message keeps: the recorder sends itself at 5 minutes
 * (`$lib/voice/voice-message` VOICE_MESSAGE_MAX_MS), plus the moment stopping takes.
 */
export const MAX_VOICE_CLIP_MS = 5 * 60 * 1000 + 10_000

/**
 * The reaction picker's quick row (C2). Any other single emoji is a reaction too
 * (Contribute 89815b8d): "More emoji" opens the full picker, and the server
 * accepts every RGI emoji (`$lib/messages/emoji`).
 */
export const REACTION_EMOJI = ['👍', '❤️', '😂', '🎉', '😮', '😢', '🙏', '👀', '✅', '🔥'] as const

/** Kernel audit for moderation (an owner/admin deleting someone else's message). */
/** `type` must be an event of the core's catalog (the host refuses any other). */
export type MessagesAudit = (event: { type: string; principalId: string; payload: Record<string, unknown> }) => Promise<void>

export type DriveFileInfo = { id: string; name: string; mime: string; size: number; folderId: string | null; ownerId: string }

/**
 * Messages' seam onto the Drive (C2 attachments). Folders are created by the
 * system (no creator grant) and then given the conversation's access with
 * `initFolderGrants`; files are uploaded AS the person, so the Drive's own
 * access check (edit on the folder) and size limit apply.
 */
export type AttachmentPort = {
  createSystemFolder(parentId: string | null, name: string): Promise<string>
  initFolderGrants(creatorId: string, folderId: string, grants: GrantInput[]): Promise<void>
  upload(
    actorId: string,
    folderId: string,
    file: { name: string; bytes: Uint8Array; mime: string | null },
  ): Promise<{ ok: true; file: DriveFileInfo } | { ok: false; error: string }>
  /** The file when the person may view it, else null. */
  fileInfo(actorId: string, fileId: string): Promise<DriveFileInfo | null>
  /** The file's bytes, read AS the person (the Drive's own view check applies), else null. */
  read(actorId: string, fileId: string): Promise<{ mime: string; bytes: Uint8Array } | null>
}

/** Chat images, capped and shrunk before they go to the Drive (the core's compression; wish bda5c6b4). */
export type ChatImagePort = {
  /** The normalised image, or the input itself when it is not compressible or would not shrink. */
  compress(file: ChatImageFile): Promise<ChatImageFile>
}

/** Embeddings for semantic search, through the LLM gateway (cost counted for `userId`). */
export type SearchPort = {
  embed(userId: string, texts: string[]): Promise<number[][]>
}

export type MessagesDeps = {
  store: MessagesStore
  access: AccessPort
  directory: Directory
  /**
   * Privacy mode (ctx.privacy): how people read to each viewer. Every name, picture and people list
   * Messages shows a person goes through it; mention resolution, pushes and the ports' raw people do not.
   */
  privacy: ModulePrivacy
  /** Required for moderation deletes (fails loud without it). */
  audit?: MessagesAudit
  /** Required for attachments (fails loud without it). */
  drive?: AttachmentPort
  /** Required for attachments (fails loud without it). */
  images?: ChatImagePort
  /** Required for search (fails loud without it). */
  search?: SearchPort
  /** Writes the summaries of voice messages (live.ts always wires it; without it none are written). */
  voiceSummary?: VoiceSummaryPort
  now?: () => Date
  newId?: () => string
}

/**
 * A refusal a person reads: a catalog key (+ params), so every boundary (routes, tools) answers in
 * the reader's language (`in(locale)`); `message` is the English text, for logs and specs.
 */
export class MessagesError extends Error {
  constructor(
    readonly code: 'not_found' | 'forbidden' | 'invalid' | 'conflict',
    readonly key: MessagesMessageKey,
    readonly params?: Record<string, string | number>,
  ) {
    super(messagesMessages.t(key, 'en', params))
  }

  /** The same refusal in `locale`. */
  in(locale: Locale): MessagesError {
    const out = new MessagesError(this.code, this.key, this.params)
    out.message = messagesMessages.t(this.key, locale, this.params)
    return out
  }
}

/** A voice message's kept recording (played above its transcript); bytes via readVoiceClip. */



const now = (d: MessagesDeps) => (d.now ? d.now() : new Date())
const newId = (d: MessagesDeps) => (d.newId ? d.newId() : randomUUID())

/** Whether the person may see (view) or post to (edit) the conversation. */
export async function canUse(
  d: MessagesDeps,
  userId: string,
  c: Conversation,
  level: AccessLevel = 'view',
): Promise<boolean> {
  if (c.kind === 'dm') return (await d.store.memberIds(c.id)).includes(userId)
  if (c.archived && level !== 'view') return false
  return d.access.canAccess(userId, 'channel', c.id, level)
}

/**
 * The ids of the conversations among `cs` the person may see (view) or post to (edit): `canUse` for
 * each, with all the channels checked in one access read (a page listing a few hundred channels
 * per co-worker stays a few reads, not a few per channel).
 */
export async function usableAmong(
  d: MessagesDeps,
  userId: string,
  cs: readonly Conversation[],
  level: AccessLevel = 'view',
): Promise<Set<string>> {
  const out = new Set<string>()
  const channels = cs.filter((c) => c.kind !== 'dm' && !(c.archived && level !== 'view')).map((c) => c.id)
  const dms = cs.filter((c) => c.kind === 'dm')
  const [allowed, dmMembers] = await Promise.all([
    channels.length === 0 ? new Set<string>() : d.access.canAccessMany(userId, 'channel', channels, level),
    Promise.all(dms.map(async (c) => [c.id, await d.store.memberIds(c.id)] as const)),
  ])
  for (const id of allowed) out.add(id)
  for (const [id, members] of dmMembers) if (members.includes(userId)) out.add(id)
  return out
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isId = (v: string) => UUID.test(v)

async function visible(d: MessagesDeps, userId: string, id: string, level: AccessLevel = 'view') {
  const c = isId(id) ? await d.store.getConversation(id) : null
  if (!c || !(await canUse(d, userId, c, 'view'))) throw new MessagesError('not_found', 'messages_error_conversation_not_found')
  if (level !== 'view' && !(await canUse(d, userId, c, level))) {
    throw new MessagesError('forbidden', 'messages_error_you_can_read_this_conversation_but')
  }
  return c
}

/**
 * The members by id (who may act: `has` is a membership check) plus, for names
 * only, removed members' kept names (Contribute 81f2b4a7).
 */
export type People = Map<string, Person> & { former: ReadonlyMap<string, string>; formerLabel: string; view: ModulePrivacyView }

/**
 * Every member by id (membership checks see them all) with the privacy-mode rule for `viewerId`
 * (null: no viewer), which `displayName` and `imageOf` apply to what that viewer is shown.
 */
export async function peopleById(d: MessagesDeps, viewerId: string | null): Promise<People> {
  const [list, former, view] = await Promise.all([d.directory.listPeople(), d.directory.formerNames(), d.privacy.forViewer(viewerId)])
  return Object.assign(new Map(list.map((p) => [p.id, p])), { former, formerLabel: d.directory.formerLabel(), view })
}

/**
 * A member's name as the viewer is shown it (privacy mode: "Hidden person" for a hidden one, never an
 * email), or a removed member's as "Former member" (no name kept: GDPR, wish f3bd0f54).
 */
export const displayName = (people: People, id: string): string => {
  const p = people.get(id)
  return p ? people.view.displayName({ id, name: p.name.trim(), email: p.email }) : (people.former.get(id) ?? people.formerLabel)
}

/** A member's picture as the viewer is shown it (none for a hidden person). */
export const imageOf = (people: People, id: string): string | null => people.view.imageOf(id, people.get(id)?.image ?? null)

/** A person as a people list shows them: the email withheld in privacy mode (null), plus the @handle that reaches them. */
export type ShownPerson = Omit<Person, 'email'> & { email: string | null; handle: string }

/**
 * A people list (the directory, pickers, a conversation's members) as the viewer is shown it: in
 * privacy mode hidden people are left out, every email is null and a nameless person reads as the
 * rule's "Unnamed person" (there is no email left to fall back on). Off: everyone, unchanged. Each
 * carries `handle` (mentionHandleOf, from the real address): what the @ suggestions insert.
 */
export function presentPeople(view: ModulePrivacyView, list: readonly Person[]): ShownPerson[] {
  const handles = new Map(list.map((p) => [p.id, mentionHandleOf(p)]))
  return view.presentPeople(list).map((p) => ({
    ...p,
    name: view.on && !p.name.trim() ? view.displayName({ id: p.id, name: p.name }) : p.name,
    handle: handles.get(p.id)!,
  }))
}

/**
 * The hidden people a viewer meets on content (a DM partner, an author), as content shows them:
 * "Hidden person", no picture. The page's name lookup reads them so they never read as former members.
 */
export function hiddenPeople(view: ModulePrivacyView, list: readonly Person[]): Array<{ id: string; name: string; image: null; kind: 'human' | 'coworker' }> {
  return list.filter((p) => view.isHidden(p.id)).map((p) => ({ id: p.id, name: view.displayName({ id: p.id, name: p.name }), image: null, kind: p.kind ?? 'human' }))
}

/** Raster images the browser shows inline (SVG is never inlined: active content). */
export const isInlineImage = (mime: string) => /^image\/(png|jpe?g|gif|webp|avif)$/i.test(mime)
/** A voice recording is stored and served as what the recorder made: any audio media type. */
const isAudio = (mime: string) => /^audio\//i.test(mime)

/** DTOs for a batch of messages: thread stats (`since`: of the replies after it), reactions and attachments loaded once. */
export async function messageDtos(d: MessagesDeps, ms: Message[], people: People, since: Date | null = null): Promise<MessageDto[]> {
  if (ms.length === 0) return []
  const map = people
  const ids = ms.map((m) => m.id)
  const quotedIds = [...new Set(ms.flatMap((m) => (m.replyToId ? [m.replyToId] : [])))]
  const [stats, reactions, files, originals] = await Promise.all([
    d.store.threadStats(ms.filter((m) => m.parentId === null).map((m) => m.id), since),
    d.store.reactionsFor(ids),
    d.store.attachmentsFor([...new Set([...ids, ...quotedIds])]),
    d.store.getMessages(quotedIds),
  ])
  const originalById = new Map(originals.map((o) => [o.id, o]))
  const quoteOf = (id: string): ReplyQuote => {
    const o = originalById.get(id)
    // A missing row is as unavailable as a deleted one: nothing of it is shown.
    if (!o || o.deletedAt) return { id, parentId: o?.parentId ?? null, deleted: true, authorId: null, authorName: null, snippet: '', attachment: null, call: false }
    return {
      id,
      parentId: o.parentId,
      deleted: false,
      authorId: o.authorId,
      authorName: displayName(map, o.authorId),
      snippet: quoteSnippet(o.body),
      attachment: attachmentMarker(files.filter((a) => a.messageId === o.id)),
      call: o.call !== null,
    }
  }
  return ms.map((m) => {
    const st = stats.get(m.id)
    const deleted = m.deletedAt !== null
    const byEmoji = new Map<string, string[]>()
    if (!deleted) {
      for (const r of reactions) {
        if (r.messageId !== m.id) continue
        byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r.userId])
      }
    }
    return {
      id: m.id,
      conversationId: m.conversationId,
      authorId: m.authorId,
      authorName: displayName(map, m.authorId),
      authorImage: imageOf(map, m.authorId),
      authorKind: map.get(m.authorId)?.kind ?? 'human',
      body: deleted ? '' : m.body,
      createdAt: m.createdAt.toISOString(),
      editedAt: m.editedAt?.toISOString() ?? null,
      deleted,
      parentId: m.parentId,
      replyCount: st?.replyCount ?? 0,
      lastReplyAt: st?.lastReplyAt?.toISOString() ?? null,
      replierIds: st?.replierIds ?? [],
      reactions: [...byEmoji].map(([emoji, userIds]) => ({
        emoji,
        userIds,
        names: userIds.map((u) => displayName(map, u)),
      })),
      attachments: deleted
        ? []
        : files
            .filter((a) => a.messageId === m.id && a.voiceDurationMs === null)
            .map((a) => ({ fileId: a.fileId, name: a.name, mime: a.mime, size: a.size, image: !a.link && isInlineImage(a.mime), link: a.link })),
      voice: deleted
        ? []
        : files.flatMap((a) =>
            a.messageId === m.id && a.voiceDurationMs !== null
              ? [{ fileId: a.fileId, mime: a.mime, size: a.size, durationMs: a.voiceDurationMs }]
              : [],
          ),
      voiceSummary: deleted ? null : (m.voiceSummary ?? null),
      call: deleted ? null : m.call,
      replyTo: m.replyToId ? quoteOf(m.replyToId) : null,
      sentBy: m.sentBy ?? null,
    }
  })
}

export async function messageDto(d: MessagesDeps, m: Message, people: People): Promise<MessageDto> {
  return (await messageDtos(d, [m], people))[0]
}

export async function unreadFor(d: MessagesDeps, userId: string, conversationId: string): Promise<number> {
  return d.store.countUnread(conversationId, userId, await d.store.lastReadAt(conversationId, userId))
}

/** A conversation's name as `userId` sees it: the channel's name, or the DM's other participants. */
export async function conversationTitle(
  d: MessagesDeps,
  userId: string,
  c: Conversation,
  people?: People,
  memberIds?: string[],
): Promise<string> {
  if (c.kind !== 'dm') return c.name ?? ''
  if (c.name) return c.name
  const map = people ?? (await peopleById(d, userId))
  const others = (memberIds ?? (await d.store.memberIds(c.id))).filter((u) => u !== userId)
  return others.length === 0 ? 'Just you' : others.map((u) => displayName(map, u)).join(', ')
}

/** A conversation as its page lists it: `deletable` — this person may delete it for everyone (canDeleteConversation). */
export type ListedConversation = ConversationSummary & { deletable: boolean }

export async function summarize(
  d: MessagesDeps,
  userId: string,
  c: Conversation,
  people?: People,
  role?: string | null,
): Promise<ListedConversation> {
  const memberIds = c.kind === 'dm' ? await d.store.memberIds(c.id) : []
  return {
    id: c.id,
    kind: c.kind,
    title: await conversationTitle(d, userId, c, people, memberIds),
    topic: c.topic,
    private: c.private,
    unread: await unreadFor(d, userId, c.id),
    memberIds,
    named: c.kind === 'dm' && c.name !== null,
    deletable: mayDeleteConversation(userId, c, memberIds, role === undefined ? await d.directory.role(userId) : role),
  }
}

/** The person's list: channels they may see, then their DMs, each with its unread count; without what they hid (hiddenChannels). */
export async function listConversations(d: MessagesDeps, userId: string): Promise<ListedConversation[]> {
  const [people, hidden, role] = await Promise.all([peopleById(d, userId), d.store.hiddenFor(userId), d.directory.role(userId)])
  const channels: Conversation[] = []
  for (const c of await d.store.listChannels()) {
    if (!c.archived && !hidden.has(c.id) && (await canUse(d, userId, c))) channels.push(c)
  }
  channels.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
  const dms = (await d.store.listDmsFor(userId)).filter((c) => !hidden.has(c.id)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  const out: ListedConversation[] = []
  for (const c of [...channels, ...dms]) out.push(await summarize(d, userId, c, people, role))
  return out
}

export type HiddenChannel = { id: string; title: string; topic: string; private: boolean }

/** The channels this person hid and may still see, to bring back (showConversation). A deleted direct message is not offered: New message opens it again. */
export async function hiddenChannels(d: MessagesDeps, userId: string): Promise<HiddenChannel[]> {
  const hidden = await d.store.hiddenFor(userId)
  if (hidden.size === 0) return []
  const channels = (await d.store.listChannels()).filter((c) => hidden.has(c.id) && !c.archived)
  const usable = await usableAmong(d, userId, channels)
  return channels
    .filter((c) => usable.has(c.id))
    .map((c) => ({ id: c.id, title: c.name ?? '', topic: c.topic, private: c.private }))
    .sort((a, b) => a.title.localeCompare(b.title))
}

/**
 * Takes a conversation out of the person's own list (wish 6fe38055); nobody else sees a change. A
 * direct message (a group chat too) goes with its history so far and comes back with the next
 * message, showing only what came after. A channel keeps its history and comes back when someone
 * mentions them, when they write in it, or with showConversation. `clearPushes` as in markRead.
 */
export async function hideConversation(d: MessagesDeps, actorId: string, conversationId: string): Promise<{ clearPushes: boolean }> {
  const c = await visible(d, actorId, conversationId)
  const at = now(d)
  const read = await markRead(d, actorId, c.id)
  await d.store.hide(c.id, actorId, c.kind === 'dm' ? { hiddenAt: at, clearedAt: at } : { hiddenAt: at })
  await d.store.announceRemoved({ conversationId: c.id, userId: actorId })
  return read
}

/** Back into the person's list, as opening a direct message again does (what they deleted for themselves stays gone). */
export async function showConversation(d: MessagesDeps, actorId: string, conversationId: string): Promise<ListedConversation> {
  const c = await visible(d, actorId, conversationId)
  await d.store.show(c.id, actorId)
  return summarize(d, actorId, c)
}

/** Channels and group chats only (a two-person chat is never deleted for the other one): who started it, or an owner/admin. */
const mayDeleteConversation = (userId: string, c: Conversation, memberIds: readonly string[], role: string | null) =>
  (c.kind === 'channel' || memberIds.length >= GROUP_CHAT_MIN) && (c.createdBy === userId || isModerator(role))

/**
 * Deletes a channel or group chat with all its messages for everyone (wish 6fe38055): its creator, or
 * an owner/admin who may see it (a group chat only from inside it). Audited first, so nothing is
 * deleted unrecorded. Files stay in the Drive with the access they have.
 */
export async function deleteConversation(d: MessagesDeps, actorId: string, conversationId: string): Promise<void> {
  const c = await visible(d, actorId, conversationId)
  const memberIds = c.kind === 'dm' ? await d.store.memberIds(c.id) : []
  if (c.kind === 'dm' && memberIds.length < GROUP_CHAT_MIN) throw new MessagesError('invalid', 'messages_error_a_chat_of_two_is_only_yours_to_delete')
  if (!mayDeleteConversation(actorId, c, memberIds, await d.directory.role(actorId))) {
    throw new MessagesError('forbidden', 'messages_error_only_its_creator_or_an_admin_deletes')
  }
  if (!d.audit) throw new Error('messages: deleting a conversation needs the audit sink (deps.audit), none is wired')
  // The catalog's one moderation event; `deleted` tells a whole conversation from one message.
  await d.audit({
    type: 'messages.message_moderated',
    principalId: actorId,
    payload: { deleted: 'conversation', conversationId: c.id, kind: c.kind, channel: c.kind === 'channel' ? c.name : null, createdBy: c.createdBy },
  })
  await d.store.deleteConversation(c.id)
}

export type CreateChannelInput = {
  name: string
  topic?: string
  private: boolean
  userIds?: string[]
  groupIds?: string[]
}

export function normalizeChannelName(raw: string): string {
  const name = raw.trim().replace(/^#+/, '').trim()
  if (name.length === 0) throw new MessagesError('invalid', 'messages_error_a_channel_needs_a_name')
  if (name.length > 80) throw new MessagesError('invalid', 'messages_error_channel_names_are_at_most_80')
  return name
}

export async function createChannel(
  d: MessagesDeps,
  actorId: string,
  input: CreateChannelInput,
): Promise<ListedConversation> {
  if (!(await d.directory.role(actorId))) throw new MessagesError('forbidden', 'messages_error_only_members_can_create_channels')
  const name = normalizeChannelName(input.name)
  if (await d.store.findChannelByName(name)) throw new MessagesError('conflict', 'messages_error_already_exists', { name })
  const people = await peopleById(d, actorId)
  const userIds = [...new Set(input.userIds ?? [])].filter((u) => u !== actorId)
  const unknown = userIds.filter((u) => !people.has(u))
  if (unknown.length > 0) throw new MessagesError('invalid', 'messages_error_unknown_people', { names: unknown.join(', ') })
  const groupIds = [...new Set(input.groupIds ?? [])]
  if (!input.private && (userIds.length > 0 || groupIds.length > 0)) {
    throw new MessagesError('invalid', 'messages_error_a_public_channel_is_open_to')
  }

  const c: Conversation = {
    id: newId(d),
    kind: 'channel',
    name,
    topic: (input.topic ?? '').trim(),
    private: input.private,
    archived: false,
    dmKey: null,
    createdBy: actorId,
    createdAt: now(d),
  }
  await d.store.insertConversation(c, [actorId])
  const grants: GrantInput[] = [{ subject: { kind: 'user', userId: actorId }, level: 'manage' }]
  if (!input.private) grants.push({ subject: { kind: 'company' }, level: 'edit' })
  for (const userId of userIds) grants.push({ subject: { kind: 'user', userId }, level: 'edit' })
  for (const groupId of groupIds) grants.push({ subject: { kind: 'group', groupId }, level: 'edit' })
  await d.access.initGrants(actorId, 'channel', c.id, grants)
  await d.store.appendEvent({ kind: 'conversation.created', conversationId: c.id, messageId: null, userId: null })
  return summarize(d, actorId, c, people)
}

/** The smallest direct message that is a group chat (and so may carry a name). */
export const GROUP_CHAT_MIN = 3
export const MAX_GROUP_NAME = 80

/**
 * Names a group chat (wish 2734a371): any of its members may; an empty name
 * clears it, and the title is the other people again. Channels keep their
 * channel name; a two-person DM is just the other person.
 */
export async function renameConversation(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
  rawName: string,
): Promise<ListedConversation> {
  const c = await visible(d, actorId, conversationId)
  if (c.kind !== 'dm') throw new MessagesError('invalid', 'messages_error_only_group_chats_can_be_renamed')
  if ((await d.store.memberIds(c.id)).length < GROUP_CHAT_MIN) {
    throw new MessagesError('invalid', 'messages_error_only_group_chats_three_or_more')
  }
  const name = rawName.trim()
  if (name.length > MAX_GROUP_NAME) throw new MessagesError('invalid', 'messages_error_group_chat_names_are_at_most', { maxGroupName: MAX_GROUP_NAME })
  await d.store.setName(c.id, name.length === 0 ? null : name)
  await d.store.appendEvent({ kind: 'conversation.renamed', conversationId: c.id, messageId: null, userId: null })
  return summarize(d, actorId, { ...c, name: name.length === 0 ? null : name })
}

export const dmKeyOf = (userIds: readonly string[]) => [...new Set(userIds)].sort().join(',')

/** Opens the DM for exactly this member set (the actor included), creating it once. */
export async function openDm(d: MessagesDeps, actorId: string, otherIds: string[]): Promise<ListedConversation> {
  const people = await peopleById(d, actorId)
  if (!people.has(actorId)) throw new MessagesError('forbidden', 'messages_error_only_members_can_send_direct_messages')
  const memberIds = [...new Set([actorId, ...otherIds])]
  if (memberIds.length < 2) throw new MessagesError('invalid', 'messages_error_pick_at_least_one_other_person')
  if (memberIds.length > MAX_DM_MEMBERS) {
    throw new MessagesError('invalid', 'messages_error_a_direct_message_has_at_most', { maxDmMembers: MAX_DM_MEMBERS })
  }
  const unknown = memberIds.filter((u) => !people.has(u))
  if (unknown.length > 0) throw new MessagesError('invalid', 'messages_error_unknown_people', { names: unknown.join(', ') })
  const dmKey = dmKeyOf(memberIds)
  const existing = await d.store.findDmByKey(dmKey)
  if (existing) {
    // Deleted from their list before: opening it again lists it again.
    await d.store.show(existing.id, actorId)
    return summarize(d, actorId, existing, people)
  }
  const c: Conversation = {
    id: newId(d),
    kind: 'dm',
    name: null,
    topic: '',
    private: true,
    archived: false,
    dmKey,
    createdBy: actorId,
    createdAt: now(d),
  }
  await d.store.insertConversation(c, memberIds)
  await d.store.appendEvent({ kind: 'conversation.created', conversationId: c.id, messageId: null, userId: null })
  return summarize(d, actorId, c, people)
}

export function normalizeBody(raw: string): string {
  const body = raw.replace(/\s+$/, '').replace(/^\s*\n/, '')
  if (body.trim().length === 0) throw new MessagesError('invalid', 'messages_error_a_message_cannot_be_empty')
  if (body.length > MAX_BODY) throw new MessagesError('invalid', 'messages_error_messages_are_at_most_characters', { maxBody: MAX_BODY })
  return body
}

export type PostOptions = {
  parentId?: string | null
  /**
   * A Drive file shared as a link (Contribute 80e2808a): any file the writer may open, wherever it
   * lives. The message carries an in-app card; its access stays the Drive's (nobody gains access).
   */
  fileLinkId?: string | null
  /** The message this one quotes ("Reply"): any live message of the same conversation. */
  replyToId?: string | null
  attachmentIds?: string[]
  /**
   * The dictated recording(s) the body was transcribed from, uploaded like attachments
   * (./attachments) and kept for playback; `durationMs` is the recorder's own measure
   * (a recorder's WebM carries no length).
   */
  voiceClips?: VoiceClipInput[]
  /** The AI that wrote it (from the posting principal, wish 49a4c24a); absent = the author typed it. */
  sentBy?: SentBy | null
}

export type VoiceClipInput = { fileId: string; durationMs: number }

export async function postMessage(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
  rawBody: string,
  opts: PostOptions = {},
): Promise<{ message: MessageDto; conversation: Conversation; parent: MessageDto | null }> {
  const attachmentIds = [...new Set(opts.attachmentIds ?? [])]
  const voiceClips = opts.voiceClips ?? []
  const voiceIds = [...new Set(voiceClips.map((v) => v.fileId))]
  const linkId = opts.fileLinkId ?? null
  if (
    voiceIds.length !== voiceClips.length ||
    voiceIds.some((id) => attachmentIds.includes(id)) ||
    (linkId !== null && (attachmentIds.includes(linkId) || voiceIds.includes(linkId)))
  ) {
    throw new MessagesError('invalid', 'messages_error_a_file_is_attached_once_as')
  }
  for (const v of voiceClips) {
    if (!Number.isInteger(v.durationMs) || v.durationMs < 1 || v.durationMs > MAX_VOICE_CLIP_MS) {
      throw new MessagesError('invalid', 'messages_error_a_voice_recording_is_1_ms', { maxVoiceClipMs: MAX_VOICE_CLIP_MS })
    }
  }
  if (attachmentIds.length + voiceIds.length + (linkId === null ? 0 : 1) > MAX_ATTACHMENTS) {
    throw new MessagesError('invalid', 'messages_error_a_message_carries_at_most_files', { maxAttachments: MAX_ATTACHMENTS })
  }
  const hasFiles = attachmentIds.length + voiceIds.length > 0 || linkId !== null
  const body = hasFiles && rawBody.trim() === '' ? '' : normalizeBody(rawBody)
  const c = await visible(d, actorId, conversationId, 'edit')
  let parent: Message | null = null
  if (opts.parentId) {
    parent = isId(opts.parentId) ? await d.store.getMessage(opts.parentId) : null
    if (!parent || parent.conversationId !== c.id) throw new MessagesError('not_found', 'messages_error_message_not_found')
    if (parent.parentId !== null) throw new MessagesError('invalid', 'messages_error_reply_to_the_thread_s_first')
    if (parent.deletedAt) throw new MessagesError('invalid', 'messages_error_that_message_was_deleted')
  }
  let replyTo: Message | null = null
  if (opts.replyToId) {
    replyTo = isId(opts.replyToId) ? await d.store.getMessage(opts.replyToId) : null
    // Another conversation's message answers "not found": its existence never leaks.
    if (!replyTo || replyTo.conversationId !== c.id) throw new MessagesError('not_found', 'messages_error_the_message_you_reply_to_was')
    if (replyTo.deletedAt) throw new MessagesError('invalid', 'messages_error_the_message_you_reply_to_was2')
  }
  const recordings = await attachableFiles(d, actorId, c, voiceIds)
  if (recordings.some((f) => !isAudio(f.mime))) throw new MessagesError('invalid', 'messages_error_a_voice_recording_must_be_an')
  const files = await attachableFiles(d, actorId, c, attachmentIds)
  const linked = linkId === null ? null : await linkableFile(d, actorId, linkId)
  const m: Message = {
    id: newId(d),
    conversationId: c.id,
    authorId: actorId,
    body,
    parentId: parent?.id ?? null,
    replyToId: replyTo?.id ?? null,
    createdAt: now(d),
    editedAt: null,
    deletedAt: null,
    call: null,
    sentBy: opts.sentBy ?? null,
  }
  await d.store.insertMessage(m)
  await recordMentions(d, c, m.id, body)
  // Writing in a channel they hid lists it again (a direct message comes back by itself).
  if (c.kind === 'channel') await d.store.show(c.id, actorId)
  // The recording comes first (it is played above the transcript), then the ordinary files.
  const durationOf = new Map(voiceClips.map((v) => [v.fileId, v.durationMs]))
  await d.store.insertAttachments(
    [...recordings, ...files, ...(linked ? [linked] : [])].map(
      (f, position): Attachment => ({
        messageId: m.id,
        fileId: f.id,
        position,
        name: f.name,
        mime: f.mime,
        size: f.size,
        voiceDurationMs: durationOf.get(f.id) ?? null,
        link: f === linked,
      }),
    ),
  )
  // A thread reply leaves the main log's read state alone (the reply is not in it).
  if (!parent) await d.store.setLastRead(c.id, actorId, m.createdAt)
  await d.store.appendEvent({ kind: 'message.created', conversationId: c.id, messageId: m.id, userId: null })
  if (recordings.length > 0) startVoiceSummary(d, m.id)
  const people = await peopleById(d, actorId)
  return {
    message: await messageDto(d, m, people),
    conversation: c,
    parent: parent ? await messageDto(d, parent, people) : null,
  }
}

/** Files the actor uploaded into this conversation's folder (anything else is refused). */
async function attachableFiles(d: MessagesDeps, actorId: string, c: Conversation, ids: string[]): Promise<DriveFileInfo[]> {
  if (ids.length === 0) return []
  const drive = requireDrive(d)
  const folderId = await d.store.driveFolder(c.id)
  const out: DriveFileInfo[] = []
  for (const id of ids) {
    const f = await drive.fileInfo(actorId, id)
    if (!f || folderId === null || f.folderId !== folderId || f.ownerId !== actorId) {
      throw new MessagesError('invalid', 'messages_error_attach_files_by_uploading_them_to')
    }
    out.push(f)
  }
  return out
}

/** A file shared as a link: any Drive file the writer may open (else "not found": its existence never leaks). */
async function linkableFile(d: MessagesDeps, actorId: string, fileId: string): Promise<DriveFileInfo> {
  const f = await requireDrive(d).fileInfo(actorId, fileId)
  if (!f) throw new MessagesError('not_found', 'messages_error_file_not_found')
  return f
}

export type MemberRef = { id: string; name: string }

/** The conversation's members (everyone who may read it; but the sharer) the Drive would not let open the file. */
export async function membersWithoutFileAccess(d: MessagesDeps, c: Conversation, fileId: string, sharerId: string): Promise<MemberRef[]> {
  const drive = requireDrive(d)
  const people = await peopleById(d, sharerId)
  const out: MemberRef[] = []
  // A people list shown to the sharer: hidden people (privacy mode) are left out, names never fall back to an email.
  for (const p of people.view.visiblePeople(await conversationMembers(d, sharerId, c.id))) {
    if (p.id === sharerId) continue
    if (!(await drive.fileInfo(p.id, fileId))) out.push({ id: p.id, name: displayName(people, p.id) })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export type FileLinkAccess = { fileId: string; canOpen: boolean; membersWithoutAccess: MemberRef[] }

/**
 * The Drive files a message shares as links, as the reader sees them: whether they may open each,
 * and — for the sharer only — which members may not (so they can share it with them in the Drive).
 */
export async function fileLinkAccess(d: MessagesDeps, actorId: string, messageId: string): Promise<FileLinkAccess[]> {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m) throw new MessagesError('not_found', 'messages_error_message_not_found')
  const c = await visible(d, actorId, m.conversationId)
  if (m.deletedAt) return []
  const drive = requireDrive(d)
  const out: FileLinkAccess[] = []
  for (const a of (await d.store.attachmentsFor([m.id])).filter((x) => x.link)) {
    out.push({
      fileId: a.fileId,
      canOpen: (await drive.fileInfo(actorId, a.fileId)) !== null,
      membersWithoutAccess: actorId === m.authorId ? await membersWithoutFileAccess(d, c, a.fileId, actorId) : [],
    })
  }
  return out
}

export type MessageFile = { fileId: string; name: string; size: number; canOpen: boolean }

/**
 * A message's files (uploaded and linked; not its voice recording) as the reader sees
 * them, for "Download all" (wish 6d0f6655): only to people who may see the conversation;
 * `canOpen` is the Drive's own view check for each file, as the reader.
 */
export async function messageFiles(
  d: MessagesDeps,
  actorId: string,
  messageId: string,
): Promise<{ conversationId: string; files: MessageFile[] }> {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m) throw new MessagesError('not_found', 'messages_error_message_not_found')
  await visible(d, actorId, m.conversationId)
  if (m.deletedAt) return { conversationId: m.conversationId, files: [] }
  const drive = requireDrive(d)
  const files: MessageFile[] = []
  for (const a of (await d.store.attachmentsFor([m.id])).filter((x) => x.voiceDurationMs === null)) {
    files.push({ fileId: a.fileId, name: a.name, size: a.size, canOpen: (await drive.fileInfo(actorId, a.fileId)) !== null })
  }
  return { conversationId: m.conversationId, files }
}

/** A message file's bytes, read AS the person (the Drive's view check applies). */
export async function readMessageFile(d: MessagesDeps, actorId: string, fileId: string): Promise<Uint8Array> {
  const file = await requireDrive(d).read(actorId, fileId)
  if (!file) throw new MessagesError('not_found', 'messages_error_file_not_found')
  return file.bytes
}

function requireDrive(d: MessagesDeps): AttachmentPort {
  if (!d.drive) throw new Error('messages: attachments need the Drive port (deps.drive), none is wired')
  return d.drive
}

function requireImages(d: MessagesDeps): ChatImagePort {
  if (!d.images) throw new Error('messages: attachments need the chat-image port (deps.images), none is wired')
  return d.images
}

/** "Messages / #general" (or "Messages / DM · Bea, Carl"): the conversation's Drive folder, created on first use. */
export async function conversationFolder(d: MessagesDeps, actorId: string, c: Conversation): Promise<string> {
  const existing = await d.store.driveFolder(c.id)
  if (existing) return existing
  const drive = requireDrive(d)
  let root = await d.store.driveFolder('root')
  if (!root) root = await d.store.claimDriveFolder('root', await drive.createSystemFolder(null, 'Messages'))
  let name = `#${c.name}`
  let grants: GrantInput[]
  if (c.kind === 'dm') {
    const memberIds = await d.store.memberIds(c.id)
    // The members' names as the creator is shown them: a hidden person (privacy mode) is never written into the Drive.
    const people = await peopleById(d, actorId)
    name = `DM · ${memberIds.map((u) => displayName(people, u)).sort().join(', ')}`.slice(0, 200)
    grants = memberIds.map((userId) => ({ subject: { kind: 'user', userId }, level: 'edit' }))
  } else {
    // The channel's access, mirrored: the same subjects at the same levels.
    grants = (await d.access.listGrants(actorId, 'channel', c.id)).map((g) => ({ subject: g.subject, level: g.level }))
  }
  const folderId = await drive.createSystemFolder(root, name)
  await drive.initFolderGrants(actorId, folderId, grants)
  const winner = await d.store.claimDriveFolder(c.id, folderId)
  if (winner !== folderId) console.warn('[messages] concurrent first attachment: an empty folder was left unused', { folderId, winner })
  return winner
}

export type UploadedAttachment = AttachmentDto

/** Uploads files into the conversation's Drive folder (the Drive's size limit applies per file; images are capped and compressed first). */
export async function uploadAttachments(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
  files: Array<{ name: string; bytes: Uint8Array; mime: string | null }>,
): Promise<{ uploaded: UploadedAttachment[]; errors: string[] }> {
  const c = await visible(d, actorId, conversationId, 'edit')
  if (files.length === 0) throw new MessagesError('invalid', 'messages_error_choose_at_least_one_file')
  if (files.length > MAX_ATTACHMENTS) throw new MessagesError('invalid', 'messages_error_attach_at_most_files_at_once', { maxAttachments: MAX_ATTACHMENTS })
  const drive = requireDrive(d)
  const images = requireImages(d)
  const folderId = await conversationFolder(d, actorId, c)
  const uploaded: UploadedAttachment[] = []
  const errors: string[] = []
  for (const raw of files) {
    // Chat images: capped, then shrunk (long edge, WebP q90 / lossless with transparency) — wish bda5c6b4.
    if (isCompressibleChatImage(raw.mime) && raw.bytes.byteLength > MAX_CHAT_IMAGE_UPLOAD_BYTES) {
      errors.push(chatImageTooLargeMessage(raw.name, raw.bytes.byteLength))
      continue
    }
    let f: typeof raw
    try {
      f = await images.compress(raw)
    } catch (err) {
      errors.push(`“${raw.name}” is not a readable image (${err instanceof Error ? err.message : String(err)}).`)
      continue
    }
    const r = await drive.upload(actorId, folderId, f)
    if (r.ok) uploaded.push({ fileId: r.file.id, name: r.file.name, mime: r.file.mime, size: r.file.size, image: isInlineImage(r.file.mime), link: false })
    else errors.push(r.error)
  }
  return { uploaded, errors }
}

/**
 * A voice message's recording, for playback: only to people who may see the conversation
 * (anyone else gets "not found", like the message itself), only a live message's own
 * recording, and read from the Drive AS the person, so the folder's access holds as well.
 */
export async function readVoiceClip(
  d: MessagesDeps,
  actorId: string,
  messageId: string,
  fileId: string,
): Promise<{ mime: string; bytes: Uint8Array }> {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m || m.deletedAt) throw new MessagesError('not_found', 'messages_error_voice_message_not_found')
  await visible(d, actorId, m.conversationId)
  const clip = (await d.store.attachmentsFor([m.id])).find((a) => a.fileId === fileId && a.voiceDurationMs !== null)
  if (!clip) throw new MessagesError('not_found', 'messages_error_voice_message_not_found')
  const file = await requireDrive(d).read(actorId, clip.fileId)
  if (!file) throw new MessagesError('not_found', 'messages_error_voice_message_not_found')
  return { mime: clip.mime, bytes: file.bytes }
}


/** One page, oldest first; `beforeId` pages further back ("load earlier"). */
export async function listMessages(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
  opts: { beforeId?: string | null; limit?: number } = {},
): Promise<MessagePage> {
  return messagePage(d, actorId, await visible(d, actorId, conversationId), opts)
}

/** A page of `c` — callers have already decided the reader (`readerId`; null: no person, a company-wide read) may see it. */
export async function messagePage(
  d: MessagesDeps,
  readerId: string | null,
  c: Conversation,
  opts: { beforeId?: string | null; limit?: number } = {},
): Promise<MessagePage> {
  const limit = Math.min(Math.max(opts.limit ?? PAGE_SIZE, 1), 200)
  let before: Message | null = null
  if (opts.beforeId) {
    before = isId(opts.beforeId) ? await d.store.getMessage(opts.beforeId) : null
    if (!before || before.conversationId !== c.id) throw new MessagesError('invalid', 'messages_error_unknown_cursor')
  }
  if (before && before.parentId !== null) throw new MessagesError('invalid', 'messages_error_unknown_cursor')
  const since = readerId === null ? null : await d.store.clearedAt(c.id, readerId)
  const rows = await d.store.listMessagesBefore(c.id, before, limit + 1, since)
  return {
    hasMore: rows.length > limit,
    messages: await messageDtos(d, rows.slice(0, limit).reverse(), await peopleById(d, readerId), since),
  }
}

/** A thread: its first message and every reply, oldest first. */
export async function listThread(
  d: MessagesDeps,
  actorId: string,
  parentId: string,
): Promise<{ parent: MessageDto; replies: MessageDto[] }> {
  const parent = isId(parentId) ? await d.store.getMessage(parentId) : null
  if (!parent || parent.parentId !== null) throw new MessagesError('not_found', 'messages_error_message_not_found')
  await visible(d, actorId, parent.conversationId)
  const since = await d.store.clearedAt(parent.conversationId, actorId)
  const later = (m: Message) => since === null || m.createdAt.getTime() > since.getTime()
  const shown = (await d.store.listReplies(parent.id)).filter(later)
  // A thread from before the person deleted the chat: only when it went on after, and only what came after (its first message says what it is about).
  if (!later(parent) && !shown.some((m) => m.deletedAt === null)) throw new MessagesError('not_found', 'messages_error_message_not_found')
  const people = await peopleById(d, actorId)
  const [p, ...replies] = await messageDtos(d, [parent, ...shown], people, since)
  return { parent: p, replies }
}

/** Toggles the actor's reaction; returns the message as the actor now sees it. */
export async function toggleReaction(d: MessagesDeps, actorId: string, messageId: string, emoji: string): Promise<MessageDto> {
  if (!isSingleEmoji(emoji)) throw new MessagesError('invalid', 'messages_error_a_reaction_is_one_emoji')
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m || m.deletedAt) throw new MessagesError('not_found', 'messages_error_message_not_found')
  await visible(d, actorId, m.conversationId, 'edit')
  await d.store.toggleReaction(m.id, actorId, emoji, now(d))
  await d.store.appendEvent({ kind: 'message.reacted', conversationId: m.conversationId, messageId: m.id, userId: actorId })
  return messageDto(d, m, await peopleById(d, actorId))
}

/**
 * Who is in a conversation as the actor is shown it (the header's member count and avatars, the @
 * suggestions, messages.members): conversationMembers through privacy mode (presentPeople).
 */
export async function shownConversationMembers(d: MessagesDeps, actorId: string, conversationId: string): Promise<ShownPerson[]> {
  const [members, view] = await Promise.all([conversationMembers(d, actorId, conversationId), d.privacy.forViewer(actorId)])
  return presentPeople(view, members)
}

/**
 * Who is in a conversation (raw: who may act, call members; people see shownConversationMembers): a DM's
 * participants; for a channel, every member who may read it (a public
 * channel = everyone; a private one = its people and groups, plus owner/admin).
 * Each carries `handle`, the @token that reaches them (the composer's @
 * suggestions insert it; an agent writes it the same way).
 */
export async function conversationMembers(
  d: MessagesDeps,
  actorId: string,
  conversationId: string,
): Promise<Array<Person & { handle: string }>> {
  const c = await visible(d, actorId, conversationId)
  const people = await d.directory.listPeople()
  const withHandle = (p: Person) => ({ ...p, handle: mentionHandleOf(p) })
  if (c.kind === 'dm') {
    const ids = new Set(await d.store.memberIds(c.id))
    return people.filter((p) => ids.has(p.id)).map(withHandle)
  }
  const out: Array<Person & { handle: string }> = []
  for (const p of people) if (await canUse(d, p.id, c, 'view')) out.push(withHandle(p))
  return out
}

/**
 * Marks the conversation read. `clearPushes`: a new-message push reached the person's devices
 * since their last read, so the caller tells every device to close it and update the badge
 * (wish 0c009f9c: read on one device, gone on all — notify.ts clearReadNotifications).
 */
export async function markRead(d: MessagesDeps, actorId: string, conversationId: string): Promise<{ clearPushes: boolean }> {
  const c = await visible(d, actorId, conversationId)
  const [lastRead, pushed] = await Promise.all([d.store.lastReadAt(c.id, actorId), d.store.pushedAt(c.id, actorId)])
  await d.store.setLastRead(c.id, actorId, now(d))
  await d.store.appendEvent({ kind: 'conversation.read', conversationId: c.id, messageId: null, userId: actorId })
  return { clearPushes: pushed !== null && (lastRead === null || pushed.getTime() > lastRead.getTime()) }
}

export async function setViewing(d: MessagesDeps, actorId: string, conversationId: string | null): Promise<void> {
  if (conversationId) await visible(d, actorId, conversationId)
  await d.store.setViewing(actorId, conversationId, now(d))
}

async function ownMessage(d: MessagesDeps, actorId: string, messageId: string): Promise<Message> {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m || m.deletedAt) throw new MessagesError('not_found', 'messages_error_message_not_found')
  await visible(d, actorId, m.conversationId)
  if (m.authorId !== actorId) throw new MessagesError('forbidden', 'messages_error_you_can_only_change_your_own')
  return m
}

/** Who a channel message names, for the bell (message_mentions); a DM records none. */
async function recordMentions(d: MessagesDeps, c: Conversation, messageId: string, body: string): Promise<void> {
  if (c.kind !== 'channel') return
  await d.store.setMentions(messageId, mentionedIds(body, await d.directory.listPeople()))
}

export async function editMessage(d: MessagesDeps, actorId: string, messageId: string, rawBody: string) {
  const m = await ownMessage(d, actorId, messageId)
  if (m.call) throw new MessagesError('invalid', 'messages_error_a_call_line_cannot_be_edited')
  const files = await d.store.attachmentsFor([m.id])
  const hasFiles = files.length > 0
  const body = hasFiles && rawBody.trim() === '' ? '' : normalizeBody(rawBody)
  await d.store.updateMessage(m.id, { body, editedAt: now(d) })
  const c = await d.store.getConversation(m.conversationId)
  if (c) await recordMentions(d, c, m.id, body)
  await d.store.appendEvent({ kind: 'message.edited', conversationId: m.conversationId, messageId: m.id, userId: null })
  // The old summary went with the old text.
  if (files.some((f) => f.voiceDurationMs !== null)) startVoiceSummary(d, m.id)
}

/** Whether the actor may delete this message: their own, or (owner/admin) anyone's in a channel. */
export async function canDelete(d: MessagesDeps, actorId: string, m: Message, c: Conversation): Promise<boolean> {
  if (m.authorId === actorId) return true
  return c.kind === 'channel' && isModerator(await d.directory.role(actorId))
}

const isModerator = (role: string | null) => role === 'owner' || role === 'admin'

/**
 * Deletes a message: the author's own anywhere; an owner/admin may delete any
 * message in a channel (moderation, audited as messages.message_moderated).
 * DMs are never moderated — only their authors delete there.
 */
export async function deleteMessage(d: MessagesDeps, actorId: string, messageId: string) {
  const m = isId(messageId) ? await d.store.getMessage(messageId) : null
  if (!m || m.deletedAt) throw new MessagesError('not_found', 'messages_error_message_not_found')
  const c = await visible(d, actorId, m.conversationId)
  if (!(await canDelete(d, actorId, m, c))) throw new MessagesError('forbidden', 'messages_error_you_can_only_delete_your_own')
  const moderated = m.authorId !== actorId
  const audit = d.audit
  if (moderated && !audit) {
    throw new Error('messages: moderation deletes need the audit sink (deps.audit), none is wired')
  }
  await d.store.updateMessage(m.id, { deletedAt: now(d) })
  if (moderated && audit) {
    await audit({
      type: 'messages.message_moderated',
      principalId: actorId,
      payload: { conversationId: c.id, channel: c.name, messageId: m.id, authorId: m.authorId },
    })
  }
  await d.store.appendEvent({ kind: 'message.deleted', conversationId: m.conversationId, messageId: m.id, userId: null })
}

export type CallLineInput = {
  conversationId: string
  /** Who started the call (the line shows them as its author). */
  authorId: string
  call: CallSummary
}

/**
 * A call line (plan/video-calls.md §2): Calls tells the composition root a
 * DM/channel call ended; this posts one top-level message carrying the
 * structured outcome (empty body). Trusted caller, so no access check — the
 * call itself was only possible for the conversation's members. Once per
 * call: a second post returns null and changes nothing.
 */
export async function postCallLine(d: MessagesDeps, input: CallLineInput): Promise<MessageDto | null> {
  const { callId, outcome, durationSeconds } = input.call
  if (!isId(callId)) throw new MessagesError('invalid', 'messages_error_a_call_line_needs_the_call')
  if (!(CALL_OUTCOMES as readonly string[]).includes(outcome)) throw new MessagesError('invalid', 'messages_error_unknown_call_outcome', { outcome: String(outcome) })
  if (outcome === 'ended') {
    if (durationSeconds === null || !Number.isInteger(durationSeconds) || durationSeconds < 0) {
      throw new MessagesError('invalid', 'messages_error_an_answered_call_line_needs_its')
    }
  } else if (durationSeconds !== null) {
    throw new MessagesError('invalid', 'messages_error_a_call_has_no_duration', { outcome })
  }
  const c = isId(input.conversationId) ? await d.store.getConversation(input.conversationId) : null
  if (!c) throw new MessagesError('not_found', 'messages_error_conversation_not_found')
  const m: Message & { call: CallSummary } = {
    id: newId(d),
    conversationId: c.id,
    authorId: input.authorId,
    body: '',
    parentId: null,
    replyToId: null,
    createdAt: now(d),
    editedAt: null,
    deletedAt: null,
    call: { callId, outcome, durationSeconds },
  }
  if (!(await d.store.insertCallLine(m))) return null
  await d.store.appendEvent({ kind: 'message.created', conversationId: c.id, messageId: m.id, userId: null })
  // As the call's author is shown it (the caller acts for them).
  return messageDto(d, m, await peopleById(d, input.authorId))
}
