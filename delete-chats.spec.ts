import { describe, expect, it } from 'vitest'
import type { ToolContext, ToolDescriptor } from 'eigen-sdk/official'
import { parseNotice } from './db-store'
import { encodeRemovedFrame, MessagesHub, messagesStreamResponse } from './hub'
import { MESSAGES_GATED_TOOLS } from './manifest'
import { messagesChat } from './ports'
import { searchMessages } from './search'
import {
  createChannel,
  deleteConversation,
  editMessage,
  hiddenChannels,
  hideConversation,
  listConversations,
  listMessages,
  listThread,
  openDm,
  postMessage,
  showConversation,
} from './service'
import { depthFixture } from './test-fixtures'
import { createMessagesTools } from './tools'

/** Deleting chats (wish 6fe38055): a direct message for oneself, a channel hidden, a group for everyone. */

const titles = async (f: ReturnType<typeof depthFixture>, userId: string) => (await listConversations(f.deps, userId)).map((c) => c.title)
const bodies = async (f: ReturnType<typeof depthFixture>, userId: string, id: string) => (await listMessages(f.deps, userId, id)).messages.map((m) => m.body)

describe('deleting a direct message for oneself', () => {
  it('leaves my list and my history only; the next message brings it back with what came after', async () => {
    const f = depthFixture()
    const dm = await openDm(f.deps, 'bea', ['carl'])
    await postMessage(f.deps, 'carl', dm.id, 'old')
    await hideConversation(f.deps, 'bea', dm.id)
    expect(await titles(f, 'bea')).toEqual([])
    expect(await titles(f, 'carl')).toEqual(['Bea Member'])
    expect(await bodies(f, 'bea', dm.id)).toEqual([])
    expect(await bodies(f, 'carl', dm.id)).toEqual(['old'])
    expect((await messagesChat(async () => f.deps).unreadSeed('bea')).byConversation).toEqual({})

    await postMessage(f.deps, 'carl', dm.id, 'new')
    expect((await listConversations(f.deps, 'bea')).map((c) => [c.title, c.unread])).toEqual([['Carl Member', 1]])
    expect(await bodies(f, 'bea', dm.id)).toEqual(['new'])
    expect(await bodies(f, 'carl', dm.id)).toEqual(['old', 'new'])
  })

  it('works for a chat whose other person left the company', async () => {
    const f = depthFixture()
    const dm = await openDm(f.deps, 'bea', ['carl'])
    f.directory.people = f.directory.people.filter((p) => p.id !== 'carl')
    expect(await titles(f, 'bea')).toEqual(['Former member'])
    await hideConversation(f.deps, 'bea', dm.id)
    expect(await titles(f, 'bea')).toEqual([])
  })

  it('opening it again with New message lists it again; what was deleted stays gone', async () => {
    const f = depthFixture()
    const dm = await openDm(f.deps, 'bea', ['carl'])
    await postMessage(f.deps, 'bea', dm.id, 'old')
    await hideConversation(f.deps, 'bea', dm.id)
    await openDm(f.deps, 'bea', ['carl'])
    expect(await titles(f, 'bea')).toEqual(['Carl Member'])
    expect(await bodies(f, 'bea', dm.id)).toEqual([])
  })

  it('an old thread that goes on is reachable by its first message, with the later replies only', async () => {
    const f = depthFixture()
    const dm = await openDm(f.deps, 'bea', ['carl'])
    const root = (await postMessage(f.deps, 'bea', dm.id, 'root')).message
    const quiet = (await postMessage(f.deps, 'bea', dm.id, 'quiet')).message
    await postMessage(f.deps, 'carl', dm.id, 'old reply', { parentId: root.id })
    await hideConversation(f.deps, 'bea', dm.id)
    await expect(listThread(f.deps, 'bea', root.id)).rejects.toThrow('message not found')
    await postMessage(f.deps, 'carl', dm.id, 'late reply', { parentId: root.id })
    expect((await listMessages(f.deps, 'bea', dm.id)).messages.map((m) => [m.body, m.replyCount])).toEqual([['root', 1]])
    expect((await listThread(f.deps, 'bea', root.id)).replies.map((m) => m.body)).toEqual(['late reply'])
    await expect(listThread(f.deps, 'bea', quiet.id)).rejects.toThrow('message not found')
    expect((await listThread(f.deps, 'carl', root.id)).replies).toHaveLength(2)
  })

  it('search finds nothing of what was deleted', async () => {
    const f = depthFixture()
    f.deps.search = { embed: async (_u, texts) => texts.map(() => [1, 0]) }
    const dm = await openDm(f.deps, 'bea', ['carl'])
    await postMessage(f.deps, 'carl', dm.id, 'invoice one')
    await hideConversation(f.deps, 'bea', dm.id)
    await postMessage(f.deps, 'carl', dm.id, 'invoice two')
    const hits = async (u: string) => (await searchMessages(f.deps, u, dm.id, 'invoice')).hits.map((h) => h.message.body)
    expect(await hits('bea')).toEqual(['invoice two'])
    expect((await hits('carl')).sort()).toEqual(['invoice one', 'invoice two'])
  })
})

describe('hiding a channel', () => {
  it('keeps it out of my list and quiet until someone mentions me', async () => {
    const f = depthFixture()
    const c = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    const hub = new MessagesHub(f.deps)
    await hideConversation(f.deps, 'bea', c.id)
    expect((await hiddenChannels(f.deps, 'bea')).map((h) => h.title)).toEqual(['general'])
    await postMessage(f.deps, 'owner', c.id, 'lunch?')
    expect(await titles(f, 'bea')).toEqual([])
    expect(await hub.frameFor(f.store.events.at(-1)!, 'bea')).toBeNull()
    expect(await hub.frameFor(f.store.events.at(-1)!, 'carl')).not.toBeNull()

    await postMessage(f.deps, 'owner', c.id, '@bea lunch?')
    expect((await listConversations(f.deps, 'bea')).map((x) => x.title)).toEqual(['general'])
    expect(await hub.frameFor(f.store.events.at(-1)!, 'bea')).not.toBeNull()
    expect(await bodies(f, 'bea', c.id)).toEqual(['lunch?', '@bea lunch?'])
    expect(await hiddenChannels(f.deps, 'bea')).toEqual([])
  })

  it('comes back when I show it or write in it', async () => {
    const f = depthFixture()
    const c = await createChannel(f.deps, 'owner', { name: 'general', private: false })
    await hideConversation(f.deps, 'bea', c.id)
    await showConversation(f.deps, 'bea', c.id)
    expect(await titles(f, 'bea')).toEqual(['general'])
    await hideConversation(f.deps, 'bea', c.id)
    await postMessage(f.deps, 'bea', c.id, 'hi')
    expect(await titles(f, 'bea')).toEqual(['general'])
  })

  it('a private channel I lost access to is not offered', async () => {
    const f = depthFixture()
    const c = await createChannel(f.deps, 'owner', { name: 'lead', private: true, userIds: ['bea'] })
    await hideConversation(f.deps, 'bea', c.id)
    await f.access.setGrants('owner', 'channel', c.id, [{ subject: { kind: 'user', userId: 'owner' }, level: 'manage' }])
    expect(await hiddenChannels(f.deps, 'bea')).toEqual([])
  })
})

describe('deleting for everyone', () => {
  it('a group chat: its creator, audited, gone for all with its messages', async () => {
    const f = depthFixture()
    const g = await openDm(f.deps, 'bea', ['carl', 'owner'])
    const m = (await postMessage(f.deps, 'carl', g.id, 'party')).message
    expect((await listConversations(f.deps, 'bea'))[0].deletable).toBe(true)
    expect((await listConversations(f.deps, 'carl'))[0].deletable).toBe(false)
    await expect(deleteConversation(f.deps, 'carl', g.id)).rejects.toMatchObject({ code: 'forbidden' })
    await deleteConversation(f.deps, 'bea', g.id)
    expect(f.audits).toEqual([
      { type: 'messages.message_moderated', principalId: 'bea', payload: { deleted: 'conversation', conversationId: g.id, kind: 'dm', channel: null, createdBy: 'bea' } },
    ])
    for (const u of ['bea', 'carl', 'owner']) expect(await titles(f, u)).toEqual([])
    await expect(editMessage(f.deps, 'carl', m.id, 'x')).rejects.toThrow('message not found')
    // The same people can start over.
    expect((await openDm(f.deps, 'carl', ['bea', 'owner'])).id).not.toBe(g.id)
  })

  it('a channel: an admin too, not another member; its name is free again', async () => {
    const f = depthFixture()
    const c = await createChannel(f.deps, 'bea', { name: 'old', private: false })
    await expect(deleteConversation(f.deps, 'carl', c.id)).rejects.toThrow('Only the person who started it or an admin can delete it for everyone.')
    await deleteConversation(f.deps, 'owner', c.id)
    await createChannel(f.deps, 'carl', { name: 'old', private: false })
  })

  it('never a chat of two, never one the admin is not in, never unrecorded', async () => {
    const f = depthFixture()
    f.directory.people.push({ id: 'dan', name: 'Dan', email: 'dan@co.test', kind: 'human' })
    const two = await openDm(f.deps, 'bea', ['carl'])
    await expect(deleteConversation(f.deps, 'bea', two.id)).rejects.toMatchObject({ code: 'invalid' })
    const group = await openDm(f.deps, 'bea', ['carl', 'dan'])
    await expect(deleteConversation(f.deps, 'owner', group.id)).rejects.toMatchObject({ code: 'not_found' })
    f.deps.audit = async () => Promise.reject(new Error('audit down'))
    await expect(deleteConversation(f.deps, 'bea', group.id)).rejects.toThrow('audit down')
    expect(await titles(f, 'dan')).toHaveLength(1)
  })
})

describe('telling open pages', () => {
  it('a removal reaches the person who hid it, a deletion everyone, as a read frame with nothing unread', async () => {
    const f = depthFixture()
    const hub = new MessagesHub(f.deps)
    f.store.onRemoved = (r) => hub.dispatchRemoval(r)
    const heard: string[] = []
    for (const u of ['bea', 'carl', 'owner']) hub.subscribeRemovals(u, (id) => heard.push(`${u}:${id}`))
    const g = await openDm(f.deps, 'bea', ['carl', 'owner'])
    await hideConversation(f.deps, 'carl', g.id)
    expect(heard).toEqual([`carl:${g.id}`])
    await deleteConversation(f.deps, 'bea', g.id)
    expect(heard.slice(1)).toEqual([`bea:${g.id}`, `carl:${g.id}`, `owner:${g.id}`])
    expect(encodeRemovedFrame('c1')).toBe('event: read\ndata: {"conversationId":"c1","unread":0,"removed":true}\n\n')
  })

  it('the stream carries it', async () => {
    const f = depthFixture()
    const hub = new MessagesHub(f.deps)
    const stop = new AbortController()
    const reader = messagesStreamResponse(hub, 'bea', null, stop.signal, null, null).body!.getReader()
    await reader.read()
    hub.dispatchRemoval({ conversationId: 'c1', userId: 'bea' })
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(encodeRemovedFrame('c1'))
    stop.abort()
  })

  it('the notify payload is an event id or a removal', () => {
    expect(parseNotice('42')).toEqual({ event: 42 })
    expect(parseNotice('{"removed":"c1","userId":null}')).toEqual({ removal: { conversationId: 'c1', userId: null } })
    expect(parseNotice('nope')).toBeNull()
    expect(parseNotice('{"x":1}')).toBeNull()
  })
})

describe('the tools', () => {
  const ctx = (id: string): ToolContext => ({ principal: { id, kind: 'human', roles: ['member'] }, requestId: 'r' })
  it('hide, list hidden, show and delete; the two that lose something wait on the approval mode', async () => {
    const f = depthFixture()
    const c = await createChannel(f.deps, 'bea', { name: 'general', private: false })
    const tools = Object.fromEntries(createMessagesTools({ deps: async () => f.deps }).map((t) => [t.name, t])) as Record<string, ToolDescriptor>
    const input = { conversation_id: c.id }
    await tools['messages.hide_conversation'].handler(ctx('carl'), input)
    expect(await tools['messages.list_channels'].handler(ctx('carl'), {})).toMatchObject({ conversations: [], hidden: [{ id: c.id, title: 'general' }] })
    expect(await tools['messages.show_conversation'].handler(ctx('carl'), input)).toMatchObject({ conversation: { id: c.id } })
    await expect(tools['messages.delete_conversation'].handler(ctx('carl'), input)).rejects.toThrow()
    await tools['messages.delete_conversation'].handler(ctx('bea'), input)
    expect(await titles(f, 'carl')).toEqual([])
    for (const name of MESSAGES_GATED_TOOLS) expect(tools[name].approvalRisk).toBe('destructive')
  })
})
