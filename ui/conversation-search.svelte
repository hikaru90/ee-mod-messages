<script lang="ts" module>
  export type SearchHitView = {
    message: { id: string; parentId: string | null; authorName: string; body: string; createdAt: string }
    match: 'keyword' | 'semantic' | 'both'
  }
  export type SearchResultView = { hits: SearchHitView[]; partial: boolean }
</script>

<script lang="ts">
  import { Button, Text, Item } from 'eigen-sdk/official/ui'
  import SearchIcon from '@lucide/svelte/icons/search'
  import Search from '@lucide/svelte/icons/search'
  import X from '@lucide/svelte/icons/x'
  import { m } from './m'

  /**
   * Search inside the open conversation (wish a689d1b9): words and meaning (messages.search).
   * Submitting runs the search; picking a hit hands it to `onjump`, which scrolls to it.
   */
  let {
    search,
    onjump,
    label,
  }: {
    search: (query: string) => Promise<SearchResultView>
    onjump: (hit: SearchHitView) => void
    label: string
  } = $props()

  let open = $state(false)
  let query = $state('')
  let busy = $state(false)
  let result = $state<SearchResultView | null>(null)
  let failure = $state<string | null>(null)
  let inputEl = $state<HTMLInputElement | null>(null)
  let asked = 0

  async function toggle() {
    open = !open
    if (open) {
      await Promise.resolve()
      inputEl?.focus()
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    const q = query.trim()
    if (!q) return
    const mine = ++asked
    busy = true
    failure = null
    try {
      const r = await search(q)
      if (mine === asked) result = r
    } catch (err) {
      if (mine === asked) failure = err instanceof Error ? err.message : String(err)
    } finally {
      if (mine === asked) busy = false
    }
  }

  function pick(hit: SearchHitView) {
    open = false
    onjump(hit)
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') open = false
  }

  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

<div class="relative shrink-0">
  <Button
    variant="outline"
    size="icon"
    aria-label={m.messages_search_in({ label })}
    aria-expanded={open}
    data-testid="messages-search-toggle"
    onclick={toggle}
  >
    <Search aria-hidden="true" />
  </Button>
  {#if open}
    <div
      class="absolute top-full right-0 z-30 mt-1 w-80 rounded-lg border border-border bg-popover p-2 shadow-lg"
      data-testid="messages-search"
      role="dialog"
      aria-label={m.messages_search_in({ label })}
      tabindex="-1"
      {onkeydown}
    >
      <form class="flex items-center gap-1" onsubmit={submit}>
        <div class="relative min-w-0 flex-1">
          <SearchIcon class="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          <input
            bind:this={inputEl}
            bind:value={query}
            type="search"
            maxlength="200"
            placeholder={m.messages_search_placeholder()}
            aria-label={m.messages_search_in({ label })}
            class="surface-rim h-8 w-full min-w-0 rounded-md bg-card pr-3 pl-9 type-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="messages-search-input"
          />
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={m.messages_search_close()}
          onclick={() => (open = false)}><X aria-hidden="true" /></Button
        >
      </form>
      {#if busy}
        <p class="px-1 pt-2 type-small text-muted-foreground" data-testid="messages-search-busy">{m.messages_search_busy()}</p>
      {:else if failure}
        <p class="px-1 pt-2 type-small text-destructive" role="alert" data-testid="messages-search-error">
          {failure}
        </p>
      {:else if result}
        {#if result.hits.length === 0}
          <p class="px-1 pt-2 type-small text-muted-foreground" data-testid="messages-search-empty">
            {m.messages_search_empty()}
          </p>
        {:else}
          <ul class="mt-2 max-h-80 overflow-y-auto" data-testid="messages-search-hits">
            {#each result.hits as hit (hit.message.id)}
              <li>
                <Item.Root size="xs">
                  {#snippet child({ props })}
                    <button
                      type="button"
                      {...props}
                      data-testid="messages-search-hit"
                      data-id={hit.message.id}
                      data-match={hit.match}
                      onclick={() => pick(hit)}
                    >
                      <Item.Content class="min-w-0 text-left">
                        <span class="flex items-center justify-between gap-2 type-small">
                          <span class="truncate font-semibold">{hit.message.authorName}</span>
                          <span class="shrink-0 text-muted-foreground">{when(hit.message.createdAt)}</span>
                        </span>
                        <Item.Description class="line-clamp-2 text-foreground">{hit.message.body}</Item.Description>
                        {#if hit.match === 'semantic'}
                          <Text size="small" tone="muted">{m.messages_search_similar()}</Text>
                        {/if}
                      </Item.Content>
                    </button>
                  {/snippet}
                </Item.Root>
              </li>
            {/each}
          </ul>
        {/if}
        {#if result.partial}
          <p class="px-1 pt-2 type-small text-muted-foreground" data-testid="messages-search-partial">
            {m.messages_search_partial()}
          </p>
        {/if}
      {/if}
    </div>
  {/if}
</div>
