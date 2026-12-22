<script lang="ts">
  import { SearchField, Item } from 'eigen-sdk/official/ui'
  import type { DriveFolderOption } from './composer'
  import Folder from '@lucide/svelte/icons/folder'
  import { onDestroy, onMount } from 'svelte'
  import { ErrorNotice, type ShownError } from 'eigen-sdk/official/ui'
  import { m } from './m'
  import { MessagesRequestError, shownFailure } from './view'

  async function defaultLoad(
    query: string,
    signal?: AbortSignal,
  ): Promise<DriveFolderOption[]> {
    const q = query.trim()
    const path = q
      ? `/api/messages/drive-folders?q=${encodeURIComponent(q)}`
      : '/api/messages/drive-folders'
    const res = await fetch(path, { signal })
    const body = (await res.json().catch(() => ({}))) as {
      folders?: DriveFolderOption[]
    }
    if (!res.ok) throw new MessagesRequestError(body, `request failed (${res.status})`)
    return body.folders ?? []
  }

  let {
    label = m.messages_folder_picker_label(),
    onpick,
    onclose,
    load = defaultLoad,
  }: {
    label?: string
    onpick: (folder: DriveFolderOption) => void
    onclose?: () => void
    load?: (query: string, signal?: AbortSignal) => Promise<DriveFolderOption[]>
  } = $props()

  const uid = $props.id()
  const listId = `${uid}-drive-folders`

  let query = $state('')
  let folders = $state<DriveFolderOption[]>([])
  let initialFolders = $state<DriveFolderOption[] | null>(null)
  let loading = $state(true)
  let error = $state<ShownError | null>(null)
  let activeIndex = $state(0)
  let searchEl = $state<HTMLInputElement | null>(null)

  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let controller: AbortController | null = null
  let requestSeq = 0

  function isAbortError(err: unknown): boolean {
    return err instanceof DOMException && err.name === 'AbortError'
  }

  async function runLoad(q: string) {
    const seq = ++requestSeq
    controller?.abort()
    const nextController = new AbortController()
    controller = nextController
    loading = true
    error = null
    try {
      const list = await load(q, nextController.signal)
      if (seq !== requestSeq) return
      if (!q) initialFolders = list
      folders = list
      activeIndex = 0
    } catch (err) {
      if (seq !== requestSeq || isAbortError(err)) return
      error = shownFailure(err)
    } finally {
      if (seq === requestSeq) loading = false
    }
  }

  onMount(() => {
    searchEl?.focus()
    void runLoad('')
  })

  onDestroy(() => {
    clearTimeout(debounceTimer)
    controller?.abort()
  })

  function onSearchInput() {
    activeIndex = 0
    clearTimeout(debounceTimer)
    controller?.abort()
    const q = query.trim()
    if (!q && initialFolders !== null) {
      folders = initialFolders
      error = null
      loading = false
      return
    }
    loading = true
    debounceTimer = setTimeout(() => {
      void runLoad(q)
    }, 120)
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onclose?.()
      return
    }
    if (e.key === 'ArrowDown' && folders.length > 0) {
      e.preventDefault()
      activeIndex = (activeIndex + 1) % folders.length
      return
    }
    if (e.key === 'ArrowUp' && folders.length > 0) {
      e.preventDefault()
      activeIndex = (activeIndex - 1 + folders.length) % folders.length
      return
    }
    if (e.key === 'Enter' && !e.isComposing && folders.length > 0) {
      e.preventDefault()
      const picked = folders[Math.min(activeIndex, folders.length - 1)]
      if (picked) onpick(picked)
    }
  }
</script>

<div
  class="flex w-80 max-w-[calc(100vw-2rem)] flex-col rounded-lg border border-border bg-popover text-popover-foreground shadow-md"
  role="dialog"
  aria-label={label}
  tabindex="-1"
  data-testid="drive-folder-picker"
  onkeydown={onKey}
>
  <div class="border-b border-border p-2">
    <SearchField
      bind:ref={searchEl}
      bind:value={query}
      placeholder={m.messages_folder_picker_search()}
      aria-label={m.messages_folder_picker_search()}
      aria-controls={listId}
      autocomplete="off"
      spellcheck="false"
      data-testid="drive-folder-picker-search"
      oninput={onSearchInput}
    />
  </div>

  {#if error}
    <ErrorNotice
      class="items-center px-3 py-5 text-center type-small"
      error={error.error}
      agent={error.agent}
      attempted="Loading Drive folders"
    />
  {:else if loading && folders.length === 0}
    <p class="px-3 py-5 text-center type-body text-muted-foreground" role="status">
      {m.messages_folder_picker_loading()}
    </p>
  {:else if folders.length === 0}
    <p class="px-3 py-5 text-center type-body text-muted-foreground">
      {query.trim()
        ? m.messages_folder_picker_no_match({ query: query.trim() })
        : m.messages_folder_picker_none()}
    </p>
  {:else}
    <ul
      id={listId}
      role="listbox"
      aria-label={m.messages_folder_picker_list()}
      class="max-h-64 overflow-y-auto overscroll-contain p-1"
    >
      {#each folders as f, i (f.id)}
        <li role="presentation">
          <Item.Root size="xs" class={['text-left', i === activeIndex && 'bg-foreground/[0.08] text-foreground']}>
            {#snippet child({ props })}
              <button
                type="button"
                role="option"
                aria-selected={i === activeIndex}
                {...props}
                data-testid="drive-folder-option"
                data-id={f.id}
                onmousemove={() => (activeIndex = i)}
                onclick={() => onpick(f)}
              >
                <Item.Media><Folder class="size-4 shrink-0 text-primary" aria-hidden="true" /></Item.Media>
                <Item.Content class="min-w-0">
                  <Item.Title class="w-full"><span class="truncate">{f.name}</span></Item.Title>
                  <Item.Description class="truncate">{f.pathLabel}</Item.Description>
                </Item.Content>
              </button>
            {/snippet}
          </Item.Root>
        </li>
      {/each}
    </ul>
  {/if}
</div>
