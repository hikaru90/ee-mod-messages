<script lang="ts">
  import { Input, Heading, DropdownMenu } from 'eigen-sdk/official/ui'
  import type { DriveFileOption } from '../../ui/composer'
  import type { Mentionable } from '../../ui/mention'
  import type { load } from './+page.server'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import Ellipsis from '@lucide/svelte/icons/ellipsis'
  import EyeOff from '@lucide/svelte/icons/eye-off'
  import Hash from '@lucide/svelte/icons/hash'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import Lock from '@lucide/svelte/icons/lock'
  import MessageCircleQuestion from '@lucide/svelte/icons/message-circle-question-mark'
  import Mic from '@lucide/svelte/icons/mic'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Plus from '@lucide/svelte/icons/plus'
  import SquarePen from '@lucide/svelte/icons/square-pen'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import Users from '@lucide/svelte/icons/users'
  import X from '@lucide/svelte/icons/x'
  import { onDestroy, onMount, tick } from 'svelte'
  import {
    afterNavigate,
    replaceState,
    resolve,
    page,
    ErrorNotice,
    ModuleEmbed,
    Button,
    Dialog,
    UserAvatar,
    AiMark,
    openCoworkerProfile,
    type ShownError,
    formerMemberLabel,
    applyPresence,
    presenceLabel,
    presenceIn as presenceOf,
    type PresenceFrame,
    type PresenceMap,
    type PresenceView,
    PageTitle,
    getSelfPresence,
    getCompanyPresence,
    getPresenceFocus,
    syncAppBadge,
    totalUnread,
    NotificationsBanner,
    docTitle,
    formatVoiceTimer,
    type VoiceRecording,
  } from 'eigen-sdk/official/ui'
  import { m as msg } from '../../ui/m'
  import type { ReplyQuote as Quote } from '../../quote'
  import { ResumableStream } from '../../published/resumable-stream'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import ConversationRow from '../../ui/conversation-row.svelte'
  import ConversationSearch, { type SearchHitView, type SearchResultView } from '../../ui/conversation-search.svelte'
  import DmQuestions, { type DmQuestion } from '../../ui/dm-questions.svelte'
  import { createDrafts } from '../../ui/drafts'
  import { personLabel } from '../../ui/new-conversation'
  import FileKindIcon from '../../ui/file-kind-icon.svelte'
  import MessageComposer from '../../ui/message-composer.svelte'
  import MessageRow, { type RowPerson } from '../../ui/message-row.svelte'
  import { nearTop } from '../../ui/near-top'
  import NewChannelDialog from '../../ui/new-channel-dialog.svelte'
  import NewDmDialog from '../../ui/new-dm-dialog.svelte'
  import { clipboardFiles, matchUploadedAttachments } from '../../ui/paste'
  import ReplyQuote from '../../ui/reply-quote.svelte'
  import {
    applyTyping,
    typingLine,
    typistsIn,
    type TypingFrame,
    type TypingMap,
  } from '../../ui/typing'
  import {
    applyFrame,
    formatSize,
    groupByDay,
    mergeMessages,
    MessagesRequestError,
    shownFailure,
    messageRows,
    quoteOf,
    replyCount,
    setUnread,
    upsertConversation,
    type AttachmentView,
    type ConversationView,
    type HiddenChannelView,
    isGroupChat,
    type MessageFrame,
    type MessageView,
  } from '../../ui/view'
  import { uploadVoiceRecording } from '../../ui/voice-upload'

  /**
   * Messages (phase-workspace C1/C2, polish-1 Slack layout): a full-bleed app
   * — the channel sidebar, the conversation (header, day-grouped log,
   * composer) and the thread pane on the right — using the whole content
   * column; each pane scrolls on its own.
   */
  let { data }: { data: PageProps<typeof load>['data'] } = $props()

  /**
   * kind: a person or an AI co-worker (plan/phase-ai-coworkers.md §6: shown with the AI mark).
   * email: null while privacy mode withholds it.
   */
  type Person = {
    id: string
    name: string
    email: string | null
    image?: string | null
    kind?: 'human' | 'coworker'
  }

  // Page-owned state seeded once from the load (the live stream keeps it current).
  // svelte-ignore state_referenced_locally
  let conversations = $state<ConversationView[]>(data.conversations)
  /** Every change to the list goes through here so the app-icon badge follows the unread counts. */
  function setConversations(next: ConversationView[]) {
    conversations = next
    void syncAppBadge(totalUnread(next))
  }
  /** Channels this person took off their list (the Channels section's Hidden channels). */
  // svelte-ignore state_referenced_locally
  let hidden = $state<HiddenChannelView[]>(data.hiddenChannels)
  let hiddenOpen = $state(false)
  let selectedId = $state<string | null>(null)
  let messages = $state<MessageView[]>([])
  let hasMore = $state(false)
  let loadingEarlier = $state(false)
  let draft = $state('')
  // Unsent text stays per conversation in this browser: restored on open, cleared on send.
  // svelte-ignore state_referenced_locally
  const drafts = createDrafts(data.me, () => localStorage)
  let sending = $state(false)
  /** A failure the page shows: the sentence, the server's agent report (if any) and what the page was doing. */
  type PageError = ShownError & { attempted: string }
  let errorText = $state<PageError | null>(null)
  let live = $state<'connecting' | 'live' | 'reconnecting'>('connecting')
  let now = $state(new Date())

  // Presence (Contribute 119f59a4): everyone's status from the live feed; mine is set by this tab's heartbeat.
  let presence = $state<PresenceMap>({})
  // "<name> is typing…" (Contribute 14aea69d): who writes where, from the same feed; each (re)connect sends it afresh.
  let typing = $state<TypingMap>({})
  let typingError = $state<string | null>(null)
  const typingIn = (conversationId: string, threadRootId: string | null) =>
    typingLine(
      typistsIn(typing, conversationId, threadRootId, data.me).map((id) => rowPerson(id).name),
    )
  let presenceError = $state<ShownError | null>(null)
  const presenceFor = (userId: string): PresenceView => presenceOf(presence, userId)
  // My status in the main nav (Contribute e4ef6be1) hears what this page learns about me first.
  const selfPresence = getSelfPresence()
  function tellNav(people: PresenceView[]) {
    const mine = people.find((p) => p.userId === data.me)
    if (mine) selfPresence?.receive(mine)
  }
  // Where I am (plan/phase-multiplayer-presence.md): the open conversation is
  // this page's item — declared on every switch, cleared when none is open.
  const presenceFocus = getPresenceFocus()
  /** Who has which conversation open (the rows' avatars); null while the presence feed is off. */
  const company = getCompanyPresence()

  let listEl = $state<HTMLDivElement | null>(null)
  let composerEl = $state<HTMLTextAreaElement | null>(null)
  let fileInput = $state<HTMLInputElement | null>(null)
  let threadFileInput = $state<HTMLInputElement | null>(null)

  // Sidebar sections (collapsible).
  let channelsOpen = $state(true)
  let dmsOpen = $state(true)

  // Header: who is in the conversation.
  let members = $state<Array<Person & { handle: string }> | null>(null)
  let membersError = $state<PageError | null>(null)
  let membersOpen = $state(false)

  // Threads, reactions, edit/delete, attachments (C2).
  let thread = $state<{ parent: MessageView; replies: MessageView[] } | null>(null)
  let threadDraft = $state('')
  let threadSending = $state(false)
  let threadError = $state<PageError | null>(null)
  let threadListEl = $state<HTMLDivElement | null>(null)
  let editingId = $state<string | null>(null)
  let pickerFor = $state<string | null>(null)
  let deleteTarget = $state<MessageView | null>(null)
  let deleteError = $state<PageError | null>(null)
  /** A file to send; `voiceMs` marks the dictated recording of the text (kept for playback), this long. */
  type PendingFile = {
    key: number
    name: string
    status: 'uploading' | 'ready'
    file?: AttachmentView
    voiceMs?: number
    previewUrl?: string
  }
  let pendingFiles = $state<PendingFile[]>([])
  /** A Drive file to share as a link with the next message (Contribute 80e2808a), per composer. */
  let linkedFile = $state<DriveFileOption | null>(null)
  let threadLinkedFile = $state<DriveFileOption | null>(null)
  let dragging = $state(false)
  let threadPendingFiles = $state<PendingFile[]>([])
  let threadDragging = $state(false)
  let nextKey = 0

  function revokePreview(p: PendingFile) {
    if (p.previewUrl) URL.revokeObjectURL(p.previewUrl)
  }

  function clearPending(list: readonly PendingFile[]) {
    for (const p of list) revokePreview(p)
  }

  // Quoted replies (Contribute 2a58bcc8): what the composer (or the thread's) is replying to, and the jump target.
  let replyingTo = $state<MessageView | null>(null)
  let threadReplyingTo = $state<MessageView | null>(null)
  let threadComposerEl = $state<HTMLTextAreaElement | null>(null)
  let highlightId = $state<string | null>(null)
  let notice = $state<string | null>(null)
  let highlightTimer: ReturnType<typeof setTimeout> | undefined
  /** How far back a quote's jump pages before saying the original isn't loaded. */
  const QUOTE_JUMP_PAGES = 10

  const selected = $derived(conversations.find((c) => c.id === selectedId) ?? null)
  const channels = $derived(conversations.filter((c) => c.kind === 'channel'))
  const dms = $derived(conversations.filter((c) => c.kind === 'dm'))
  const days = $derived(groupByDay(messages, now))
  const people = $derived(data.people)
  /** Names on content: the people shown, plus hidden people (privacy mode) as "Hidden person" — never "Former member". */
  const peopleById = $derived(new Map<string, Person>([...data.hiddenPeople, ...people].map((p) => [p.id, { email: null, ...p }])))
  const others = $derived(people.filter((p) => p.id !== data.me))
  /** Who the composers' @ suggestions offer: the open conversation's members, each by the handle that reaches them. */
  const mentionables = $derived<Mentionable[]>(
    (members ?? []).map((p) => ({
      id: p.id,
      name: personLabel(p),
      handle: p.handle,
      kind: p.kind ?? 'human',
      image: p.image ?? null,
    })),
  )
  const uploading = $derived(pendingFiles.some((f) => f.status === 'uploading'))
  const readyFiles = $derived(
    pendingFiles
      .filter((f) => f.status === 'ready' && f.file && f.voiceMs === undefined)
      .map((f) => f.file as AttachmentView),
  )
  const readyVoice = $derived(
    pendingFiles.flatMap((f) =>
      f.status === 'ready' && f.file && f.voiceMs !== undefined
        ? [{ fileId: f.file.fileId, durationMs: f.voiceMs }]
        : [],
    ),
  )
  const canSend = $derived(
    !sending &&
      !uploading &&
      (draft.trim().length > 0 || readyFiles.length > 0 || readyVoice.length > 0 || linkedFile !== null),
  )
  const threadUploading = $derived(threadPendingFiles.some((f) => f.status === 'uploading'))
  const threadReadyFiles = $derived(
    threadPendingFiles
      .filter((f) => f.status === 'ready' && f.file && f.voiceMs === undefined)
      .map((f) => f.file as AttachmentView),
  )
  const canSendReply = $derived(
    !threadSending &&
      !threadUploading &&
      (threadDraft.trim().length > 0 || threadReadyFiles.length > 0 || threadLinkedFile !== null),
  )

  /** @mention highlighting: people's full and first names, a co-worker's @handle; yours marked as "me". */
  const mentions = $derived({
    names: people.flatMap((p) => p.mentionNames),
    me: people.find((p) => p.id === data.me)?.mentionNames ?? [],
  })

  const rowPerson = (id: string): RowPerson => {
    const p = peopleById.get(id)
    return {
      id,
      name: p ? personLabel(p) : formerMemberLabel(),
      image: p?.image ?? null,
      kind: p?.kind ?? 'human',
    }
  }
  /** A DM's other participants (the row's avatar and the header). */
  const dmOthers = (c: ConversationView) => c.memberIds.filter((u) => u !== data.me).map(rowPerson)

  async function api<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    })
    const body = (await res.json().catch(() => ({}))) as T
    if (!res.ok) throw new MessagesRequestError(body, `request failed (${res.status})`)
    return body
  }

  /** The DM's questions (questions.list with_person / questions.ask through /api/messages/questions). */
  const loadDmQuestions = async (personId: string) =>
    (await api<{ questions: DmQuestion[] }>(`/api/messages/questions/${encodeURIComponent(personId)}`)).questions
  const askDmQuestion = async (personId: string, text: string) => {
    await api(`/api/messages/questions/${encodeURIComponent(personId)}`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    })
  }
  /** Answer inside the DM's pop-up (questions.answer through /api/messages/questions/[personId]/answer). */
  const answerDmQuestion = async (personId: string, questionId: string, text: string) => {
    await api(`/api/messages/questions/${encodeURIComponent(personId)}/answer`, {
      method: 'POST',
      body: JSON.stringify({ question_id: questionId, text }),
    })
  }

  const failure = (err: unknown, attempted: string): PageError => ({
    ...shownFailure(err),
    attempted,
  })

  function scrollToBottom() {
    if (listEl) listEl.scrollTop = listEl.scrollHeight
  }
  const nearBottom = () =>
    !listEl || listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 120

  function setUrl(conversationId: string | null, threadId: string | null) {
    if (!conversationId) return replaceState(resolve('/messages'), {})
    const t = threadId ? `&t=${encodeURIComponent(threadId)}` : ''
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() plus a query string
    replaceState(`${resolve('/messages')}?c=${encodeURIComponent(conversationId)}${t}`, {})
  }

  const returnHref = $derived.by(() => {
    if (!selectedId) return resolve('/messages')
    const t = thread ? `&t=${encodeURIComponent(thread.parent.id)}` : ''
    return `${resolve('/messages')}?c=${encodeURIComponent(selectedId)}${t}`
  })

  // ── conversation selection ──────────────────────────────────────────────
  async function openConversation(id: string, updateUrl = true) {
    selectedId = id
    presenceFocus.set({ kind: 'conversation', id })
    draft = drafts.read(id)
    messages = []
    hasMore = false
    errorText = null
    thread = null
    editingId = null
    pickerFor = null
    clearPending(pendingFiles)
    pendingFiles = []
    linkedFile = null
    clearPending(threadPendingFiles)
    threadPendingFiles = []
    threadLinkedFile = null
    replyingTo = null
    threadReplyingTo = null
    highlightId = null
    notice = null
    members = null
    membersError = null
    membersOpen = false
    now = new Date()
    // The deep link (?c=…) already carries the id on mount, before the router is up.
    if (updateUrl) setUrl(id, null)
    void loadMembers(id)
    try {
      const pageData = await api<{ messages: MessageView[]; hasMore: boolean }>(
        `/api/messages/conversations/${id}/messages`,
      )
      if (selectedId !== id) return
      messages = pageData.messages
      hasMore = pageData.hasMore
      await tick()
      scrollToBottom()
      composerEl?.focus()
      void markRead(id)
      void reportViewing()
    } catch (err) {
      errorText = failure(err, 'Opening a conversation in Messages')
    }
  }

  async function loadMembers(id: string) {
    try {
      const { members: list } = await api<{ members: Array<Person & { handle: string }> }>(
        `/api/messages/conversations/${id}/members`,
      )
      if (selectedId === id) members = list
    } catch (err) {
      if (selectedId === id)
        membersError = failure(err, 'Loading the conversation’s members in Messages')
    }
  }

  function closeConversation() {
    selectedId = null
    errorText = null
    presenceFocus.set(null)
    thread = null
    clearPending(pendingFiles)
    pendingFiles = []
    linkedFile = null
    clearPending(threadPendingFiles)
    threadPendingFiles = []
    threadLinkedFile = null
    setUrl(null, null)
    void reportViewing()
  }

  async function markRead(id: string) {
    setConversations(setUnread(conversations, id, 0))
    await api(`/api/messages/conversations/${id}/read`, { method: 'POST' }).catch(
      (err: unknown) => {
        console.error('[messages] mark read failed', err)
      },
    )
  }

  /** One older page above the current ones, keeping what is on screen where it is; true = a page came in. */
  async function loadEarlier(): Promise<boolean> {
    if (!selectedId || messages.length === 0 || !hasMore || loadingEarlier) return false
    loadingEarlier = true
    const id = selectedId
    const before = listEl ? listEl.scrollHeight - listEl.scrollTop : 0
    try {
      const older = await api<{ messages: MessageView[]; hasMore: boolean }>(
        `/api/messages/conversations/${id}/messages?before=${encodeURIComponent(messages[0].id)}`,
      )
      if (selectedId !== id) return false
      messages = mergeMessages(messages, older.messages)
      hasMore = older.hasMore
      await tick()
      if (listEl) listEl.scrollTop = listEl.scrollHeight - before
      return older.messages.length > 0
    } catch (err) {
      errorText = failure(err, 'Loading earlier messages in Messages')
      return false
    } finally {
      loadingEarlier = false
    }
  }

  // ── composer + attachments ──────────────────────────────────────────────
  async function send() {
    const body = draft
    const id = selectedId
    if (!id || !canSend) return
    sending = true
    errorText = null
    try {
      const attachmentIds = readyFiles.map((f) => f.fileId)
      const voiceClips = readyVoice
      const { message: posted } = await api<{ message: MessageView }>(
        `/api/messages/conversations/${id}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            body,
            replyToId: replyingTo?.id ?? null,
            attachmentIds,
            voiceClips,
            fileLinkId: linkedFile?.id ?? null,
          }),
        },
      )
      drafts.clear(id)
      // Switched away while sending: that conversation's restored draft stays.
      if (selectedId === id) draft = ''
      const sentIds = new Set([...attachmentIds, ...voiceClips.map((v) => v.fileId)])
      pendingFiles = pendingFiles.filter((p) => {
        if (p.file && sentIds.has(p.file.fileId)) {
          revokePreview(p)
          return false
        }
        return true
      })
      replyingTo = null
      linkedFile = null
      now = new Date()
      messages = mergeMessages(messages, [posted])
      await tick()
      scrollToBottom()
    } catch (err) {
      errorText = failure(err, 'Sending a message in Messages')
    } finally {
      sending = false
      composerEl?.focus()
    }
  }

  function getPending(target: 'log' | 'thread'): PendingFile[] {
    return target === 'thread' ? threadPendingFiles : pendingFiles
  }

  function setPending(target: 'log' | 'thread', next: PendingFile[]) {
    if (target === 'thread') threadPendingFiles = next
    else pendingFiles = next
  }

  function setTargetError(target: 'log' | 'thread', err: PageError | null) {
    if (target === 'thread') threadError = err
    else errorText = err
  }

  function removePending(key: number, target: 'log' | 'thread') {
    const list = getPending(target)
    const item = list.find((x) => x.key === key)
    if (item) revokePreview(item)
    setPending(
      target,
      list.filter((x) => x.key !== key),
    )
  }

  /** Uploads into the conversation's Drive folder; each file succeeds or fails on its own. */
  async function attach(files: File[], target: 'log' | 'thread' = 'log') {
    const id = selectedId
    const parentId = target === 'thread' ? (thread?.parent.id ?? null) : null
    if (!id || files.length === 0 || (target === 'thread' && !parentId)) return
    setTargetError(target, null)
    const batch: PendingFile[] = files.map((f) => ({
      key: ++nextKey,
      name: f.name,
      status: 'uploading',
      previewUrl: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined,
    }))
    const keys = batch.map((b) => b.key)
    setPending(target, [...getPending(target), ...batch])
    const form = new FormData()
    for (const f of files) form.append('file', f)
    try {
      const res = await fetch(`/api/messages/conversations/${id}/attachments`, {
        method: 'POST',
        body: form,
      })
      const body = (await res.json().catch(() => ({}))) as {
        uploaded?: AttachmentView[]
        errors?: string[]
        error?: string
      }
      if (!res.ok) throw new MessagesRequestError(body, `upload failed (${res.status})`)
      if (selectedId !== id || (target === 'thread' && thread?.parent.id !== parentId)) {
        clearPending(batch)
        return
      }
      const { next, dropped } = matchUploadedAttachments(
        getPending(target),
        keys,
        body.uploaded ?? [],
      )
      clearPending(dropped)
      setPending(target, next)
      if (body.errors?.length) {
        setTargetError(target, {
          error: body.errors.join(' '),
          agent: null,
          attempted: 'Uploading attachments in Messages',
        })
      }
    } catch (err) {
      clearPending(batch)
      if (selectedId === id && (target !== 'thread' || thread?.parent.id === parentId)) {
        setPending(
          target,
          getPending(target).filter((p) => !keys.includes(p.key)),
        )
        setTargetError(target, failure(err, 'Uploading attachments in Messages'))
      }
    }
  }

  /** The dictated recording of what was just appended to the draft: uploaded now, sent with the message, played above it. */
  async function attachVoice(recording: VoiceRecording) {
    const id = selectedId
    if (!id) return
    errorText = null
    const key = ++nextKey
    const voiceMs = Math.max(1, Math.round(recording.durationMs))
    pendingFiles = [...pendingFiles, { key, name: msg.messages_voice_attachment(), status: 'uploading', voiceMs }]
    try {
      const file = await uploadVoiceRecording(id, recording.clip)
      if (selectedId !== id) return
      pendingFiles = pendingFiles.map((p) =>
        p.key === key ? { ...p, status: 'ready' as const, file } : p,
      )
    } catch (err) {
      pendingFiles = pendingFiles.filter((p) => p.key !== key)
      const shown = failure(err, 'Keeping a dictated recording as a voice message in Messages')
      errorText = {
        ...shown,
        error: msg.messages_page_recording_not_kept({ error: shown.error }),
      }
    }
  }

  function onPickFiles(e: Event, target: 'log' | 'thread' = 'log') {
    const input = e.currentTarget as HTMLInputElement
    void attach([...(input.files ?? [])], target)
    input.value = ''
  }

  function onDragOver(e: DragEvent, target: 'log' | 'thread' = 'log') {
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault()
      if (target === 'thread') threadDragging = true
      else dragging = true
    }
  }

  function onDrop(e: DragEvent, target: 'log' | 'thread' = 'log') {
    e.preventDefault()
    if (target === 'thread') threadDragging = false
    else dragging = false
    void attach([...(e.dataTransfer?.files ?? [])], target)
  }

  function onPaste(e: ClipboardEvent, target: 'log' | 'thread' = 'log') {
    const files = clipboardFiles(e.clipboardData)
    if (files.length === 0) return
    e.preventDefault()
    void attach(files, target)
  }

  // ── threads ─────────────────────────────────────────────────────────────
  async function openThread(parentId: string, updateUrl = true) {
    threadError = null
    threadDraft = ''
    threadReplyingTo = null
    clearPending(threadPendingFiles)
    threadPendingFiles = []
    threadLinkedFile = null
    pickerFor = null
    try {
      const t = await api<{ parent: MessageView; replies: MessageView[] }>(
        `/api/messages/messages/${parentId}/thread`,
      )
      thread = t
      if (updateUrl) setUrl(selectedId, parentId)
      await tick()
      if (threadListEl) threadListEl.scrollTop = threadListEl.scrollHeight
    } catch (err) {
      errorText = failure(err, 'Opening a thread in Messages')
    }
  }

  function closeThread() {
    thread = null
    threadReplyingTo = null
    clearPending(threadPendingFiles)
    threadPendingFiles = []
    threadLinkedFile = null
    setUrl(selectedId, null)
  }

  async function sendReply() {
    if (!thread || !selectedId || !canSendReply) return
    threadSending = true
    threadError = null
    const parentId = thread.parent.id
    const attachmentIds = threadReadyFiles.map((f) => f.fileId)
    try {
      const { message: reply, parent } = await api<{
        message: MessageView
        parent: MessageView | null
      }>(`/api/messages/conversations/${selectedId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          body: threadDraft,
          parentId,
          replyToId: threadReplyingTo?.id ?? null,
          attachmentIds,
          fileLinkId: threadLinkedFile?.id ?? null,
        }),
      })
      threadDraft = ''
      threadReplyingTo = null
      threadLinkedFile = null
      const sentIds = new Set(attachmentIds)
      threadPendingFiles = threadPendingFiles.filter((p) => {
        if (p.file && sentIds.has(p.file.fileId)) {
          revokePreview(p)
          return false
        }
        return true
      })
      now = new Date()
      applyLocal({ action: 'created', message: reply, parent, unread: 0 })
      await tick()
      if (threadListEl) threadListEl.scrollTop = threadListEl.scrollHeight
    } catch (err) {
      threadError = failure(err, 'Replying in a thread in Messages')
    } finally {
      threadSending = false
    }
  }

  /** Folds a frame (live or our own) into the log, the open thread and its parent. */
  function applyLocal(f: MessageFrame) {
    // A pending reply follows its original: edited, the preview updates; deleted, the reply is dropped.
    if (f.action === 'edited' || f.action === 'deleted') {
      const gone = f.action === 'deleted'
      if (replyingTo?.id === f.message.id) replyingTo = gone ? null : f.message
      if (threadReplyingTo?.id === f.message.id) threadReplyingTo = gone ? null : f.message
    }
    const t = thread
    const out = applyFrame(messages, t ? { parentId: t.parent.id, replies: t.replies } : null, f)
    messages = out.log
    if (t) {
      let parent = t.parent
      if (f.message.id === parent.id) parent = f.message
      if (f.parent && f.parent.id === parent.id) parent = f.parent
      thread = { parent, replies: out.replies ?? t.replies }
    }
  }

  // ── quoted replies ──────────────────────────────────────────────────────
  /** "Reply": quote `m` in the composer of the pane it was picked in (the log's or the thread's). */
  async function startQuote(m: MessageView, where: 'log' | 'thread') {
    pickerFor = null
    notice = null
    if (where === 'thread') threadReplyingTo = m
    else replyingTo = m
    await tick()
    ;(where === 'thread' ? threadComposerEl : composerEl)?.focus()
  }

  const rowSelector = (scope: 'messages-item' | 'thread-item', id: string) =>
    `[data-testid="${scope}"][data-id="${CSS.escape(id)}"]`

  function highlight(el: HTMLElement, id: string) {
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.focus({ preventScroll: true })
    highlightId = id
    clearTimeout(highlightTimer)
    highlightTimer = setTimeout(() => (highlightId = null), 1600)
  }

  /**
   * A quote was clicked: scroll to the original and mark it briefly. A thread
   * reply opens its thread; an original further back pages in older history
   * (up to QUOTE_JUMP_PAGES) and otherwise says it isn't loaded.
   */
  async function jumpToQuote(q: Quote) {
    notice = null
    if (q.deleted) return
    await jumpToMessage(q)
  }

  /** messages.search for the open conversation (the search box's client). */
  function searchOpen(query: string): Promise<SearchResultView> {
    if (!selectedId) throw new Error('no conversation is open')
    return api<SearchResultView>(
      `/api/messages/conversations/${selectedId}/search?q=${encodeURIComponent(query)}`,
    )
  }

  function jumpToHit(hit: SearchHitView) {
    void jumpToMessage(hit.message)
  }

  /** Scrolls to a message of the open conversation (a thread reply opens its thread), paging back as far as QUOTE_JUMP_PAGES. */
  async function jumpToMessage(q: { id: string; parentId: string | null }) {
    notice = null
    if (q.parentId !== null) {
      if (thread?.parent.id !== q.parentId) await openThread(q.parentId)
      await tick()
      const el = threadListEl?.querySelector<HTMLElement>(rowSelector('thread-item', q.id))
      if (el) highlight(el, q.id)
      else notice = msg.messages_page_quote_gone_thread()
      return
    }
    const id = selectedId
    let pages = 0
    while (
      !messages.some((m) => m.id === q.id) &&
      hasMore &&
      pages < QUOTE_JUMP_PAGES &&
      selectedId === id
    ) {
      await loadEarlier()
      pages++
    }
    if (selectedId !== id) return
    await tick()
    const el = listEl?.querySelector<HTMLElement>(rowSelector('messages-item', q.id))
    if (el) highlight(el, q.id)
    else notice = msg.messages_page_quote_too_far()
  }

  // ── reactions, edit, delete ─────────────────────────────────────────────
  async function react(m: MessageView, emoji: string) {
    pickerFor = null
    try {
      const { message: updated } = await api<{ message: MessageView }>(
        `/api/messages/messages/${m.id}/reactions`,
        {
          method: 'POST',
          body: JSON.stringify({ emoji }),
        },
      )
      applyLocal({ action: 'reacted', message: updated, parent: null, unread: 0 })
    } catch (err) {
      errorText = failure(err, 'Reacting to a message in Messages')
    }
  }

  function startEdit(m: MessageView) {
    editingId = m.id
    pickerFor = null
  }

  async function saveEdit(m: MessageView, body: string) {
    try {
      await api(`/api/messages/messages/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ body }),
      })
      applyLocal({
        action: 'edited',
        message: { ...m, body: body.trim(), voiceSummary: null, editedAt: new Date().toISOString() },
        parent: null,
        unread: 0,
      })
      editingId = null
    } catch (err) {
      errorText = failure(err, 'Editing a message in Messages')
    }
  }

  async function confirmDelete() {
    const m = deleteTarget
    if (!m) return
    deleteError = null
    try {
      await api(`/api/messages/messages/${m.id}`, { method: 'DELETE' })
      applyLocal({
        action: 'deleted',
        message: { ...m, deleted: true, body: '', reactions: [], attachments: [], voice: [], voiceSummary: null },
        parent: null,
        unread: 0,
      })
      deleteTarget = null
    } catch (err) {
      deleteError = failure(err, 'Deleting a message in Messages')
    }
  }

  const canEdit = (m: MessageView) => !m.deleted && !m.call && m.authorId === data.me
  const canDelete = (m: MessageView) =>
    !m.deleted && (m.authorId === data.me || (data.moderator && selected?.kind === 'channel'))

  // ── live stream ─────────────────────────────────────────────────────────
  let stream: ResumableStream | null = null
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let clock: ReturnType<typeof setInterval> | undefined

  async function onMessageFrame(f: MessageFrame) {
    const cid = f.message.conversationId
    if (!conversations.some((c) => c.id === cid)) await refreshConversations()
    if (cid === selectedId) {
      const stick = nearBottom()
      now = new Date()
      applyLocal(f)
      if (
        f.action === 'created' &&
        f.message.authorId !== data.me &&
        document.visibilityState === 'visible'
      ) {
        if (f.unread > 0) void markRead(cid)
      }
      await tick()
      if (stick && f.message.parentId === null) scrollToBottom()
      if (thread && f.message.parentId === thread.parent.id && threadListEl)
        threadListEl.scrollTop = threadListEl.scrollHeight
    } else {
      setConversations(setUnread(conversations, cid, f.unread))
    }
  }

  /** Naming a group chat (wish 2734a371): the header's inline field, null while closed. */
  let renaming = $state<{ id: string; name: string } | null>(null)
  let renameSaving = $state(false)
  let renameEl = $state<HTMLInputElement | null>(null)
  async function startRename(c: ConversationView) {
    renaming = { id: c.id, name: c.named ? c.title : '' }
    await tick()
    renameEl?.focus()
  }
  async function saveRename(e: SubmitEvent) {
    e.preventDefault()
    if (!renaming || renameSaving) return
    renameSaving = true
    try {
      const { conversation } = await api<{ conversation: ConversationView }>(
        `/api/messages/conversations/${renaming.id}/name`,
        { method: 'PUT', body: JSON.stringify({ name: renaming.name }) },
      )
      setConversations(upsertConversation(conversations, conversation))
      renaming = null
    } catch (err) {
      errorText = failure(err, 'Naming the group chat in Messages')
    } finally {
      renameSaving = false
    }
  }

  async function refreshConversations() {
    const fresh = await api<{ conversations: ConversationView[]; hidden: HiddenChannelView[] }>('/api/messages/conversations')
    setConversations(fresh.conversations)
    hidden = fresh.hidden
  }

  // ── hiding and deleting a conversation (wish 6fe38055) ───────────────────
  /** The conversation the confirm is about; `everyone`: gone for all, otherwise only from my list. */
  let chatDelete = $state<{ conversation: ConversationView; everyone: boolean } | null>(null)
  let chatDeleteError = $state<PageError | null>(null)
  let chatDeleting = $state(false)
  /** What this tab is taking off the list itself: its own live frame needs no explanation. */
  let leavingId: string | null = null
  /** What a chosen menu entry does once the menu has closed (focus would jump back to the menu's button). */
  let afterChatMenu: (() => void) | null = null

  function chatMenuClosed(e: Event) {
    const run = afterChatMenu
    afterChatMenu = null
    if (!run) return
    e.preventDefault()
    run()
  }

  function askChatDelete(conversation: ConversationView, everyone: boolean) {
    chatDeleteError = null
    chatDelete = { conversation, everyone }
  }

  function dropConversation(id: string) {
    setConversations(conversations.filter((c) => c.id !== id))
    if (selectedId === id) closeConversation()
  }

  async function confirmChatDelete() {
    if (!chatDelete || chatDeleting) return
    const { conversation, everyone } = chatDelete
    chatDeleting = true
    chatDeleteError = null
    leavingId = conversation.id
    try {
      await api(
        `/api/messages/conversations/${conversation.id}${everyone ? '' : '/hide'}`,
        { method: everyone ? 'DELETE' : 'POST' },
      )
      drafts.clear(conversation.id)
      dropConversation(conversation.id)
      chatDelete = null
    } catch (err) {
      chatDeleteError = failure(err, 'Deleting a chat in Messages')
    } finally {
      leavingId = null
      chatDeleting = false
    }
  }

  /** A channel off my list: nothing is lost, so nothing is asked; Hidden channels brings it back. */
  async function hideChannel(c: ConversationView) {
    leavingId = c.id
    try {
      await api(`/api/messages/conversations/${c.id}/hide`, { method: 'POST' })
      hidden = [...hidden.filter((h) => h.id !== c.id), { id: c.id, title: c.title, topic: c.topic, private: c.private }].sort(
        (a, b) => a.title.localeCompare(b.title),
      )
      dropConversation(c.id)
    } catch (err) {
      errorText = failure(err, 'Hiding a channel in Messages')
    } finally {
      leavingId = null
    }
  }

  async function showChannel(id: string) {
    try {
      const { conversation } = await api<{ conversation: ConversationView }>(
        `/api/messages/conversations/${id}/hide`,
        { method: 'DELETE' },
      )
      hidden = hidden.filter((h) => h.id !== id)
      setConversations(upsertConversation(conversations, conversation))
      void openConversation(id)
    } catch (err) {
      errorText = failure(err, 'Showing a hidden channel in Messages')
    }
  }

  /** Reads the list again; a conversation that was open and is gone closes, saying so. */
  async function syncList() {
    try {
      await refreshConversations()
    } catch (err) {
      console.error('[messages] reading the list again failed', err)
      return
    }
    if (selectedId && !conversations.some((c) => c.id === selectedId)) closeGone()
  }

  function closeGone() {
    closeConversation()
    errorText = { error: msg.messages_page_link_gone(), agent: null, attempted: 'Reading a conversation in Messages' }
  }

  /** The live feed: deleted for everyone, or taken off my list in another tab. */
  function onRemoved(id: string) {
    if (leavingId === id) return
    const wasOpen = selectedId === id
    dropConversation(id)
    if (wasOpen) closeGone()
    void syncList()
  }

  function connect() {
    stream = new ResumableStream({
      url: (after) => `/api/messages/stream?after=${after}`,
      initialCursor: data.cursor,
      events: [
        'message',
        'conversation',
        'read',
        'presence',
        'presence-error',
        'typing',
        'typing-error',
      ],
      onStatus: (status) => {
        // A removal is not in the event log: after a gap the list is read again.
        if (status === 'live' && live === 'reconnecting') void syncList()
        live = status
        if (status === 'live') typing = {}
      },
      onEvent: (type, payload) => {
        if (type === 'message') void onMessageFrame(payload as MessageFrame)
        else if (type === 'conversation') {
          const { conversation } = payload as { conversation: ConversationView }
          setConversations(upsertConversation(conversations, conversation))
        } else if (type === 'read') {
          const { conversationId, unread, removed } = payload as { conversationId: string; unread: number; removed?: boolean }
          if (removed) onRemoved(conversationId)
          else setConversations(setUnread(conversations, conversationId, unread))
        } else if (type === 'presence') {
          const frame = payload as PresenceFrame
          presence = applyPresence(presence, frame)
          presenceError = null
          tellNav(frame.people)
        } else if (type === 'presence-error') {
          presenceError = { error: (payload as { error: string }).error, agent: null }
        } else if (type === 'typing') {
          typing = applyTyping(typing, payload as TypingFrame)
          typingError = null
        } else if (type === 'typing-error') {
          typingError = (payload as { error: string }).error
        }
      },
    })
    stream.connect()
  }

  /** A phone that slept may have dropped the live feed: pick it up after the last event seen. */
  function onOnline() {
    stream?.resume()
  }

  async function reportViewing() {
    const conversationId = document.visibilityState === 'visible' ? selectedId : null
    await fetch('/api/messages/viewing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId }),
      keepalive: true,
    }).catch(() => {})
  }

  function onVisibility() {
    if (document.visibilityState === 'visible') stream?.resume()
    void reportViewing()
    if (document.visibilityState === 'visible' && selectedId && selected && selected.unread > 0) {
      void markRead(selectedId)
    }
  }

  /** Esc closes the reaction picker, then the members list, then cancels a pending reply. */
  function onWindowKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented) return
    if (pickerFor) pickerFor = null
    else if (membersOpen) membersOpen = false
    else if (threadReplyingTo && document.activeElement === threadComposerEl)
      threadReplyingTo = null
    else if (replyingTo) replyingTo = null
  }

  onMount(() => {
    connect()
    heartbeat = setInterval(() => void reportViewing(), 20_000)
    // "2h ago" / "Today" stay true while the page is open.
    clock = setInterval(() => (now = new Date()), 60_000)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    void syncAppBadge(totalUnread(conversations))
    const initial = page.url.searchParams.get('c')
    const initialThread = page.url.searchParams.get('t')
    if (initial && conversations.some((c) => c.id === initial)) {
      void openConversation(initial, false).then(() => {
        if (initialThread) void openThread(initialThread, false)
      })
    }
  })

  /**
   * A link to a conversation while Messages is already open (the bell, a tapped notification: on an
   * iPhone the service worker hands the address to the open app): the page stays, so onMount does not
   * run again and the link is followed here (wish c32bd6fd). A co-worker's profile opening or closing
   * over the page is a navigation too, but not to a conversation.
   */
  afterNavigate(({ from, to }) => {
    if (!from || !to || from.url.pathname !== to.url.pathname) return
    if (from.url.searchParams.get('coworker') !== to.url.searchParams.get('coworker')) return
    const id = to.url.searchParams.get('c')
    if (id) void followLink(id, to.url.searchParams.get('t'))
  })

  async function followLink(id: string, threadId: string | null) {
    if (!conversations.some((c) => c.id === id)) {
      try {
        await refreshConversations()
      } catch (err) {
        errorText = failure(err, 'Opening a linked conversation in Messages')
        return
      }
      if (!conversations.some((c) => c.id === id)) {
        errorText = { error: msg.messages_page_link_gone(), agent: null, attempted: 'Opening a linked conversation in Messages' }
        return
      }
    }
    if (selectedId !== id) await openConversation(id, false)
    if (threadId && thread?.parent.id !== threadId) await openThread(threadId, false)
  }

  onDestroy(() => {
    clearPending(pendingFiles)
    clearPending(threadPendingFiles)
    stream?.close()
    if (heartbeat) clearInterval(heartbeat)
    if (clock) clearInterval(clock)
    clearTimeout(highlightTimer)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      selectedId = null
      void reportViewing()
    }
    presenceFocus.set(null)
  })

  // ── new channel / new message dialogs ───────────────────────────────────
  let channelOpen = $state(false)
  let channelName = $state('')
  let channelTopic = $state('')
  let channelPrivate = $state(false)
  let channelPeople = $state<string[]>([])
  let channelGroups = $state<string[]>([])
  let channelError = $state<PageError | null>(null)

  function openNewChannel() {
    channelName = ''
    channelTopic = ''
    channelPrivate = false
    channelPeople = []
    channelGroups = []
    channelError = null
    channelOpen = true
  }

  async function createChannel(e: SubmitEvent) {
    e.preventDefault()
    channelError = null
    try {
      const { conversation } = await api<{ conversation: ConversationView }>(
        '/api/messages/channels',
        {
          method: 'POST',
          body: JSON.stringify({
            name: channelName,
            topic: channelTopic,
            private: channelPrivate,
            userIds: channelPrivate ? channelPeople : [],
            groupIds: channelPrivate ? channelGroups : [],
          }),
        },
      )
      setConversations(upsertConversation(conversations, conversation))
      channelOpen = false
      void openConversation(conversation.id)
    } catch (err) {
      channelError = failure(err, 'Creating a channel in Messages')
    }
  }

  let dmOpen = $state(false)
  let dmPeople = $state<string[]>([])
  let dmFilter = $state('')
  let dmError = $state<PageError | null>(null)
  const dmCandidates = $derived(
    others.filter((p) =>
      `${p.name} ${p.email ?? ''}`.toLowerCase().includes(dmFilter.trim().toLowerCase()),
    ),
  )

  function openNewDm() {
    dmPeople = []
    dmFilter = ''
    dmError = null
    dmOpen = true
  }

  async function startDm(e: SubmitEvent) {
    e.preventDefault()
    dmError = null
    try {
      const { conversation } = await api<{ conversation: ConversationView }>('/api/messages/dms', {
        method: 'POST',
        body: JSON.stringify({ userIds: dmPeople }),
      })
      setConversations(upsertConversation(conversations, conversation))
      dmOpen = false
      void openConversation(conversation.id)
    } catch (err) {
      dmError = failure(err, 'Starting a direct message in Messages')
    }
  }

  const membersLabel = (n: number) => (n === 1 ? msg.messages_page_members_one({ count: n }) : msg.messages_page_members_many({ count: n }))
  const placeholder = $derived(
    selected
      ? selected.kind === 'channel'
        ? msg.messages_page_placeholder_channel({ name: selected.title })
        : msg.messages_page_placeholder_dm({ name: selected.title })
      : '',
  )
</script>

<svelte:head><title>{docTitle(msg.messages_page_title())}</title></svelte:head>
<svelte:window onkeydown={onWindowKey} />

<!-- "<name> is typing…" above a composer; the live region stays in place so screen readers hear it start. -->
{#snippet typingNote(line: string, testid: string)}
  <p
    class="h-5 truncate px-5 text-xs text-muted-foreground"
    aria-live="polite"
    data-testid={testid}
  >
    {#if typingError}<span data-testid="{testid}-error">{typingError}</span>{:else}{line}{/if}
  </p>
{/snippet}

{#snippet conversationRow(c: ConversationView)}
  <ConversationRow
    conversation={c}
    current={c.id === selectedId}
    dmWith={c.kind === 'dm' ? dmOthers(c) : []}
    presenceOf={presenceFor}
    {now}
    {company}
    onopen={() => openConversation(c.id)}
  />
{/snippet}

{#snippet sectionHeader(
  label: string,
  open: boolean,
  ontoggle: () => void,
  addLabel: string,
  addTestid: string,
  onadd: () => void,
)}
  <!-- The same 24px icon slot and gap as the rows below: carets, #, plus, avatars and the question mark on one line. -->
  <div class="group/section flex items-center gap-1 pr-1">
    <Button
      variant="ghost"
      class="min-w-0 flex-1 justify-start gap-2.5 text-foreground/70 aria-expanded:bg-transparent"
      aria-expanded={open}
      onclick={ontoggle}
    >
      <span class="flex size-6 shrink-0 items-center justify-center">
        <ChevronDown class={['transition-transform', open ? '' : '-rotate-90']} aria-hidden="true" />
      </span>
      <span class="truncate">{label}</span>
    </Button>
    <Button variant="ghost" size="icon-xs" class="shrink-0 text-foreground/60 hover:bg-foreground/[0.08]"
      aria-label={addLabel}
      title={addLabel}
      data-testid={addTestid}
      onclick={onadd}><Plus /></Button
    >
  </div>
{/snippet}

<div
  class="flex h-full min-h-0 w-full flex-1 overflow-clip bg-background"
  data-testid="messages-panel"
>
  <!-- ── Sidebar: channels and direct messages (on phones: the whole page until one is open) ── -->
  <nav
    class={[
      'min-h-0 w-full shrink-0 flex-col border-border bg-foreground/[0.025] @lg:flex @lg:w-[300px] @lg:border-r',
      selectedId ? 'hidden' : 'flex',
    ]}
    aria-label={msg.messages_page_conversations()}
    data-testid="messages-list"
  >
    <!-- The one title slot (core PageTitle, owner 2026-12-20): mark + title in the pane's first
         80px row, 24px from its left and top edges, new message on the right, the hairline under it. The
         live state is a dot here (its words are the tooltip and the accessible name) so the row
         keeps one line in the 300px list (260px wrapped it by a few pixels, owner 2026-12-20). -->
    <PageTitle title={msg.messages_page_title()} part="messages" class="border-b border-border px-6">
      {#snippet actions()}
        {@const liveWords =
          live === 'live'
            ? msg.messages_page_live()
            : live === 'connecting'
              ? msg.messages_page_connecting()
              : msg.messages_page_reconnecting()}
        <span
          class="flex size-4 items-center justify-center"
          data-testid="messages-live"
          data-state={live}
          title="{liveWords} · {msg.messages_page_live_title()}"
        >
          <span
            class={[
              'size-1.5 rounded-full',
              live === 'live' ? 'bg-emerald-500' : 'animate-pulse bg-amber-500',
            ]}
            aria-hidden="true"
          ></span>
          <span class="sr-only">{liveWords}</span>
        </span>
        <Button
          variant="outline"
          size="icon"
          aria-label={msg.messages_dm_new()}
          title={msg.messages_dm_new()}
          data-testid="messages-compose"
          onclick={openNewDm}><SquarePen /></Button
        >
      {/snippet}
    </PageTitle>

    <NotificationsBanner />

    <div class="min-h-0 flex-1 overflow-y-auto overscroll-none px-2 py-3">
      {@render sectionHeader(
        msg.messages_page_channels(),
        channelsOpen,
        () => (channelsOpen = !channelsOpen),
        msg.messages_page_add_channel(),
        'messages-new-channel',
        openNewChannel,
      )}
      {#if channelsOpen}
        <ul class="mt-0.5 flex flex-col gap-px" data-testid="messages-channels">
          {#each channels as c (c.id)}{@render conversationRow(c)}{/each}
          <li>
            <Button
              variant="ghost"
              class="w-full justify-start gap-2.5 text-foreground/60"
              data-testid="messages-add-channel-row"
              onclick={openNewChannel}
            >
              <span class="flex size-6 shrink-0 items-center justify-center"><Plus aria-hidden="true" /></span>
              {msg.messages_page_add_channel()}
            </Button>
          </li>
          {#if hidden.length > 0}
            <li>
              <Button
                variant="ghost"
                class="w-full justify-start gap-2.5 text-foreground/60 aria-expanded:bg-transparent"
                aria-expanded={hiddenOpen}
                data-testid="messages-hidden-toggle"
                onclick={() => (hiddenOpen = !hiddenOpen)}
              >
                <span class="flex size-6 shrink-0 items-center justify-center"><EyeOff aria-hidden="true" /></span>
                <span class="min-w-0 truncate">{msg.messages_page_hidden_channels()}</span>
                <span class="ml-auto tabular-nums">{hidden.length}</span>
              </Button>
            </li>
            {#if hiddenOpen}
              {#each hidden as h (h.id)}
                <li>
                  <Button
                    variant="ghost"
                    class="w-full min-w-0 justify-start gap-2.5 text-foreground/60"
                    title={msg.messages_page_show_channel({ name: h.title })}
                    data-testid="messages-hidden-channel"
                    onclick={() => showChannel(h.id)}
                  >
                    <span class="flex size-6 shrink-0 items-center justify-center"
                      >{#if h.private}<Lock aria-hidden="true" />{:else}<Hash aria-hidden="true" />{/if}</span
                    >
                    <span class="min-w-0 truncate">{h.title}</span>
                    <span class="ml-auto shrink-0 text-xs">{msg.messages_page_show()}</span>
                  </Button>
                </li>
              {/each}
            {/if}
          {/if}
        </ul>
      {/if}

      <div class="mt-4">
        {@render sectionHeader(
          msg.messages_page_direct_messages(),
          dmsOpen,
          () => (dmsOpen = !dmsOpen),
          msg.messages_dm_new(),
          'messages-new-dm',
          openNewDm,
        )}
      </div>
      {#if dmsOpen}
        <ul class="mt-0.5 flex flex-col gap-px" data-testid="messages-dms">
          {#each dms as c (c.id)}{@render conversationRow(c)}{/each}
          {#if dms.length === 0}
            <li class="py-1 pr-2 pl-12 text-xs text-muted-foreground">{msg.messages_page_no_dms()}</li>
          {/if}
        </ul>
      {/if}

      <!-- Questions for colleagues live with Messages now (wish b3333130): the page keeps its address. -->
      <Button
        href={resolve('/m/memory/questions')}
        variant="ghost"
        class="mt-4 w-full justify-start gap-2.5 text-foreground/70"
        data-testid="messages-questions-link"
      >
        <span class="flex size-6 shrink-0 items-center justify-center"><MessageCircleQuestion aria-hidden="true" /></span>
        {msg.messages_questions_to_members()}
      </Button>
    </div>

    <!-- With a conversation open its message box shows what failed; without one, the list does. -->
    {#if errorText && !selected}
      <ErrorNotice
        class="shrink-0 border-t border-border px-3 py-2.5 text-xs"
        error={errorText.error}
        agent={errorText.agent}
        attempted={errorText.attempted}
        testid="messages-list-error"
      />
    {/if}
    <!-- My status lives in the main sidebar now (round 6, X5); only a broken status feed shows here. -->
    {#if presenceError}
      <ErrorNotice
        class="shrink-0 border-t border-border px-3 py-2.5 text-xs"
        error={presenceError.error}
        agent={presenceError.agent}
        attempted="Loading everyone's status (presence)"
        testid="messages-presence-error"
      />
    {/if}
  </nav>

  <!-- ── The conversation (below xl, an open thread takes its place) ── -->
  <section
    class={[
      'min-h-0 min-w-0 flex-1 flex-col',
      thread ? 'hidden @5xl:flex' : selectedId ? 'flex' : 'hidden @lg:flex',
    ]}
    aria-label={msg.messages_page_conversation()}
    data-testid="messages-conversation-view"
  >
    {#if selected}
      {@const dmWith = selected.kind === 'dm' ? dmOthers(selected) : []}
      <header class="flex h-20 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-5">
        <Button variant="ghost" size="icon" class="-ml-1 text-muted-foreground @lg:hidden"
          aria-label={msg.messages_page_back()}
          data-testid="messages-back"
          onclick={closeConversation}><ArrowLeft /></Button
        >
        {#if selected.kind === 'dm' && dmWith.length === 1}
          <UserAvatar
            name={dmWith[0].name}
            image={dmWith[0].image}
            size="sm"
            presence={presenceFor(dmWith[0].id)}
            {now}
            dotTestid="messages-header-presence"
          />
        {/if}
        <div class="min-w-0 flex-1">
          <Heading
            level={3}
            as="h2"
            class="gap-1"
            data-testid="messages-title"
          >
            {#if selected.kind === 'channel'}
              {#if selected.private}<Lock
                  class="size-4 shrink-0"
                  aria-label={msg.messages_channel_private()}
                />{:else}<Hash class="size-4 shrink-0" aria-hidden="true" />{/if}
            {/if}
            {#if renaming && renaming.id === selected.id}
              <form class="flex min-w-0 items-center gap-1" onsubmit={saveRename} data-testid="messages-rename-form">
                <Input
                  bind:ref={renameEl}
                  class="font-normal"
                  dictation={false}
                  aria-label={msg.messages_page_rename_label()}
                  placeholder={msg.messages_page_rename()}
                  maxlength={80}
                  bind:value={renaming.name}
                  onkeydown={(e) => {
                    if (e.key === 'Escape') renaming = null
                  }}
                  data-testid="messages-rename-input"
                />
                <Button type="submit" variant="outline" size="xs" disabled={renameSaving}
                  >{msg.messages_save()}</Button
                >
              </form>
            {:else}
              <span class="truncate">{selected.title}</span>
            {/if}
            {#if selected.kind === 'dm' && dmWith.length === 1 && dmWith[0].kind === 'coworker'}
              <AiMark testid="messages-title-ai" />
              <a
                href={resolve('/(nucleus)/settings/org/[id]', { id: dmWith[0].id })}
                class="shrink-0 rounded-sm text-xs font-normal text-muted-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                data-testid="messages-title-profile">{msg.coworkers_profile()}</a
              >
            {/if}
          </Heading>
          {#if selected.topic}
            <p class="truncate text-xs text-muted-foreground" data-testid="messages-topic">
              {selected.topic}
            </p>
          {/if}
          {#if selected.kind === 'dm' && dmWith.length === 1}
            <p class="truncate text-xs text-muted-foreground" data-testid="messages-presence-label">
              {presenceLabel(presenceFor(dmWith[0].id), now)}
            </p>
          {/if}
        </div>

        {#if selected.kind === 'dm' && dmWith.length === 1 && dmWith[0].kind === 'human'}
          {#key dmWith[0].id}
            <DmQuestions
              person={dmWith[0]}
              load={loadDmQuestions}
              ask={askDmQuestion}
              answer={(questionId, text) => answerDmQuestion(dmWith[0].id, questionId, text)}
            />
          {/key}
        {/if}

        <!-- Calls' button (embed calls.call-button; its live call comes from the core's calls.live):
             Messages places it and never imports Calls. Remounted per conversation. -->
        {#key selected.id}
          <ModuleEmbed embed={data.callButton} props={{ kind: selected.kind, contextId: selected.id }} />
        {/key}

        {#key selected.id}
          <ConversationSearch
            search={searchOpen}
            onjump={jumpToHit}
            label={selected.kind === 'channel' ? `#${selected.title}` : selected.title}
          />
        {/key}
        <div class="relative shrink-0">
          {#if members}
            <Button
              variant="outline"
              aria-label={membersLabel(members.length)}
              aria-expanded={membersOpen}
              data-testid="messages-members"
              data-count={members.length}
              onclick={() => (membersOpen = !membersOpen)}
            >
              <Users class="@lg:hidden" aria-hidden="true" />
              <span class="hidden -space-x-1 @lg:flex" aria-hidden="true">
                {#each members.slice(0, 3) as p (p.id)}
                  <UserAvatar
                    name={p.name}
                    image={p.image ?? null}
                    size="sm"
                    class="ring-2 ring-background"
                    testid="messages-member-avatar"
                  />
                {/each}
              </span>
              <span class="tabular-nums">{members.length}</span>
            </Button>
            {#if membersOpen}
              <div
                class="absolute top-full right-0 z-30 mt-1 w-64 rounded-lg border border-border bg-popover p-1 shadow-lg"
                data-testid="messages-members-list"
              >
                <p class="px-2 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">
                  {membersLabel(members.length)}
                </p>
                <ul class="max-h-72 overflow-y-auto">
                  {#each members as p (p.id)}
                    {@const status = presenceFor(p.id)}
                    <li
                      class="flex items-center gap-2 rounded-md px-2 py-1.5"
                      data-testid="messages-member"
                      data-status={status.status}
                    >
                      <UserAvatar
                        name={p.name}
                        image={p.image ?? null}
                        size="sm"
                        presence={status}
                        {now}
                        dotTestid="messages-member-presence"
                      />
                      <span class="min-w-0 flex-1">
                        <span class="flex items-center gap-1.5 truncate text-sm"
                          >{#if p.kind === 'coworker'}<a
                              href={resolve('/(nucleus)/settings/org/[id]', { id: p.id })}
                              class="truncate rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                              >{personLabel(p)}</a
                            ><AiMark testid="messages-member-ai" />{:else}<span class="truncate"
                              >{personLabel(p)}</span
                            >{/if}</span
                        >
                        <span class="block truncate text-xs text-muted-foreground"
                          >{presenceLabel(status, now)}</span
                        >
                      </span>
                      {#if p.id === data.me}<span class="text-xs text-muted-foreground">{msg.messages_page_you()}</span
                        >{/if}
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}
          {:else if membersError}
            <span class="flex items-center gap-1 type-small" title={membersError.error}>
              <Users class="size-3 shrink-0 text-red-600 dark:text-destructive" aria-hidden="true" />
              <ErrorNotice
                class="text-xs"
                testid="messages-members-error"
                error={msg.messages_page_members_unavailable()}
                agent={membersError.agent}
                attempted={membersError.attempted}
              />
            </span>
          {/if}
        </div>
        {#key selected.id}
          {@const c = selected}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              {#snippet child({ props })}
                <Button
                  {...props}
                  variant="ghost"
                  size="icon"
                  aria-label={msg.messages_page_more()}
                  title={msg.messages_page_more()}
                  data-testid="messages-more"><Ellipsis /></Button
                >
              {/snippet}
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" class="w-max" onCloseAutoFocus={chatMenuClosed}>
              {#if isGroupChat(c)}
                <DropdownMenu.Item
                  data-testid="messages-rename"
                  onSelect={() => (afterChatMenu = () => void startRename(c))}
                  ><Pencil aria-hidden="true" />{msg.messages_page_rename()}</DropdownMenu.Item
                >
                <DropdownMenu.Separator />
              {/if}
              {#if c.kind === 'channel'}
                <DropdownMenu.Item data-testid="messages-hide" onSelect={() => (afterChatMenu = () => void hideChannel(c))}
                  ><EyeOff aria-hidden="true" />{msg.messages_page_hide_channel()}</DropdownMenu.Item
                >
              {:else}
                <DropdownMenu.Item
                  variant={isGroupChat(c) ? 'default' : 'destructive'}
                  data-testid="messages-delete-mine"
                  onSelect={() => (afterChatMenu = () => askChatDelete(c, false))}
                  ><Trash2 aria-hidden="true" />{isGroupChat(c)
                    ? msg.messages_page_delete_for_me()
                    : msg.messages_page_delete_chat()}</DropdownMenu.Item
                >
              {/if}
              {#if c.deletable}
                <DropdownMenu.Item
                  variant="destructive"
                  data-testid="messages-delete-everyone"
                  onSelect={() => (afterChatMenu = () => askChatDelete(c, true))}
                  ><Trash2 aria-hidden="true" />{c.kind === 'channel'
                    ? msg.messages_page_delete_channel()
                    : msg.messages_page_delete_for_everyone()}</DropdownMenu.Item
                >
              {/if}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        {/key}
      </header>

      <div
        class="min-h-0 flex-1 overflow-y-auto overscroll-none pb-3"
        bind:this={listEl}
        data-testid="messages-log"
        role="log"
        aria-label={msg.messages_page_log({ name: selected.kind === 'channel' ? `#${selected.title}` : selected.title })}
      >
        {#if hasMore}
          <div
            class="flex justify-center pt-4"
            use:nearTop={{ root: listEl, load: loadEarlier }}
            data-testid="messages-earlier-sentinel"
          >
            <Button
              variant="outline"
              disabled={loadingEarlier}
              onclick={loadEarlier}
              data-testid="messages-load-earlier"
              >{loadingEarlier ? msg.messages_page_loading() : msg.messages_page_load_earlier()}</Button
            >
          </div>
        {:else if messages.length > 0}
          <div class="px-5 pt-8 pb-2">
            <Heading level={2} as="div">
              {selected.kind === 'channel' ? `#${selected.title}` : selected.title}
            </Heading>
            <p class="type-body text-muted-foreground">
              {selected.kind === 'channel'
                ? `${msg.messages_page_beginning_channel({ name: selected.title })}${selected.topic ? ` ${selected.topic}` : ''}`
                : msg.messages_page_beginning_dm()}
            </p>
          </div>
        {/if}
        {#if messages.length === 0}
          <div class="flex h-full items-center justify-center p-8 text-center" data-testid="messages-empty">
            <div>
              <Heading level={3} as="div" class="justify-center">{msg.messages_page_empty()}</Heading>
              <p class="mt-1 type-body text-muted-foreground">
                {msg.messages_page_empty_line()}
              </p>
            </div>
          </div>
        {/if}
        {#each days as day (day.key)}
          <div class="relative" data-testid="messages-day-group">
            <div
              class="sticky top-0 z-20 flex items-center justify-center py-1.5"
              data-testid="messages-day"
            >
              <span class="absolute inset-x-0 top-1/2 h-px bg-border" aria-hidden="true"></span>
              <span
                class="relative rounded-full border border-border bg-background px-3 py-0.5 text-xs font-semibold shadow-xs"
                >{day.label}</span
              >
            </div>
            {#each messageRows(day.messages) as row (row.message.id)}
              {@const m = row.message}
              <MessageRow
                message={m}
                grouped={row.grouped}
                me={data.me}
                canEdit={canEdit(m)}
                canDelete={canDelete(m)}
                editing={editingId === m.id}
                pickerOpen={pickerFor === m.id}
                reactionEmoji={data.reactionEmoji}
                repliers={m.replierIds.map(rowPerson)}
                {mentions}
                {now}
                {returnHref}
                onopenprofile={(id) => openCoworkerProfile(id)}
                highlighted={highlightId === m.id}
                onquote={() => startQuote(m, 'log')}
                onopenquote={() => m.replyTo && jumpToQuote(m.replyTo)}
                onreact={(emoji) => react(m, emoji)}
                ontogglepicker={() => (pickerFor = pickerFor === m.id ? null : m.id)}
                onreply={() => openThread(m.id)}
                onstartedit={() => startEdit(m)}
                onsaveedit={(body) => saveEdit(m, body)}
                oncanceledit={() => (editingId = null)}
                ondelete={() => {
                  deleteError = null
                  deleteTarget = m
                }}
              />
            {/each}
          </div>
        {/each}
      </div>

      <input
        bind:this={fileInput}
        type="file"
        multiple
        class="hidden"
        data-testid="messages-file-input"
        onchange={onPickFiles}
      />
      {@render typingNote(typingIn(selected.id, null), 'messages-typing')}
      <MessageComposer
        bind:value={draft}
        bind:textarea={composerEl}
        {placeholder}
        label={msg.messages_page_composer_label()}
        {canSend}
        emoji={data.reactionEmoji}
        inputTestid="messages-composer"
        sendTestid="messages-send"
        {mentionables}
        me={data.me}
        formTestid="messages-composer-form"
        {dragging}
        onsend={send}
        ondraft={(text) => {
          if (selectedId) drafts.write(selectedId, text)
        }}
        onattach={() => fileInput?.click()}
        driveFolders
        onfilelink={(f) => (linkedFile = f)}
        onpaste={onPaste}
        ondragover={onDragOver}
        ondragleave={() => (dragging = false)}
        ondrop={onDrop}
        onrecording={(recording) => void attachVoice(recording)}
      >
        {#snippet above()}
          {#if replyingTo}
            <ReplyQuote
              quote={quoteOf(replyingTo)}
              composer
              ondismiss={() => (replyingTo = null)}
            />
          {/if}
          {#if notice}
            <p
              class="px-2 pt-1 type-small text-muted-foreground"
              role="status"
              data-testid="messages-notice"
            >
              {notice}
            </p>
          {/if}
          {#if errorText}
            <ErrorNotice
              class="px-2 pt-1 text-xs"
              testid="messages-error"
              error={errorText.error}
              agent={errorText.agent}
              attempted={errorText.attempted}
            />
          {/if}
          {@render pendingList(pendingFiles, 'log')}
          {#if linkedFile}{@render linkedChip(linkedFile, () => (linkedFile = null), 'messages-linked-file')}{/if}
        {/snippet}
      </MessageComposer>
    {:else}
      <div class="flex flex-1 items-center justify-center p-8 text-center">
        <div>
          <Heading level={3} as="div" class="justify-center">{msg.messages_page_pick()}</Heading>
          <p class="mt-1 type-body text-muted-foreground">
            {msg.messages_page_pick_line()}
          </p>
        </div>
      </div>
    {/if}
  </section>

  <!-- ── Thread pane ── -->
  {#if thread && selected}
    <aside
      class="flex min-h-0 w-full min-w-0 flex-col border-border bg-background @lg:border-l @5xl:w-[400px] @5xl:shrink-0"
      aria-label={msg.messages_page_thread()}
      data-testid="messages-thread"
    >
      <header class="flex h-20 shrink-0 items-center gap-2 border-b border-border px-4">
        <div class="min-w-0 flex-1">
          <Heading level={3} as="h2">{msg.messages_page_thread()}</Heading>
          <p class="truncate type-small text-muted-foreground">
            {selected.kind === 'channel' ? `#${selected.title}` : selected.title}
          </p>
        </div>
        <Button variant="ghost" size="icon" class="text-muted-foreground"
          aria-label={msg.messages_page_close_thread()}
          data-testid="messages-thread-close"
          onclick={closeThread}><X /></Button
        >
      </header>
      <div
        class="min-h-0 flex-1 overflow-y-auto overscroll-none pb-3"
        bind:this={threadListEl}
        data-testid="thread-log"
      >
        {@render threadRow(thread.parent, false)}
        <div class="my-2 flex items-center gap-3 px-5">
          <span class="text-xs font-medium text-muted-foreground" data-testid="thread-count"
            >{thread.replies.length === 0
              ? msg.messages_page_no_replies()
              : replyCount(thread.replies.length)}</span
          >
          <span class="h-px flex-1 bg-border"></span>
        </div>
        {#each messageRows(thread.replies) as row (row.message.id)}
          {@render threadRow(row.message, row.grouped)}
        {/each}
      </div>
      {#if threadError}
        <ErrorNotice
          class="px-5 pb-1 text-xs"
          error={threadError.error}
          agent={threadError.agent}
          attempted={threadError.attempted}
        />
      {/if}
      <input
        bind:this={threadFileInput}
        type="file"
        multiple
        class="hidden"
        data-testid="thread-file-input"
        onchange={(e) => onPickFiles(e, 'thread')}
      />
      {@render typingNote(typingIn(selected.id, thread.parent.id), 'messages-thread-typing')}
      <MessageComposer
        bind:value={threadDraft}
        bind:textarea={threadComposerEl}
        placeholder={msg.messages_page_reply_placeholder()}
        label={msg.messages_row_reply()}
        canSend={canSendReply}
        emoji={data.reactionEmoji}
        inputTestid="thread-composer"
        sendTestid="thread-send"
        {mentionables}
        me={data.me}
        dragging={threadDragging}
        onsend={sendReply}
        onattach={() => threadFileInput?.click()}
        attachTestid="thread-attach"
        driveFolders
        driveFolderTestid="thread-drive-folder"
        onfilelink={(f) => (threadLinkedFile = f)}
        onpaste={(e) => onPaste(e, 'thread')}
        ondragover={(e) => onDragOver(e, 'thread')}
        ondragleave={() => (threadDragging = false)}
        ondrop={(e) => onDrop(e, 'thread')}
      >
        {#snippet above()}
          {#if threadReplyingTo}
            <ReplyQuote
              quote={quoteOf(threadReplyingTo)}
              composer
              ondismiss={() => (threadReplyingTo = null)}
            />
          {/if}
          {@render pendingList(threadPendingFiles, 'thread')}
          {#if threadLinkedFile}{@render linkedChip(threadLinkedFile, () => (threadLinkedFile = null), 'thread-linked-file')}{/if}
        {/snippet}
      </MessageComposer>
    </aside>
  {/if}
</div>

{#snippet linkedChip(f: DriveFileOption, onremove: () => void, testid: string)}
  <div class="flex">
    <span
      class="inline-flex max-w-72 items-center gap-2 rounded-2xl border border-border bg-foreground/[0.03] py-1.5 pr-1 pl-2 text-xs"
      data-testid={testid}
      data-file-id={f.id}
    >
      <FileKindIcon mime={f.mime} class="size-4 shrink-0 text-primary" />
      <span class="min-w-0">
        <span class="block truncate font-medium">{f.name}</span>
        <span class="block truncate text-muted-foreground">{msg.messages_file_link_pending({ where: f.pathLabel })}</span>
      </span>
      <Button variant="ghost" size="icon-xs" class="shrink-0 text-muted-foreground"
        aria-label={msg.messages_file_link_remove({ name: f.name })}
        onclick={onremove}><X /></Button
      >
    </span>
  </div>
{/snippet}

{#snippet pendingList(items: PendingFile[], target: 'log' | 'thread')}
  {#if items.length > 0}
    <ul
      class="flex flex-wrap gap-2"
      data-testid={target === 'thread' ? 'thread-pending' : 'messages-pending'}
    >
      {#each items as p (p.key)}
        <li
          class="flex max-w-60 items-center gap-2 rounded-2xl border border-border bg-foreground/[0.03] py-1.5 pr-1.5 pl-3 text-xs"
          data-testid={target === 'thread' ? 'thread-pending-file' : 'messages-pending-file'}
          data-status={p.status}
          data-name={p.name}
          data-voice={p.voiceMs !== undefined}
        >
          {#if p.previewUrl}
            <span class="relative size-10 shrink-0 overflow-hidden rounded border border-border">
              <img
                src={p.previewUrl}
                alt={p.name}
                class="size-10 rounded object-cover"
                data-testid="messages-pending-preview"
              />
              {#if p.status === 'uploading'}
                <span
                  class="absolute inset-0 flex items-center justify-center bg-background/60"
                  aria-label={msg.messages_page_uploading()}
                >
                  <LoaderCircle class="size-4 animate-spin text-foreground" aria-hidden="true" />
                </span>
              {/if}
            </span>
          {:else if p.status === 'uploading'}
            <LoaderCircle
              class="size-4 shrink-0 animate-spin text-muted-foreground"
              aria-label={msg.messages_page_uploading()}
            />
          {:else if p.voiceMs !== undefined}
            <Mic class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          {:else}
            <Paperclip class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          {/if}
          <span class="min-w-0">
            <span class="block truncate font-medium">{p.name}</span>
            {#if p.voiceMs !== undefined}<span class="block text-xs text-muted-foreground"
                >{formatVoiceTimer(p.voiceMs)} · {msg.messages_page_voice_plays_with_text()}</span
              >{:else if p.file}<span class="block text-xs text-muted-foreground"
                >{formatSize(p.file.size)}</span
              >{/if}
          </span>
          <Button variant="ghost" size="icon-xs" class="shrink-0 text-muted-foreground"
            aria-label={msg.messages_page_remove_file({ name: p.name })}
            onclick={() => removePending(p.key, target)}><X /></Button
          >
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#snippet threadRow(m: MessageView, grouped: boolean)}
  <MessageRow
    message={m}
    {grouped}
    inThread
    me={data.me}
    canEdit={canEdit(m)}
    canDelete={canDelete(m)}
    editing={editingId === m.id}
    pickerOpen={pickerFor === m.id}
    reactionEmoji={data.reactionEmoji}
    {mentions}
    {now}
    {returnHref}
    onopenprofile={(id) => openCoworkerProfile(id)}
    highlighted={highlightId === m.id}
    onquote={() => startQuote(m, 'thread')}
    onopenquote={() => m.replyTo && jumpToQuote(m.replyTo)}
    onreact={(emoji) => react(m, emoji)}
    ontogglepicker={() => (pickerFor = pickerFor === m.id ? null : m.id)}
    onstartedit={() => startEdit(m)}
    onsaveedit={(body) => saveEdit(m, body)}
    oncanceledit={() => (editingId = null)}
    ondelete={() => {
      deleteError = null
      deleteTarget = m
    }}
  />
{/snippet}

<Dialog.Root
  open={deleteTarget !== null}
  onOpenChange={(open) => {
    if (!open) deleteTarget = null
  }}
>
  <Dialog.Content class="max-w-sm">
    <Dialog.Header>
      <Dialog.Title>{msg.messages_page_delete_title()}</Dialog.Title>
      <Dialog.Description>
        {#if deleteTarget && deleteTarget.authorId !== data.me}
          {msg.messages_page_delete_moderator({ name: deleteTarget.authorName })}
        {:else}
          {msg.messages_page_delete_own()}
        {/if}
      </Dialog.Description>
    </Dialog.Header>
    {#if deleteError}
      <ErrorNotice
        error={deleteError.error}
        agent={deleteError.agent}
        attempted={deleteError.attempted}
      />
    {/if}
    <Dialog.Footer>
      <Button variant="outline" onclick={() => (deleteTarget = null)}>{msg.messages_cancel()}</Button>
      <Button variant="destructive" onclick={confirmDelete} data-testid="messages-delete-confirm"
        >{msg.messages_row_delete()}</Button
      >
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root
  open={chatDelete !== null}
  onOpenChange={(open) => {
    if (!open && !chatDeleting) chatDelete = null
  }}
>
  <Dialog.Content class="max-w-sm" data-testid="messages-chat-delete">
    {#if chatDelete}
      {@const c = chatDelete.conversation}
      <Dialog.Header>
        <Dialog.Title
          >{!chatDelete.everyone
            ? msg.messages_page_delete_chat_title()
            : c.kind === 'channel'
              ? msg.messages_page_delete_channel_title({ name: c.title })
              : msg.messages_page_delete_group_title()}</Dialog.Title
        >
        <Dialog.Description
          >{chatDelete.everyone
            ? msg.messages_page_delete_everyone_line()
            : isGroupChat(c)
              ? msg.messages_page_delete_mine_group_line()
              : msg.messages_page_delete_mine_line({ name: c.title })}</Dialog.Description
        >
      </Dialog.Header>
      {#if chatDeleteError}
        <ErrorNotice
          error={chatDeleteError.error}
          agent={chatDeleteError.agent}
          attempted={chatDeleteError.attempted}
        />
      {/if}
      <Dialog.Footer>
        <Button variant="outline" disabled={chatDeleting} onclick={() => (chatDelete = null)}>{msg.messages_cancel()}</Button>
        <Button variant="destructive" disabled={chatDeleting} onclick={confirmChatDelete} data-testid="messages-chat-delete-confirm"
          >{chatDelete.everyone ? msg.messages_page_delete_for_everyone() : msg.messages_row_delete()}</Button
        >
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>

<NewChannelDialog
  bind:open={channelOpen}
  bind:channelName
  bind:channelTopic
  bind:channelPrivate
  bind:channelPeople
  bind:channelGroups
  people={others}
  groups={data.groups}
  {presenceFor}
  {now}
  onsubmit={createChannel}
>
  {#snippet error()}
    {#if channelError}
      <ErrorNotice error={channelError.error} agent={channelError.agent} attempted={channelError.attempted} />
    {/if}
  {/snippet}
</NewChannelDialog>

<NewDmDialog bind:open={dmOpen} bind:dmPeople bind:dmFilter candidates={dmCandidates} {presenceFor} {now} onsubmit={startDm}>
  {#snippet error()}
    {#if dmError}
      <ErrorNotice error={dmError.error} agent={dmError.agent} attempted={dmError.attempted} />
    {/if}
  {/snippet}
</NewDmDialog>

<!-- A co-worker's profile panel is co-workers' embed `coworkers.profile-panel`: the nucleus layout places it (openCoworkerProfile sets ?coworker=). -->
