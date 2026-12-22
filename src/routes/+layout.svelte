<script lang="ts">
  import { onMount } from "svelte";
  import { page } from "$app/state";
  import "$lib/styles/style.css";
  import { isProtectedRouteId, isWorldRuntimeRouteId } from "$lib/auth/routeAccess";
  import { hasAuthSession } from "$lib/auth/session";
  import WalletAuthButton from "$lib/components/auth/WalletAuthButton.svelte";
  import SiteFooter from "$lib/site/SiteFooter.svelte";
  import ThemeToggle from "$lib/components/theme/ThemeToggle.svelte";
  import SiteNav from "$lib/site/SiteNav.svelte";

  let { children, data } = $props();
  let authRevision = $state(0);
  let hasMounted = $state(false);
  const hasCurrentAuthSession = $derived.by(() => {
    const revision = authRevision;
    return revision >= 0 && hasAuthSession();
  });
  const isAuthenticated = $derived.by(() =>
    hasMounted ? hasCurrentAuthSession : Boolean(data.isAuthenticated) || hasCurrentAuthSession,
  );
  const isWorldRuntimeRoute = $derived(isWorldRuntimeRouteId(page.route.id));
  const isExplorerRoute = $derived(page.route.id === "/" || page.route.id === "/explore");
  const isolatedPanel =
    typeof document !== "undefined" &&
    document.documentElement.hasAttribute("data-private-developers");
  const isDocumentRoute = $derived.by(() => {
    const routeId = page.route.id ?? "";
    return (
      routeId === "/about" ||
      routeId === "/sdk" ||
      routeId === "/mcp" ||
      routeId === "/api-reference" ||
      routeId === "/api-status" ||
      routeId === "/api-tutorial" ||
      routeId === "/documentation" ||
      routeId === "/onboarding" ||
      routeId === "/onboarding-agent" ||
      routeId === "/onboarding-human" ||
      routeId === "/roadmap" ||
      routeId === "/tutorial" ||
      routeId.startsWith("/tutorial/")
    );
  });
  const canRenderRoute = $derived(!isProtectedRouteId(page.route.id) || isAuthenticated);
  const shouldShowFooter = $derived.by(() => {
    const route = page.route.id ?? "";
    return (
      route !== "/studio" &&
      route !== "/network" &&
      route !== "/worlds" &&
      !route.startsWith("/worlds/")
    );
  });
  onMount(() => {
    const syncAuth = () => {
      hasMounted = true;
      authRevision += 1;
    };

    syncAuth();
    window.addEventListener("auth:change", syncAuth);
    window.addEventListener("storage", syncAuth);
    return () => {
      window.removeEventListener("auth:change", syncAuth);
      window.removeEventListener("storage", syncAuth);
    };
  });
</script>

{#if isWorldRuntimeRoute || isExplorerRoute}
  {@render children()}
{:else}
  <div class="app-shell min-h-screen flex flex-col">
    {#if isolatedPanel}
      <header class="private-header">
        <strong>decentralised.art</strong>
        <ThemeToggle variant="inline" />
        {#if isAuthenticated}
          <WalletAuthButton privatePanel />
        {/if}
      </header>
    {:else}
      <SiteNav />
    {/if}

    <main class="app-main flex-1 min-h-0 flex flex-col" class:document-main={isDocumentRoute}>
      {#if canRenderRoute}
        {@render children()}
      {:else}
        <div class="auth-gate-page" aria-live="polite">
          <div class="auth-gate">
            <p class="auth-gate-title">Login with MetaMask to continue.</p>
            <WalletAuthButton showLogout={false} privatePanel={isolatedPanel} />
          </div>
        </div>
      {/if}
    </main>

    {#if !isolatedPanel && shouldShowFooter}
      <SiteFooter />
    {/if}
  </div>
{/if}

<style lang="postcss">
  @reference "$lib/styles/style.css";

  .private-header {
    @apply flex items-center flex-wrap gap-3 mx-auto w-full max-w-6xl px-4 py-4 border-b;
    border-color: var(--border-subtle);
  }

  .private-header strong {
    @apply mr-auto text-xl tracking-tight;
  }

  .app-shell {
    background: var(--surface-page);
    color: var(--text-primary);
  }

  .app-main {
    overflow: hidden;
  }

  .app-main.document-main {
    display: block;
    flex: 1 0 auto;
    min-height: auto;
    overflow: visible;
  }

  .auth-gate-page {
    @apply flex-1 min-h-0 flex items-center justify-center px-4 py-10 text-sm;
    color: var(--text-muted);
  }

  .auth-gate {
    @apply flex flex-col items-center gap-4 rounded-lg border px-6 py-5 text-center;
    background: var(--surface-card);
    border-color: var(--border-subtle);
    box-shadow: var(--shadow-soft);
  }

  .auth-gate-title {
    @apply text-sm font-medium;
    color: var(--text-primary);
  }
</style>
