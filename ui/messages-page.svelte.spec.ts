import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { setIslandTestHost, setIslandTestProps } from 'eigen-sdk/official/ui/island-test'
import Fixture from './messages-page.fixture.svelte'
import type { ConversationView } from './view'

/**
 * The Messages page as a whole, on a phone (390px), its server answered by a stub: links into an open page
 * (wish c32bd6fd) — the bell and a tapped notification navigate to /messages?c=… while Messages is open.
 */
const ORIGIN = 'https://os.example.test'
const conv = (id: string, title: string, extra: Partial<ConversationView> = {}): ConversationView => ({
  id, kind: 'dm', title, topic: '', private: true, unread: 0, memberIds: ['me', 'jonas'], named: false, ...extra,
})
const people = [
  { id: 'me', name: 'Nora Feld', email: 'nora@example.test', kind: 'human', mentionNames: ['Nora'] },
  { id: 'jonas', name: 'Jonas Brandt', email: 'jonas@example.test', kind: 'human', mentionNames: ['Jonas'] },
]

class QuietStream extends EventTarget {
  onopen = null
  onerror = null
  readyState = 1
  close() {}
}

type Nav = { from: { url: URL } | null; to: { url: URL } | null; type: string }
let navigated: ((nav: Nav) => void)[]
let server: ConversationView[]
let requests: string[]

/** A navigation of the core router that keeps this island (same page, other address). */
const goTo = (from: string, to: string) => {
  for (const cb of navigated) cb({ from: { url: new URL(from, ORIGIN) }, to: { url: new URL(to, ORIGIN) }, type: 'goto' })
}

function open(conversations: ConversationView[], url = '/messages') {
  server = conversations
  setIslandTestProps({ url: ORIGIN + url })
  return render(Fixture, {
    data: { me: 'me', moderator: false, reactionEmoji: ['👍'], maxUploadBytes: 1, cursor: 0, conversations, people, hiddenPeople: [], groups: [], callButton: null },
  })
}

beforeEach(async () => {
  await page.viewport(390, 844)
  navigated = []
  requests = []
  setIslandTestHost({
    afterNavigate: (cb) => {
      navigated.push(cb as never)
      return () => undefined
    },
  })
  vi.stubGlobal('EventSource', QuietStream)
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = String(input)
    requests.push(`${init?.method ?? 'GET'} ${url}`)
    const body = url.endsWith('/thread')
      ? { parent: { id: 'm1', body: '', reactions: [], attachments: [], voice: [], replierIds: [], createdAt: new Date().toISOString(), authorId: 'jonas', authorName: 'Jonas Brandt', call: null, replyTo: null }, replies: [] }
      : url.endsWith('/messages') ? { messages: [], hasMore: false }
      : url.endsWith('/members') ? { members: [] }
      : url.endsWith('/conversations') ? { conversations: server }
      : { questions: [], ok: true }
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('messages page: a link to a conversation while Messages is open (wish c32bd6fd)', () => {
  it('opens the linked direct message instead of staying on the list', async () => {
    open([conv('d1', 'Jonas Brandt'), conv('d2', 'Lea Winter')])
    await expect.element(page.getByTestId('messages-list')).toBeVisible()
    goTo('/messages', '/messages?c=d1')
    await expect.element(page.getByTestId('messages-title')).toHaveTextContent('Jonas Brandt')
    goTo('/messages?c=d1', '/messages?c=d2')
    await expect.element(page.getByTestId('messages-title')).toHaveTextContent('Lea Winter')
  })

  it('opens one this page has not heard of yet, after reading the list again', async () => {
    open([])
    server = [conv('d9', 'Jonas Brandt')]
    goTo('/messages', '/messages?c=d9')
    await expect.element(page.getByTestId('messages-title')).toHaveTextContent('Jonas Brandt')
  })

  it('says so when the linked conversation is not in the list any more', async () => {
    open([conv('d1', 'Jonas Brandt')])
    goTo('/messages', '/messages?c=gone')
    await expect.element(page.getByTestId('messages-list-error')).toHaveTextContent('This conversation is no longer in your list.')
  })

  it('keeps the open conversation (and what is being written) when the link is to it, opening its thread', async () => {
    open([conv('d1', 'Jonas Brandt')], '/messages?c=d1')
    await expect.element(page.getByTestId('messages-title')).toBeVisible()
    await page.getByTestId('messages-composer').fill('half a sentence')
    goTo('/messages?c=d1', '/messages?c=d1&t=m1')
    await expect.element(page.getByTestId('messages-thread')).toBeVisible()
    await expect.element(page.getByTestId('messages-composer')).toHaveValue('half a sentence')
    expect(requests.filter((r) => r.includes('/d1/messages'))).toHaveLength(1)
  })

  it('leaves the open conversation alone when a co-worker’s profile opens or closes over it', async () => {
    open([conv('d1', 'Jonas Brandt'), conv('d2', 'Lea Winter')], '/messages?c=d1')
    await page.getByTestId('messages-back').click()
    await page.getByText('Lea Winter').click()
    await expect.element(page.getByTestId('messages-title')).toHaveTextContent('Lea Winter')
    // The panel's navigation carries the address the page was loaded with, not the conversation open now.
    goTo('/messages?c=d1', '/messages?c=d1&coworker=mira')
    goTo('/messages?c=d1&coworker=mira', '/messages?c=d1')
    await new Promise((r) => setTimeout(r, 100))
    await expect.element(page.getByTestId('messages-title')).toHaveTextContent('Lea Winter')
  })
})
