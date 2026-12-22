<script lang="ts">
  import { onMount } from "svelte";
  import { getToken } from "$lib/auth/session";
  import DeveloperPanel from "$lib/developer/DeveloperPanel.svelte";

  // Switch accounts without retaining a previous project's data or its one-time key.
  let session = $state<string | null>(null);
  onMount(() => {
    const sync = () => {
      session = getToken();
    };
    sync();
    window.addEventListener("auth:change", sync);
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      window.removeEventListener("auth:change", sync);
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", sync);
    };
  });
</script>

<svelte:head>
  <title>Developer panel · decentralised.art</title>
  <meta name="robots" content="noindex,nofollow" />
</svelte:head>
{#key session}
  {#if session}
    <DeveloperPanel />
  {/if}
{/key}
