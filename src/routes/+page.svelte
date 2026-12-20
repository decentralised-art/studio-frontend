<script lang="ts">
  import type { PageProps } from "./$types";
  import WorldBrowser from "$lib/components/worlds/WorldBrowser.svelte";
  import NetworkExplorer from "$lib/discovery/NetworkExplorer.svelte";
  import SiteNav from "$lib/site/SiteNav.svelte";
  import Seo from "$lib/seo/Seo.svelte";
  import { organizationJsonLd, SITE_DESCRIPTION, websiteJsonLd } from "$lib/seo/site";

  let { data }: PageProps = $props();
</script>

<Seo description={SITE_DESCRIPTION} path="/" jsonLd={[organizationJsonLd, websiteJsonLd]} />
<SiteNav explorer live={data.live} localOnly={data.localOnly} />
<WorldBrowser localOnly={data.localOnly && !data.demoLogin}>
  {#snippet children(catalogue)}
    <NetworkExplorer {catalogue} {...data} />
  {/snippet}
</WorldBrowser>
