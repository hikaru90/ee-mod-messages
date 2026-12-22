<script lang="ts">
  import { Button, Badge } from 'eigen-sdk/official/ui'
  import type { RowPerson } from './message-row.svelte'
  import type { ConversationView } from './view'
  import Hash from '@lucide/svelte/icons/hash'
  import Lock from '@lucide/svelte/icons/lock'
  import {
    UserAvatar,
    AiMark,
    type PresenceView,
    type CompanyPresence,
    PresenceStack,
    stackWidth,
  } from 'eigen-sdk/official/ui'
  import { m } from './m'

  /**
   * One channel or DM in the Messages list: its mark (#, lock, the DM
   * partner's avatar with their status, or the group's size), the title and
   * the unread count. Who has the conversation open right now
   * (plan/phase-multiplayer-presence.md, in the view) sits at the row's end,
   * beside the button, not in it (no button in a button) — at most two
   * avatars on this narrow row, and the button keeps room for them so the
   * unread count stays visible. Without the presence feed (`company` null)
   * the row is exactly as it was. Every mark sits in the same 24px slot (the small avatar's size), as do the list's
   * other rows on the page: one icon line, one text line (owner 2026-12-22).
   */
  let {
    conversation: c,
    current,
    dmWith,
    presenceOf,
    now,
    company,
    onopen,
  }: {
    conversation: ConversationView
    current: boolean
    /** A DM's other participants; empty for a channel. */
    dmWith: RowPerson[]
    /** Someone's status (a one-to-one DM's partner gets a dot). */
    presenceOf: (userId: string) => PresenceView
    now: Date
    company: CompanyPresence | null
    onopen: () => void
  } = $props()

  const MAX = 2
  const here = $derived(company ? company.peopleOnItem('conversation', c.id) : [])
</script>

<li class="relative">
  <Button
    variant={current ? 'default' : 'ghost'}
    class={[
      'w-full min-w-0 justify-start gap-2.5',
      !current && 'text-foreground/75',
      c.unread > 0 && !current ? 'font-bold text-foreground' : '',
    ]}
    style={here.length > 0 ? `padding-right: ${8 + stackWidth(here.length, MAX) + 6}px;` : undefined}
    aria-current={current ? 'true' : undefined}
    data-testid="messages-conversation"
    data-title={c.title}
    data-unread={c.unread}
    onclick={onopen}
  >
    {#if c.kind === 'channel'}
      <span class="flex size-6 shrink-0 items-center justify-center">
        {#if c.private}
          <Lock class="size-4 opacity-70" aria-label={m.messages_private_channel()} />
        {:else}
          <Hash class="size-4 opacity-70" aria-hidden="true" />
        {/if}
      </span>
    {:else if dmWith.length === 1}
      <UserAvatar
        name={dmWith[0].name}
        image={dmWith[0].image}
        size="sm"
        testid="messages-dm-avatar"
        presence={presenceOf(dmWith[0].id)}
        {now}
        dotTestid="messages-dm-presence"
      />
    {:else}
      <span
        class={[
          'flex size-6 shrink-0 items-center justify-center rounded-md type-small font-semibold',
          current ? 'bg-primary-foreground/20' : 'bg-foreground/10',
        ]}
        aria-hidden="true">{dmWith.length || 1}</span
      >
    {/if}
    <!-- text-start: a <button> centres its text, so the stretched label put short names mid-row (owner 2026-12-22). -->
    <span class="min-w-0 flex-1 truncate text-start">{c.title}</span>
    {#if dmWith.length === 1 && dmWith[0].kind === 'coworker'}<AiMark testid="messages-dm-ai" />{/if}
    {#if c.unread > 0}
      <Badge
        variant={current ? 'secondary' : 'default'}
        class="shrink-0 tabular-nums"
        data-testid="messages-unread"
        aria-label={m.messages_unread_count({ count: c.unread })}>{c.unread > 99 ? '99+' : c.unread}</Badge
      >
    {/if}
  </Button>
  {#if here.length > 0}
    <PresenceStack
      people={here}
      title={m.messages_open_now()}
      onItem
      max={MAX}
      class="absolute top-1/2 right-2 -translate-y-1/2"
      testid="messages-conversation-presence"
    />
  {/if}
</li>
