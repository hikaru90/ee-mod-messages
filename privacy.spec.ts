import { describe, expect, it, vi } from 'vitest'
import { PresenceTracker, type ToolContext } from 'eigen-sdk/official'
import { presenceFor, presenceStreamFor, reportPresence, type PresenceFrame, type WhereDrivePort } from './presence'
import { callContextsFromMessages } from './ports'
import { mentionsOf } from './mentions'
import { HIDDEN_PERSON, UNNAMED_PERSON } from './memory-store'
import {
  conversationFolder,
  createChannel,
  hiddenPeople,
  listConversations,
  listMessages,
  listThread,
  MessagesError,
  openDm,
  postMessage,
  presentPeople,
  shownConversationMembers,
  toggleReaction,
} from './service'
import { addCoworker, bindMessagesTestContext, depthFixture, fixture, NO_COWORKERS } from './test-fixtures'
import { createMessagesTools } from './tools'

/**
 * Privacy mode (core phase-privacy-mode.md): with it on, no member email reaches a person through
 * Messages and a hidden person (a human not on the admin's shown list; never a co-worker, never the
 * viewer) is left out of people lists and reads "Hidden person", without a picture, on content.
 * Internals (mention resolution, pushes) keep the real people. Off: exactly as before.
 */

const person = (id: string, kind: 'human' | 'agent' = 'human'): ToolContext => ({
  principal: { id, kind, roles: [kind === 'human' ? 'member' : 'agent'] },
  requestId: 'r1',
})

/** Owner, Bea, Carl and the co-worker Nova; Carl has a picture. Privacy mode on, only the owner shown. */
function onFixture() {
  const f = fixture()
  addCoworker(f, { id: 'nova', slug: 'nova', name: 'Nova' })
  f.directory.people.find((p) => p.id === 'carl')!.image = '/people/carl.png'
  f.privacy.on = true
  f.privacy.shownUserIds = ['owner']
  return f
}

const noDrive: WhereDrivePort = { itemName: async () => null }

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (err) {
    if (err instanceof MessagesError) return err.code
    throw err
  }
  return 'ok'
}

describe('privacy mode off: Messages shows people as before', () => {
  it('people lists keep every member and their email; names fall back to the email', async () => {
    const f = fixture()
    f.directory.people.push({ id: 'dana', name: ' ', email: 'dana@co.test', kind: 'human' })
    const shown = presentPeople(await f.privacy.forViewer('bea'), await f.directory.listPeople())
    expect(shown.map((p) => [p.id, p.email, p.handle])).toEqual([
      ['owner', 'olga@co.test', 'olga'],
      ['bea', 'bea@co.test', 'bea'],
      ['carl', 'carl@co.test', 'carl'],
      ['dana', 'dana@co.test', 'dana'],
    ])
    expect(hiddenPeople(await f.privacy.forViewer('bea'), await f.directory.listPeople())).toEqual([])
    const dm = await openDm(f.deps, 'bea', ['dana'])
    expect(dm.title).toBe('dana@co.test')
    const { message } = await postMessage(f.deps, 'dana', dm.id, 'hi')
    expect(message.authorName).toBe('dana@co.test')
  })

  it('messages.members lists emails and handles', async () => {
    const f = fixture()
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    const tools = Object.fromEntries(createMessagesTools({ deps: async () => f.deps }).map((t) => [t.name, t]))
    const out = (await tools['messages.members'].handler(person('bea'), { conversation_id: ch.id })) as {
      members: Array<{ id: string; email: string | null; handle: string }>
    }
    expect(out.members.map((m) => [m.id, m.email, m.handle])).toEqual([
      ['owner', 'olga@co.test', 'olga'],
      ['bea', 'bea@co.test', 'bea'],
      ['carl', 'carl@co.test', 'carl'],
    ])
  })
})

describe('privacy mode on: people lists', () => {
  it('leave hidden people out and withhold every email; the viewer and co-workers stay, with their handles', async () => {
    const f = onFixture()
    const shown = presentPeople(await f.privacy.forViewer('bea'), await f.directory.listPeople())
    expect(shown.map((p) => [p.id, p.name, p.email, p.handle])).toEqual([
      ['owner', 'Olga Owner', null, 'olga'],
      ['bea', 'Bea Member', null, 'bea'],
      ['nova', 'Nova', null, 'nova'],
    ])
  })

  it('a shown person without a name reads as "Unnamed person", never as their address', async () => {
    const f = onFixture()
    f.directory.people.push({ id: 'dana', name: '', email: 'dana@co.test', kind: 'human' })
    f.privacy.shownUserIds.push('dana')
    const shown = presentPeople(await f.privacy.forViewer('bea'), await f.directory.listPeople())
    expect(shown.find((p) => p.id === 'dana')).toMatchObject({ name: UNNAMED_PERSON, email: null })
  })

  it('the page names the hidden people it meets on content "Hidden person", without a picture', async () => {
    const f = onFixture()
    expect(hiddenPeople(await f.privacy.forViewer('bea'), await f.directory.listPeople())).toEqual([
      { id: 'carl', name: HIDDEN_PERSON, image: null, kind: 'human' },
    ])
  })

  it('messages.members and the header list drop hidden people and every email', async () => {
    const f = onFixture()
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    const tools = Object.fromEntries(createMessagesTools({ deps: async () => f.deps }).map((t) => [t.name, t]))
    const out = (await tools['messages.members'].handler(person('bea'), { conversation_id: ch.id })) as {
      members: Array<{ id: string; email: string | null; handle: string }>
    }
    expect(out.members.map((m) => [m.id, m.email, m.handle])).toEqual([
      ['owner', null, 'olga'],
      ['bea', null, 'bea'],
      ['nova', null, 'nova'],
    ])
    // To Carl, Bea is the hidden one; he sees himself.
    expect((await shownConversationMembers(f.deps, 'carl', ch.id)).map((m) => m.id)).toEqual(['owner', 'carl', 'nova'])
  })

  it('GET /api/messages/people (pickers, the shell presence stack) answers the people as shown', async () => {
    const f = onFixture()
    vi.doMock('./live', () => ({ messagesDeps: async () => f.deps }))
    bindMessagesTestContext()
    const { GET } = await import('./routes/api/messages/people/+server')
    const res = await GET({ locals: { user: { id: 'bea' } } } as never)
    const body = (await res.json()) as { people: Array<{ id: string; email: string | null }> }
    expect(body.people.map((p) => [p.id, p.email])).toEqual([
      ['owner', null],
      ['bea', null],
      ['nova', null],
    ])
    vi.doUnmock('./live')
  })

  it('presence leaves hidden people out; asked for by id, a hidden person is not found', async () => {
    const f = onFixture()
    const tracker = new PresenceTracker(() => new Date(Date.UTC(2026, 11, 14, 9, 0, 0)))
    tracker.setShareWhereOff([])
    const all = await presenceFor(f.deps, tracker, noDrive, NO_COWORKERS, 'bea')
    expect(all.people.map((p) => p.userId)).toEqual(['owner', 'bea', 'nova'])
    expect(await code(presenceFor(f.deps, tracker, noDrive, NO_COWORKERS, 'bea', 'carl'))).toBe('not_found')
    // Carl sees himself.
    expect((await presenceFor(f.deps, tracker, noDrive, NO_COWORKERS, 'carl')).people.map((p) => p.userId)).toContain('carl')
  })

  it('the presence feed never carries a hidden person, in the snapshot or after', async () => {
    const f = onFixture()
    const tracker = new PresenceTracker(() => new Date(Date.UTC(2026, 11, 14, 9, 0, 0)))
    tracker.setShareWhereOff([])
    const frames: PresenceFrame[] = []
    const stop = await (await presenceStreamFor(f.deps, async () => tracker, 'bea', NO_COWORKERS, noDrive))!.start((x) => frames.push(x))
    await reportPresence(f.deps, tracker, 'carl', { clientId: 'tab-0123456789abcdef', state: 'active', where: { area: 'messages', path: '/messages', item: null } })
    await reportPresence(f.deps, tracker, 'owner', { clientId: 'tab-0123456789abcdef', state: 'active', where: { area: 'messages', path: '/messages', item: null } })
    await new Promise((r) => setTimeout(r, 0))
    stop()
    expect(frames[0].people.map((p) => p.userId)).toEqual(['owner', 'bea', 'nova'])
    expect(frames.flatMap((x) => x.people.map((p) => p.userId))).not.toContain('carl')
    expect(frames.at(-1)?.people.map((p) => p.userId)).toEqual(['owner'])
  })
})

describe('privacy mode on: names on content', () => {
  it('a hidden author reads "Hidden person" without a picture; to themself they are who they are', async () => {
    const f = onFixture()
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    await postMessage(f.deps, 'carl', ch.id, 'from carl')
    const [toBea] = (await listMessages(f.deps, 'bea', ch.id)).messages
    expect(toBea).toMatchObject({ authorId: 'carl', authorName: HIDDEN_PERSON, authorImage: null })
    const [toCarl] = (await listMessages(f.deps, 'carl', ch.id)).messages
    expect(toCarl).toMatchObject({ authorName: 'Carl Member', authorImage: '/people/carl.png' })
    const [toOwner] = (await listMessages(f.deps, 'owner', ch.id)).messages
    expect(toOwner.authorName).toBe(HIDDEN_PERSON)
  })

  it('reactions, quotes and thread replies name a hidden person the same way', async () => {
    const f = onFixture()
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    const { message: root } = await postMessage(f.deps, 'carl', ch.id, 'root')
    await toggleReaction(f.deps, 'carl', root.id, '👍')
    await postMessage(f.deps, 'bea', ch.id, 'quoting', { replyToId: root.id })
    await postMessage(f.deps, 'carl', ch.id, 'in thread', { parentId: root.id })
    const page = await listMessages(f.deps, 'bea', ch.id)
    expect(page.messages[0].reactions).toEqual([expect.objectContaining({ emoji: '👍', names: [HIDDEN_PERSON] })])
    expect(page.messages[1].replyTo).toMatchObject({ authorId: 'carl', authorName: HIDDEN_PERSON })
    const thread = await listThread(f.deps, 'bea', root.id)
    expect(thread.replies.map((r) => r.authorName)).toEqual([HIDDEN_PERSON])
  })

  it('a DM with a hidden person is titled "Hidden person"; the hidden person sees a shown partner by name', async () => {
    const f = onFixture()
    const dm = await openDm(f.deps, 'owner', ['carl'])
    expect(dm.title).toBe(HIDDEN_PERSON)
    expect((await listConversations(f.deps, 'carl')).find((c) => c.id === dm.id)?.title).toBe('Olga Owner')
  })

  it('an AI co-worker is never hidden', async () => {
    const f = onFixture()
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    await postMessage(f.deps, 'nova', ch.id, 'hello')
    expect((await listMessages(f.deps, 'bea', ch.id)).messages[0].authorName).toBe('Nova')
  })

  it('a company-wide read (no viewer) hides every person not shown', async () => {
    const f = onFixture()
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    await postMessage(f.deps, 'bea', ch.id, 'from bea')
    await postMessage(f.deps, 'owner', ch.id, 'from olga')
    const tools = Object.fromEntries(createMessagesTools({ deps: async () => f.deps }).map((t) => [t.name, t]))
    const read = (await tools['messages.read'].handler(person('agent-1', 'agent'), { channel: '#general' })) as {
      messages: Array<{ authorName: string }>
    }
    expect(read.messages.map((m) => m.authorName)).toEqual([HIDDEN_PERSON, 'Olga Owner'])
  })

  it('a mention names a hidden author "Hidden person" to the person mentioned', async () => {
    const f = onFixture()
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    await postMessage(f.deps, 'carl', ch.id, 'ping @bea')
    expect((await mentionsOf(f.deps, 'bea'))[0].author).toEqual({ id: 'carl', name: HIDDEN_PERSON })
  })

  it('a call in a DM is titled with the people as the caller is shown them', async () => {
    const f = onFixture()
    const dm = await openDm(f.deps, 'bea', ['carl'])
    const calls = callContextsFromMessages(async () => f.deps)
    expect(await calls.open('bea', 'dm', dm.id)).toEqual({ title: `Bea Member, ${HIDDEN_PERSON}`, memberIds: ['bea', 'carl'] })
  })

  it('the DM folder in the Drive never carries a hidden person’s name', async () => {
    const f = depthFixture()
    f.privacy.on = true
    f.privacy.shownUserIds = ['owner']
    const dm = await openDm(f.deps, 'bea', ['carl'])
    const folderId = await conversationFolder(f.deps, 'bea', (await f.store.getConversation(dm.id))!)
    expect(f.drive.folders.find((x) => x.id === folderId)?.name).toBe(`DM · Bea Member, ${HIDDEN_PERSON}`)
  })
})

describe('privacy mode on: internals keep the real people', () => {
  it('an @mention of a hidden person still reaches them', async () => {
    const f = onFixture()
    const ch = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    const { message } = await postMessage(f.deps, 'bea', ch.id, 'ping @carl')
    expect(f.store.mentions.get(message.id)).toEqual(['carl'])
  })

  it('a DM with a hidden person can still be opened by id', async () => {
    const f = onFixture()
    const dm = await openDm(f.deps, 'bea', ['carl'])
    expect(dm.memberIds).toEqual(['bea', 'carl'])
  })
})
