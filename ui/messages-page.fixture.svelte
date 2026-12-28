<script lang="ts">
  // The Messages page under what the nucleus layout gives it (presence keepers), for component specs.
  import Page from '../routes/messages/+page.svelte'
  import { setSelfPresence } from 'eigen-sdk/official/ui/core/src/lib/messages/self-presence.svelte'
  import { setCompanyPresence } from 'eigen-sdk/official/ui/core/src/lib/presence/company-presence.svelte'
  import { PresenceFocus, setPresenceFocus } from 'eigen-sdk/official/ui/core/src/lib/presence/focus.svelte'

  let { data }: { data: unknown } = $props()
  setSelfPresence(null)
  setCompanyPresence(null)
  setPresenceFocus(new PresenceFocus(() => {}))
</script>

<Page data={data as never} />
