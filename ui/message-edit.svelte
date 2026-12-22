<script lang="ts">
  import { tick } from 'svelte'
  import { Textarea, isSendKey, Button, appendVoiceTranscript, VoiceDictation } from 'eigen-sdk/official/ui'
  import { m } from './m'

  /** Editing one message in place: Enter saves, Esc cancels. Seeded once from the message body. */
  let { body, onsave, oncancel }: { body: string; onsave: (body: string) => void; oncancel: () => void } = $props()

  // svelte-ignore state_referenced_locally
  let draft = $state(body)
  let input = $state<HTMLTextAreaElement | null>(null)
  let voiceActive = $state(false)

  async function addTranscript(text: string) {
    draft = appendVoiceTranscript(draft, text)
    await tick()
    input?.focus()
    input?.setSelectionRange(draft.length, draft.length)
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      oncancel()
    } else if (isSendKey(e)) {
      e.preventDefault()
      onsave(draft)
    }
  }
</script>

<div class="mt-1 flex flex-col gap-1.5" data-testid="messages-edit">
  <Textarea
    bind:ref={input}
    bind:value={draft}
    rows={2}
    dictation={false}
    autofocus
    class="max-h-60 resize-none"
    aria-label={m.messages_edit_label()}
    data-testid="messages-edit-input"
    onkeydown={onKey}
  />
  <div class="flex items-center gap-2">
    {#if !voiceActive}
      <Button variant="outline" onclick={oncancel}>{m.messages_cancel()}</Button>
      <Button onclick={() => onsave(draft)} data-testid="messages-edit-save">{m.messages_save()}</Button>
      <span class="text-xs text-muted-foreground">{m.messages_edit_hint()}</span>
    {/if}
    <VoiceDictation
      bind:active={voiceActive}
      class={voiceActive ? '' : 'ml-auto'}
      testid="messages-edit-voice"
      ontranscript={(text) => void addTranscript(text)}
    />
  </div>
</div>
