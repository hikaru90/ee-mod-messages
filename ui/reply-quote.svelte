<script lang="ts">
  import { Item } from 'eigen-sdk/official/ui'
  import { Button } from 'eigen-sdk/official/ui'
  import ImageIcon from '@lucide/svelte/icons/image'
  import Mic from '@lucide/svelte/icons/mic'
  import Paperclip from '@lucide/svelte/icons/paperclip'
  import Phone from '@lucide/svelte/icons/phone'
  import X from '@lucide/svelte/icons/x'
  import type { ReplyQuote } from '../quote'
  import { m } from './m'

  /**
   * A quoted original (Contribute 2a58bcc8, WhatsApp-style "Reply"): a thin
   * accent bar, the author and the first line (or the file marker). Above a
   * reply it is a button that jumps to the original; in the composer it reads
   * "Replying to …" with a dismiss button.
   */
  let {
    quote,
    composer = false,
    onopen,
    ondismiss,
  }: {
    quote: ReplyQuote
    /** The composer's preview (dismissible) instead of the quote above a sent reply. */
    composer?: boolean
    onopen?: () => void
    ondismiss?: () => void
  } = $props()

  const fileName = $derived(
    !quote.attachment
      ? ''
      : quote.attachment.kind === 'voice'
        ? m.messages_voice_message()
        : quote.attachment.kind === 'image'
          ? m.messages_quote_photo()
          : quote.attachment.label,
  )
  const fileText = $derived(
    quote.attachment ? (quote.attachment.count > 1 ? `${fileName} +${quote.attachment.count - 1}` : fileName) : '',
  )
  const label = $derived(
    quote.deleted ? m.messages_quote_deleted() : `${quote.authorName}: ${quote.snippet || fileText || (quote.call ? m.messages_quote_call() : '')}`,
  )
</script>

{#snippet content()}
  <span class="h-auto w-0.5 shrink-0 self-stretch rounded-full bg-primary/60" aria-hidden="true"></span>
  <span class="min-w-0 flex-1">
    {#if quote.deleted}
      <span class="block type-small text-muted-foreground italic" data-testid="reply-quote-deleted">{m.messages_quote_deleted()}</span>
    {:else}
      <span class="block truncate type-small font-semibold text-foreground" data-testid="reply-quote-author"
        >{composer ? m.messages_quote_replying_to({ name: String(quote.authorName) }) : quote.authorName}</span
      >
      <span class="flex min-w-0 items-center gap-1 type-small text-muted-foreground">
        {#if quote.attachment}
          <span class="inline-flex shrink-0 items-center gap-1" data-testid="reply-quote-file" data-kind={quote.attachment.kind}>
            {#if quote.attachment.kind === 'voice'}<Mic class="size-3" aria-hidden="true" />{:else if quote.attachment.kind === 'image'}<ImageIcon
                class="size-3"
                aria-hidden="true"
              />{:else}<Paperclip class="size-3" aria-hidden="true" />{/if}
            {#if !quote.snippet}<span class="truncate">{fileText}</span>{/if}
          </span>
        {:else if quote.call}
          <Phone class="size-3 shrink-0" aria-hidden="true" /><span>{m.messages_quote_call()}</span>
        {/if}
        {#if quote.snippet}<span class="truncate" data-testid="reply-quote-snippet">{quote.snippet}</span>{/if}
      </span>
    {/if}
  </span>
{/snippet}

{#if composer}
  <div class="mx-3 mt-2.5 flex items-stretch gap-2 rounded-lg bg-foreground/[0.04] py-1.5 pr-1 pl-2" data-testid="reply-preview">
    {@render content()}
    <Button variant="ghost" size="icon-xs" class="shrink-0 self-center text-muted-foreground"
      aria-label={m.messages_quote_cancel()}
      title={m.messages_quote_cancel_title()}
      data-testid="reply-preview-cancel"
      onclick={() => ondismiss?.()}><X /></Button
    >
  </div>
{:else}
  <Item.Root variant="muted" size="xs" class="mt-0.5 mb-1 max-w-md min-w-0 flex-nowrap items-stretch text-left hover:bg-foreground/[0.07] disabled:cursor-default disabled:hover:bg-muted/50">
    {#snippet child({ props })}
      <button
        type="button"
        {...props}
        aria-label={quote.deleted ? label : m.messages_quote_show({ label })}
        disabled={quote.deleted}
        data-testid="reply-quote"
        data-reply-to={quote.id}
        onclick={() => onopen?.()}
      >
        {@render content()}
      </button>
    {/snippet}
  </Item.Root>
{/if}
