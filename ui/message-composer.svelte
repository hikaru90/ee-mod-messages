<script lang="ts">
  import { Textarea, DropdownMenu } from 'eigen-sdk/official/ui'
  import { Button } from 'eigen-sdk/official/ui'
  import type { Snippet } from 'svelte'
  import ALargeSmall from '@lucide/svelte/icons/a-large-small'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import Bold from '@lucide/svelte/icons/bold'
  import Code from '@lucide/svelte/icons/code'
  import FileSymlink from '@lucide/svelte/icons/file-symlink'
  import Folder from '@lucide/svelte/icons/folder'
  import Italic from '@lucide/svelte/icons/italic'
  import Link from '@lucide/svelte/icons/link'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import Plus from '@lucide/svelte/icons/plus'
  import Smile from '@lucide/svelte/icons/smile'
  import Strikethrough from '@lucide/svelte/icons/strikethrough'
  import { tick } from 'svelte'
  import {
    isSendKey,
    UserAvatar,
    AiMark,
    appendVoiceTranscript,
    VoiceDictation,
    type VoiceRecording,
  } from 'eigen-sdk/official/ui'
  import { m } from './m'
  import { applyFormat, formatDriveFolderLink, insertAt, type DriveFileOption, type DriveFolderOption, type Edit, type Format } from './composer'
  import DriveFilePicker from './drive-file-picker.svelte'
  import DriveFolderPicker from './drive-folder-picker.svelte'
  import EmojiPicker from './emoji-picker.svelte'
  import { insertMention, matchMentions, mentionAt, type Mentionable } from './mention'

  /**
   * The message box, the same card as the AI chat's (owner 2026-12-23): files and a
   * quoted message on top, the text over the full width, one row of round controls
   * under it. Plus attaches files and links from Drive, then emoji, then formatting
   * (bold, italic, strikethrough, code, link: they insert Markdown); microphone and
   * send on the right. Enter sends, Shift+Enter is a new line. Dictation appends its
   * transcript to the text and hands the recording to `onrecording` (the box sending
   * it keeps it for playback); while a voice message exists the bar takes the row.
   * Given `mentionables`, typing @ and letters lists the matching members
   * (./mention.ts): ↑/↓ move, Enter/Tab insert their handle, Esc closes — the
   * box is then a combobox over that listbox.
   */
  let {
    value = $bindable(''),
    textarea = $bindable(null),
    placeholder,
    label,
    canSend,
    emoji,
    inputTestid,
    sendTestid,
    formTestid,
    dragging = false,
    onsend,
    ondraft,
    onattach,
    attachTestid = 'messages-attach',
    driveFolders = false,
    driveFolderTestid = 'composer-drive-folder',
    loadDriveFolders,
    onfilelink,
    loadDriveFiles,
    onpaste,
    ondragover,
    ondragleave,
    ondrop,
    onrecording,
    above,
    mentionables,
    me,
  }: {
    value?: string
    textarea?: HTMLTextAreaElement | null
    placeholder: string
    label: string
    canSend: boolean
    emoji: readonly string[]
    inputTestid: string
    sendTestid: string
    formTestid?: string
    dragging?: boolean
    onsend: () => void
    /** The text after every change the person makes (typing, formatting, emoji, dictation): the page keeps it as the draft. */
    ondraft?: (value: string) => void
    /** Shows "Attach files" in the plus menu. */
    onattach?: () => void
    attachTestid?: string
    /** Shows "Link Drive folder" in the plus menu. */
    driveFolders?: boolean
    driveFolderTestid?: string
    loadDriveFolders?: (query: string, signal?: AbortSignal) => Promise<DriveFolderOption[]>
    /** Shows "Share a Drive file as a link" in the plus menu (80e2808a): the picked file goes to the page, which sends it with the message. */
    onfilelink?: (file: DriveFileOption) => void
    loadDriveFiles?: (query: string, signal?: AbortSignal) => Promise<DriveFileOption[]>
    onpaste?: (e: ClipboardEvent) => void
    ondragover?: (e: DragEvent) => void
    ondragleave?: (e: DragEvent) => void
    ondrop?: (e: DragEvent) => void
    /** A dictated recording, whose transcript was just appended: sent along, it plays back above the text. */
    onrecording?: (recording: VoiceRecording) => void
    /** Pending files, errors: inside the box, above the text. */
    above?: Snippet
    /** Who can be @mentioned here (the conversation's members): typing @ and letters lists the matches. */
    mentionables?: readonly Mentionable[] | null
    /** The writer, never suggested. */
    me?: string
  } = $props()

  const uid = $props.id()
  const listId = `${uid}-mentions`
  /** The @word at the caret, while the box has focus; null otherwise. */
  let mention = $state<{ start: number; query: string } | null>(null)
  /** The @word Esc closed the list for (by where its @ is): it stays closed until another one starts. */
  let dismissedAt = $state<number | null>(null)
  let activeIndex = $state(0)
  const suggestions = $derived(
    mention && mentionables && mention.start !== dismissedAt ? matchMentions(mentionables, mention.query, { exclude: me }) : [],
  )
  const suggesting = $derived(suggestions.length > 0)
  const optionId = (i: number) => `${uid}-mention-${i}`

  /** Reads the @word at the caret after the text or the caret moved. */
  function syncMention() {
    const el = textarea
    if (!mentionables || !el) return
    const next = el.selectionStart === el.selectionEnd ? mentionAt(el.value, el.selectionStart) : null
    if (next?.start !== mention?.start || next?.query !== mention?.query) activeIndex = 0
    if (next?.start !== dismissedAt) dismissedAt = null
    mention = next
  }

  function closeMentions() {
    mention = null
  }

  function pickMention(member: Mentionable) {
    const at = mention
    if (!at) return
    const el = textarea
    mention = null
    void apply(insertMention(value, at.start, el?.selectionStart ?? value.length, member))
  }

  /** Keys while the list is open: ↑/↓ move, Enter/Tab insert, Esc closes. True when the key was the list's. */
  function mentionKey(e: KeyboardEvent): boolean {
    if (!suggesting || e.isComposing) return false
    const n = suggestions.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      activeIndex = (activeIndex + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
      return true
    }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      e.preventDefault()
      pickMention(suggestions[Math.min(activeIndex, n - 1)])
      return true
    }
    if (e.key === 'Escape') {
      // The page's own Esc (closing a picker, cancelling a reply) waits for the next one.
      e.preventDefault()
      dismissedAt = mention?.start ?? null
      return true
    }
    return false
  }

  let emojiOpen = $state(false)
  /** The full picker instead of the quick row ("More emoji"). */
  let emojiFull = $state(false)
  let folderOpen = $state(false)
  let fileOpen = $state(false)
  let voiceActive = $state(false)
  /** The mic in the row's look: the core's kit takes it (`micVariant`), the SDK types vendored here do not know it yet. */
  const micLook = { micVariant: 'secondary' as const }

  async function addTranscript(text: string, recording: VoiceRecording) {
    value = appendVoiceTranscript(value, text)
    ondraft?.(value)
    onrecording?.(recording)
    await tick()
    textarea?.focus()
    textarea?.setSelectionRange(value.length, value.length)
  }

  async function apply(edit: Edit) {
    value = edit.text
    ondraft?.(value)
    await tick()
    textarea?.focus()
    textarea?.setSelectionRange(edit.selectionStart, edit.selectionEnd)
  }

  function format(f: Format) {
    const el = textarea
    void apply(applyFormat(value, el?.selectionStart ?? value.length, el?.selectionEnd ?? value.length, f))
  }

  function toggleEmoji() {
    folderOpen = false
    fileOpen = false
    emojiFull = false
    emojiOpen = !emojiOpen
  }

  function closeEmoji() {
    emojiOpen = false
    emojiFull = false
    textarea?.focus()
  }

  function addEmoji(e: string) {
    emojiOpen = false
    emojiFull = false
    const el = textarea
    void apply(insertAt(value, el?.selectionStart ?? value.length, el?.selectionEnd ?? value.length, e))
  }

  function toggleFolder() {
    emojiOpen = false
    emojiFull = false
    fileOpen = false
    folderOpen = !folderOpen
  }

  function toggleFile() {
    emojiOpen = false
    emojiFull = false
    folderOpen = false
    fileOpen = !fileOpen
  }

  function closeFile() {
    fileOpen = false
    textarea?.focus()
  }

  function pickFile(file: DriveFileOption) {
    fileOpen = false
    onfilelink?.(file)
    textarea?.focus()
  }

  function closeFolder() {
    folderOpen = false
    textarea?.focus()
  }

  function addDriveFolder(folder: DriveFolderOption) {
    folderOpen = false
    const el = textarea
    void apply(
      insertAt(
        value,
        el?.selectionStart ?? value.length,
        el?.selectionEnd ?? value.length,
        formatDriveFolderLink(folder),
      ),
    )
  }

  function onKey(e: KeyboardEvent) {
    if (mentionKey(e)) return
    if (isSendKey(e)) {
      e.preventDefault()
      if (canSend) onsend()
      return
    }
    const mod = e.metaKey || e.ctrlKey
    if (!mod) return
    const k = e.key.toLowerCase()
    const shortcut: Format | null = k === 'b' ? 'bold' : k === 'i' ? 'italic' : k === 'k' && e.shiftKey ? 'link' : null
    if (shortcut) {
      e.preventDefault()
      format(shortcut)
    }
  }

  /**
   * What a menu's picked entry does once the menu is gone: it moves the focus (into a
   * picker, back into the text), which an open menu would take back.
   */
  let afterMenu: (() => void) | null = null

  function menuClosed(e: Event) {
    const run = afterMenu
    if (!run) return
    afterMenu = null
    e.preventDefault()
    run()
  }

  function closePickers() {
    emojiOpen = false
    emojiFull = false
    folderOpen = false
    fileOpen = false
  }

  const tools: Array<{ f: Format; label: string; icon: typeof Bold }> = [
    { f: 'bold', label: m.messages_composer_bold(), icon: Bold },
    { f: 'italic', label: m.messages_composer_italic(), icon: Italic },
    { f: 'strike', label: m.messages_composer_strike(), icon: Strikethrough },
    { f: 'code', label: m.messages_composer_code(), icon: Code },
    { f: 'link', label: m.messages_composer_link(), icon: Link },
  ]
</script>

<form
  class="px-4 pb-4 sm:px-5"
  data-testid={formTestid}
  onsubmit={(e) => {
    e.preventDefault()
    if (canSend) onsend()
  }}
  {ondragover}
  {ondragleave}
  {ondrop}
>
  <!-- Its corner is concentric with the round controls (inset + half a control), as in the AI chat. -->
  <div
    class={[
      'composer flex flex-col gap-2 border bg-card p-2.5 transition-[border-color]',
      dragging ? 'border-primary ring-2 ring-primary/30' : 'border-border focus-within:border-foreground/25',
    ]}
  >
    {@render above?.()}
    <div class="relative flex px-2 pt-1">
      {#if suggesting}
        <ul
          id={listId}
          role="listbox"
          aria-label={m.messages_mention_list()}
          class="glass absolute bottom-full left-0 z-20 mb-1 max-h-80 w-80 max-w-full overflow-y-auto rounded-xl p-1 shadow-xl shadow-black/5"
          data-testid="{inputTestid}-mentions"
        >
          {#each suggestions as s, i (s.id)}
            <li
              id={optionId(i)}
              role="option"
              aria-selected={i === activeIndex}
              class={[
                'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 type-body',
                i === activeIndex ? 'bg-foreground/[0.06]' : 'hover:bg-foreground/[0.04]',
              ]}
              data-testid="composer-mention"
              data-id={s.id}
              data-kind={s.kind}
              onmousedown={(e) => e.preventDefault()}
              onmouseenter={() => (activeIndex = i)}
              onclick={() => pickMention(s)}
            >
              <UserAvatar name={s.name} image={s.image ?? null} size="sm" />
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-1.5">
                  <span class="truncate font-medium">{s.name}</span>
                  {#if s.kind === 'coworker'}<AiMark />{/if}
                </span>
                <span class="block truncate type-small text-muted-foreground">@{s.handle}</span>
              </span>
            </li>
          {/each}
        </ul>
      {/if}
      <!-- The box around it is the field's surface: no border, ring or fill of its own; dictation sits in the bottom row. -->
      <Textarea
        bind:ref={textarea}
        bind:value
        rows={1}
        dictation={false}
        class="max-h-60 min-h-6 resize-none rounded-none bg-transparent p-0 leading-6 shadow-none focus-visible:ring-0"
        {placeholder}
        role={mentionables ? 'combobox' : undefined}
        aria-label={label}
        aria-autocomplete={mentionables ? 'list' : undefined}
        aria-haspopup={mentionables ? 'listbox' : undefined}
        aria-expanded={mentionables ? suggesting : undefined}
        aria-controls={suggesting ? listId : undefined}
        aria-activedescendant={suggesting ? optionId(activeIndex) : undefined}
        data-testid={inputTestid}
        onkeydown={onKey}
        onkeyup={(e) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) syncMention()
        }}
        oninput={(e) => {
          ondraft?.(e.currentTarget.value)
          syncMention()
        }}
        onclick={syncMention}
        onblur={closeMentions}
        {onpaste}
      />
    </div>
    <div class="relative flex items-center gap-1.5">
      {#if !voiceActive}
      {#if onattach || driveFolders || onfilelink}
        <DropdownMenu.Root onOpenChange={(open) => open && closePickers()}>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <Button {...props} variant="secondary" size="icon" class="shrink-0"
                aria-label={m.messages_composer_add()}
                title={m.messages_composer_add()}
                data-testid="{inputTestid}-add"><Plus strokeWidth={1.75} aria-hidden="true" /></Button
              >
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content side="top" sideOffset={8} class="w-max" onCloseAutoFocus={menuClosed}>
            {#if onattach}
              <DropdownMenu.Item title={m.messages_composer_attach_title()} data-testid={attachTestid} onSelect={onattach}
                ><Paperclip aria-hidden="true" />{m.messages_composer_attach()}</DropdownMenu.Item
              >
            {/if}
            {#if onfilelink}
              <DropdownMenu.Item data-testid="composer-drive-file" onSelect={() => (afterMenu = toggleFile)}
                ><FileSymlink aria-hidden="true" />{m.messages_file_link_button()}</DropdownMenu.Item
              >
            {/if}
            {#if driveFolders}
              <DropdownMenu.Item data-testid={driveFolderTestid} onSelect={() => (afterMenu = toggleFolder)}
                ><Folder aria-hidden="true" />{m.messages_folder_picker_label()}</DropdownMenu.Item
              >
            {/if}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {/if}
      <Button variant="secondary" size="icon" class="shrink-0"
        aria-label={m.messages_composer_insert_emoji()}
        title={m.messages_composer_emoji()}
        aria-expanded={emojiOpen}
        data-testid="composer-emoji"
        onclick={toggleEmoji}><Smile strokeWidth={1.75} aria-hidden="true" /></Button
      >
      <DropdownMenu.Root onOpenChange={(open) => open && closePickers()}>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="secondary" size="icon" class="shrink-0"
              aria-label={m.messages_composer_formatting()}
              title={m.messages_composer_formatting()}
              data-testid="{inputTestid}-format"><ALargeSmall strokeWidth={1.75} aria-hidden="true" /></Button
            >
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content side="top" sideOffset={8} class="w-max" onCloseAutoFocus={menuClosed}>
          {#each tools as t (t.f)}
            <DropdownMenu.Item data-testid="composer-format-{t.f}" onSelect={() => (afterMenu = () => format(t.f))}
              ><t.icon aria-hidden="true" />{t.label}</DropdownMenu.Item
            >
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      {#if folderOpen}
        <div class="absolute bottom-full left-0 z-20 mb-2">
          <DriveFolderPicker
            load={loadDriveFolders}
            onpick={addDriveFolder}
            onclose={closeFolder}
          />
        </div>
      {/if}
      {#if fileOpen}
        <div class="absolute bottom-full left-0 z-20 mb-2">
          <DriveFilePicker load={loadDriveFiles} onpick={pickFile} onclose={closeFile} />
        </div>
      {/if}
      {#if emojiOpen && emojiFull}
        <div class="absolute bottom-full left-0 z-20 mb-2">
          <EmojiPicker label={m.messages_composer_insert_emoji()} onpick={addEmoji} onclose={closeEmoji} />
        </div>
      {:else if emojiOpen}
        <div
          class="glass absolute bottom-full left-0 z-20 mb-2 grid w-max grid-cols-6 gap-0.5 rounded-xl p-1 shadow-xl shadow-black/5"
          role="menu"
          aria-label={m.messages_composer_insert_emoji()}
        >
          {#each emoji as e (e)}
            <Button variant="ghost" size="icon" class="type-section"
              role="menuitem"
              aria-label={m.messages_composer_insert_one({ emoji: e })}
              onclick={() => addEmoji(e)}>{e}</Button
            >
          {/each}
          <Button variant="ghost" size="icon" class="text-muted-foreground"
            role="menuitem"
            aria-label={m.messages_composer_more_emoji()}
            title={m.messages_composer_more_emoji()}
            data-testid="composer-emoji-more"
            onclick={() => (emojiFull = true)}><Plus /></Button
          >
        </div>
      {/if}
      {/if}
      <VoiceDictation
        bind:active={voiceActive}
        {...micLook}
        class={voiceActive ? '' : 'ml-auto'}
        testid="{inputTestid}-voice"
        ontranscript={(text, recording) => void addTranscript(text, recording)}
      />
      {#if !voiceActive}
      <Button
        type="submit"
        variant={canSend ? 'default' : 'secondary'}
        size="icon"
        class="shrink-0"
        disabled={!canSend}
        aria-label={m.messages_composer_send()}
        title={m.messages_composer_send()}
        data-testid={sendTestid}><ArrowUp strokeWidth={2} aria-hidden="true" /></Button
      >
      {/if}
    </div>
  </div>
</form>

<style>
  .composer {
    --button-radius: 9999px;
    border-radius: calc(var(--button-h) / 2 + 0.625rem);
    box-shadow:
      0 1px 2px rgb(0 0 0 / 4%),
      0 8px 24px -12px rgb(0 0 0 / 12%);
  }
  /* A finger needs more than the kit's 32px, as in the AI chat. */
  @media (pointer: coarse) {
    .composer {
      --control-h: 2.25rem;
      --button-h: 2.25rem;
    }
  }
</style>
