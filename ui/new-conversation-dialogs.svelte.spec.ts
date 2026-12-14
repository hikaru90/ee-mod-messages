import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { type PresenceView } from 'eigen-sdk/official/ui'
import NewChannelDialog from './new-channel-dialog.svelte'
import NewDmDialog from './new-dm-dialog.svelte'

// Wish b6c29603: "message creation is broken — it overflows". Many people with long
// names/emails must stay inside the viewport (both axes) and keep the buttons reachable.
const people = Array.from({ length: 40 }, (_, i) => ({
  id: `p${i}`,
  name: `Person-with-a-really-long-unbreakable-name-number-${i}`,
  email: `someone.with.an.extremely.long.address.${i}@a-very-long-company-domain-example.com`,
}))
const presenceFor = (id: string) => ({ userId: id, status: 'offline', lastSeenAt: null }) as unknown as PresenceView
const now = new Date('2026-12-03T10:00:00Z')

function inside(el: Element) {
  const r = el.getBoundingClientRect()
  expect(r.left).toBeGreaterThanOrEqual(0)
  expect(r.top).toBeGreaterThanOrEqual(0)
  expect(r.right).toBeLessThanOrEqual(window.innerWidth)
  expect(r.bottom).toBeLessThanOrEqual(window.innerHeight)
  // Nothing inside is wider than the dialog itself (no sideways overflow).
  expect((el as HTMLElement).scrollWidth).toBeLessThanOrEqual((el as HTMLElement).clientWidth)
}

/** The button scrolls into the dialog's visible box (the dialog scrolls, not the page). */
function reachable(dialog: Element, button: Element) {
  button.scrollIntoView({ block: 'nearest' })
  const d = dialog.getBoundingClientRect()
  const b = button.getBoundingClientRect()
  expect(b.top).toBeGreaterThanOrEqual(d.top)
  expect(b.bottom).toBeLessThanOrEqual(d.bottom + 0.5)
}

afterEach(async () => {
  await page.viewport(1280, 900)
})

for (const [label, w, h] of [
  ['phone', 375, 667],
  ['desktop', 1280, 800],
] as const) {
  describe(`new conversation dialogs at ${label} width`, () => {
    it('"New message" stays inside the viewport with a long people list; Start stays reachable', async () => {
      await page.viewport(w, h)
      render(NewDmDialog, { open: true, candidates: people, presenceFor, now, onsubmit: vi.fn() })
      const dialog = page.getByTestId('messages-dm-dialog')
      await expect.element(dialog).toBeVisible()
      inside(dialog.element())
      reachable(dialog.element(), page.getByTestId('dm-start').element())
    })

    it('"New channel" (private, everyone listed) stays inside the viewport; Create stays reachable', async () => {
      await page.viewport(w, h)
      render(NewChannelDialog, {
        open: true,
        channelPrivate: true,
        people,
        groups: [{ id: 'g1', name: 'A-group-with-an-absurdly-long-name-that-never-breaks-anywhere' }],
        presenceFor,
        now,
        onsubmit: vi.fn(),
      })
      const dialog = page.getByTestId('messages-channel-dialog')
      await expect.element(dialog).toBeVisible()
      inside(dialog.element())
      reachable(dialog.element(), page.getByTestId('channel-create').element())
    })
  })
}

// Privacy mode withholds every email (null): the pickers show the name and presence, never "null".
describe('new conversation dialogs in privacy mode (no emails)', () => {
  const withheld = [
    { id: 'a', name: 'Ada Shown', email: null },
    { id: 'b', name: 'Ben Shown', email: null },
  ]

  it('"New message" lists each person by name with their presence, no address', async () => {
    render(NewDmDialog, { open: true, candidates: withheld, presenceFor, now, onsubmit: vi.fn() })
    const dialog = page.getByTestId('messages-dm-dialog')
    await expect.element(dialog).toBeVisible()
    expect(dialog.element().textContent).toContain('Ada Shown')
    expect(dialog.element().textContent).not.toContain('null')
    expect(dialog.element().textContent).not.toMatch(/ · .* · /)
  })

  it('"New channel" lists each person by name, no address', async () => {
    render(NewChannelDialog, { open: true, channelPrivate: true, people: withheld, groups: [], presenceFor, now, onsubmit: vi.fn() })
    const rows = page.getByTestId('channel-invite-person')
    await expect.element(rows.first()).toBeVisible()
    const texts = rows.elements().map((r) => r.textContent ?? '')
    expect(texts.map((t) => t.includes('Ada Shown') || t.includes('Ben Shown'))).toEqual([true, true])
    for (const t of texts) expect(t).not.toMatch(/null|@/)
  })
})
