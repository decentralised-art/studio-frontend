<script lang="ts">
  import { browser } from "$app/environment";
  import { asset, resolve } from "$app/paths";
  import { pushState, replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { buildStudioWorldUrl } from "$lib/worlds/studioLaunch";
  import { onMount, tick, type Snippet } from "svelte";
  import { SvelteSet, SvelteURL } from "svelte/reactivity";

  import {
    getBrowserEthereumProvider,
    getCurrentUserProfileState,
    type BrowserEthereumProvider,
  } from "$lib/auth/api";
  import { getToken, hasAuthSession } from "$lib/auth/session";
  import type { RawChainConnectorResponse } from "$lib/chain/registryApi";
  import { buildWorldAssetUrl } from "$lib/worlds/api";
  import {
    cataloguePreview,
    catalogueWorlds,
    isPublicWorld,
    resolveCatalogueLink,
    servicesWorldSource,
    type WorldCatalogue,
    type WorldCatalogueSource,
  } from "$lib/worlds/catalogue";
  import { auditionSample, catalogueSample } from "$lib/worlds/catalogueSamples";
  import { TONE_WORLD_ID } from "$lib/worlds/registry";
  import {
    isTrustedScoreFrame,
    listScoreDrafts,
    matchesDraftSimulation,
    resolveScoreDraftOwner,
    simulateOwnedScoreDraft,
    verifyScorePublicRecipe,
    type ScoreDraftEntry,
    type ScoreViewerReply,
    type ScoreViewerRequest,
  } from "$lib/worlds/scoreGalleryHost";
  import {
    decodeScoreRecipe,
    encodeScoreRecipe,
    normalizeScoreOwner,
    revokeScoreDraftHandoff,
    stageScoreDraftHandoff,
    type ScoreRecipe,
  } from "$lib/worlds/scoreRecipe";
  import {
    WORLD_PROTOCOL_VERSION,
    type WorldDescriptor,
    type WorldRuntimeInput,
  } from "$lib/worlds/types";
  import {
    backendWorldToFrontendDescriptor,
    type BackendWorldDescriptor,
  } from "$lib/worlds/contract";

  import WorldFrame from "./WorldFrame.svelte";
  import WorldTile from "./WorldTile.svelte";

  type BrowseMode = "gallery" | "stream";

  let {
    children,
    localOnly = false,
    source = servicesWorldSource,
  }: {
    children?: Snippet<[WorldCatalogue]>;
    localOnly?: boolean;
    source?: WorldCatalogueSource;
  } = $props();

  const PAGE_SIZE = 30;
  const VIEW_STORAGE_KEY = "dcn-worlds-view";

  let worlds = $state<BackendWorldDescriptor[]>([]);
  let mode = $state<BrowseMode>("gallery");
  let pageNumber = 0;
  let loading = $state(false);
  // False until the first page request settles, including in the prerendered HTML.
  let hasLoadedOnce = $state(false);
  let hasMore = $state(true);
  let loadError = $state("");
  const availableWorlds = $derived(catalogueWorlds(localOnly ? [] : worlds, Boolean(children)));
  let selectedWorld = $state<WorldDescriptor | null>(null);
  let sample = $state<WorldRuntimeInput | null>(null);
  let sampleLoading = $state(false);
  let audio = $state.raw<AudioContext | null>(null);
  let disposed = false;
  let currentUserId = $state<string | null>(null);
  let isAdmin = $state(false);
  let nativeFullscreen = $state(false);
  let expanded = $state(false);
  const fullscreen = $derived(nativeFullscreen || expanded);
  let dialogElement = $state<HTMLDialogElement | null>(null);
  let stageElement = $state<HTMLDivElement | null>(null);
  let loadSentinel = $state<HTMLDivElement>();
  let openedFromPage = false;
  let previouslyFocused: HTMLElement | null = null;
  let previousBodyOverflow: string | null = null;
  let profileRequest = 0;

  type ScoreResult = { scope: "public" | "draft"; recipe: ScoreRecipe };
  type ScoreWalletProvider = BrowserEthereumProvider & {
    on?: (event: "accountsChanged", listener: (accounts: unknown) => void) => void;
    removeListener?: (event: "accountsChanged", listener: (accounts: unknown) => void) => void;
  };

  let scoreViewerRevision = $state(0);
  let scoreDraftOwner = $state<string | null>(null);
  let scoreInitialRecipe = $state<ScoreRecipe | null>(null);
  let scoreResult = $state<ScoreResult | null>(null);
  let scoreLinkChecking = $state(false);
  let scoreNotice = $state("");
  let scoreLifetime: AbortController | null = null;
  let scorePrivateLifetime: AbortController | null = null;
  let scoreRunRequest: AbortController | null = null;
  let scoreResultRequest: AbortController | null = null;
  let scoreLinkRequest: AbortController | null = null;
  let scoreDraftListing: Promise<ScoreDraftEntry[]> | null = null;
  let scoreLastDraftRun: { recipe: ScoreRecipe; definition: RawChainConnectorResponse } | null =
    null;
  let scoreServicesToken: string | null = null;
  let scoreWalletProvider: ScoreWalletProvider | null = null;
  let openedScoreLink: string | null = null;
  const issuedDraftHandoffs = new SvelteSet<string>();

  const isScoreGallery = $derived(
    Boolean(
      browser &&
      !localOnly &&
      selectedWorld?.source === "backend" &&
      isTrustedScoreFrame(selectedWorld, buildWorldAssetUrl(selectedWorld.entry), window.location),
    ),
  );
  const scoreInput: WorldRuntimeInput | null = $derived(
    isScoreGallery && selectedWorld
      ? {
          protocolVersion: WORLD_PROTOCOL_VERSION,
          worldId: selectedWorld.id,
          surface: "world-page",
          scoreViewer: {
            revision: String(scoreViewerRevision),
            authenticated: Boolean(scoreDraftOwner),
            ...(scoreInitialRecipe ? { recipe: scoreInitialRecipe } : {}),
          },
        }
      : null,
  );
  const galleryStudioUrl = $derived(
    selectedWorld?.source === "backend"
      ? scoreResult?.scope === "public"
        ? buildStudioWorldUrl(selectedWorld.id, scoreResult.recipe.connector, {
            recipe: scoreResult.recipe,
          })
        : buildStudioWorldUrl(selectedWorld.id)
      : null,
  );

  const resetScorePrivateState = () => {
    scorePrivateLifetime?.abort();
    scoreRunRequest?.abort();
    scoreRunRequest = null;
    scoreDraftOwner = null;
    scoreDraftListing = null;
    scoreLastDraftRun = null;
    if (scoreResult?.scope === "draft") scoreResult = null;
    scoreViewerRevision += 1;
  };

  const resetScoreViewer = () => {
    scoreLifetime?.abort();
    scoreLinkRequest?.abort();
    scoreResultRequest?.abort();
    resetScorePrivateState();
    scoreLifetime = null;
    scoreLinkRequest = null;
    scoreResultRequest = null;
    scoreResult = null;
    scoreInitialRecipe = null;
    scoreLinkChecking = false;
    scoreNotice = "";
    scoreServicesToken = null;
    openedScoreLink = null;
  };

  const refreshScoreOwner = async (selectedAccounts?: unknown) => {
    if (!scoreLifetime) return;
    resetScorePrivateState();
    const lifetime = new AbortController();
    scorePrivateLifetime = lifetime;
    const token = getToken();
    scoreServicesToken = token;
    if (!token) return;
    try {
      const [profile, accounts] = await Promise.all([
        getCurrentUserProfileState(),
        scoreWalletProvider && selectedAccounts === undefined
          ? scoreWalletProvider.request({ method: "eth_accounts" })
          : selectedAccounts,
      ]);
      if (lifetime.signal.aborted || getToken() !== token) return;
      const owner = resolveScoreDraftOwner(profile);
      if (scoreWalletProvider || selectedAccounts !== undefined) {
        const activeWallet = normalizeScoreOwner(Array.isArray(accounts) ? accounts[0] : null);
        if (activeWallet !== owner) return;
      }
      scoreDraftOwner = owner;
    } catch {
      // An unverified Services session cannot access My Drafts.
    }
  };

  const loadScoreRecipeFromUrl = async (encoded: string | null) => {
    const world = selectedWorld;
    if (!world || !scoreLifetime || openedScoreLink === encoded) return;
    openedScoreLink = encoded;
    scoreLinkRequest?.abort();
    scoreInitialRecipe = null;
    scoreLinkChecking = false;
    const recipe = decodeScoreRecipe(encoded);
    if (!recipe) {
      if (encoded) scoreNotice = "This score link is invalid.";
      return;
    }
    const request = new AbortController();
    scoreLinkRequest = request;
    scoreNotice = "";
    scoreLinkChecking = true;
    try {
      scoreInitialRecipe = await verifyScorePublicRecipe(
        world,
        recipe,
        AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      );
    } catch {
      if (!request.signal.aborted) scoreNotice = "The shared score is unavailable.";
    } finally {
      if (!request.signal.aborted) scoreLinkChecking = false;
    }
  };

  const handleScoreViewerRequest = async (
    request: ScoreViewerRequest,
  ): Promise<ScoreViewerReply | undefined> => {
    const world = selectedWorld;
    const lifetime = scoreLifetime?.signal;
    if (!world || request.worldId !== world.id || !lifetime || lifetime.aborted) return;
    const owner = scoreDraftOwner;
    const servicesToken = scoreServicesToken;
    const privateLifetime = scorePrivateLifetime?.signal;
    const ownsDrafts = () =>
      Boolean(
        owner &&
        servicesToken &&
        servicesToken === getToken() &&
        privateLifetime &&
        !privateLifetime.aborted &&
        scoreDraftOwner === owner,
      );
    const needsDraftAccess =
      request.kind !== "result" || (request.scope === "draft" && request.recipe !== null);
    if (needsDraftAccess && (!owner || !privateLifetime || !ownsDrafts())) {
      return { ok: false, message: "Sign in with the current wallet to view your drafts." };
    }
    try {
      if (request.kind === "list-drafts" && owner && privateLifetime) {
        const listing = scoreDraftListing ?? listScoreDrafts(world, owner, privateLifetime);
        scoreDraftListing = listing;
        const data = await listing.finally(() => {
          if (scoreDraftListing === listing) scoreDraftListing = null;
        });
        return ownsDrafts() ? { ok: true, data } : undefined;
      }
      if (request.kind === "simulate-draft" && owner && privateLifetime) {
        scoreRunRequest?.abort();
        const run = new AbortController();
        scoreRunRequest = run;
        const { streams, definition } = await simulateOwnedScoreDraft(
          world,
          owner,
          request.recipe,
          AbortSignal.any([run.signal, privateLifetime]),
        );
        if (!ownsDrafts()) return;
        if (run.signal.aborted) return { ok: false, message: "This simulation was superseded." };
        scoreLastDraftRun = { recipe: request.recipe, definition };
        return { ok: true, data: streams };
      }
      if (request.kind === "result") {
        scoreResultRequest?.abort();
        const result = new AbortController();
        scoreResultRequest = result;
        const { recipe, scope } = request;
        if (!recipe) {
          scoreResult = null;
          return { ok: true, data: null };
        }
        if (
          scope === "draft" &&
          (!ownsDrafts() || !matchesDraftSimulation(recipe, scoreLastDraftRun))
        ) {
          return { ok: false, message: "Simulate this draft before opening it in Studio." };
        }
        scoreResult = null;
        const verified =
          scope === "public"
            ? await verifyScorePublicRecipe(
                world,
                recipe,
                AbortSignal.any([result.signal, lifetime]),
              )
            : recipe;
        if (result.signal.aborted || lifetime.aborted || (scope === "draft" && !ownsDrafts()))
          return;
        scoreResult = { scope, recipe: verified };
        return { ok: true, data: null };
      }
    } catch (error) {
      if (lifetime.aborted || (needsDraftAccess && !ownsDrafts())) return;
      return {
        ok: false,
        message: error instanceof Error ? error.message : "Could not load the score.",
      };
    }
  };

  const openDraftInStudio = () => {
    const owner = scoreDraftOwner;
    if (
      !selectedWorld ||
      !owner ||
      !scoreServicesToken ||
      scoreServicesToken !== getToken() ||
      scoreResult?.scope !== "draft"
    )
      return;
    const key = stageScoreDraftHandoff(selectedWorld.id, owner, scoreResult.recipe);
    if (!key) {
      scoreNotice = "Could not open the draft in Studio.";
      return;
    }
    issuedDraftHandoffs.add(key);
    window.open(
      resolve(buildStudioWorldUrl(selectedWorld.id, "", { draftKey: key })),
      "_blank",
      "noopener,noreferrer",
    );
  };

  const copyScoreLink = async () => {
    if (!selectedWorld || scoreResult?.scope !== "public") return;
    const lifetime = scoreLifetime?.signal;
    const url = new SvelteURL(window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("world", selectedWorld.id);
    url.searchParams.set("score", encodeScoreRecipe(scoreResult.recipe));
    try {
      await navigator.clipboard.writeText(url.href);
      if (!lifetime?.aborted) scoreNotice = "Score link copied.";
    } catch {
      if (!lifetime?.aborted) scoreNotice = "Could not copy the score link.";
    }
  };

  const loadNext = async () => {
    if (localOnly || loading || !hasMore) return;
    loading = true;
    loadError = "";
    try {
      const next = await source.list({ page: pageNumber, limit: PAGE_SIZE, surface: "world-page" });
      if (disposed || localOnly) return;
      const seen = new SvelteSet(worlds.map((world) => world.id));
      worlds = [
        ...worlds,
        ...next.filter((world) => {
          if (seen.has(world.id) || !isPublicWorld(world, window.location.href)) return false;
          seen.add(world.id);
          return true;
        }),
      ];
      pageNumber += 1;
      hasMore = next.length === PAGE_SIZE;
    } catch (error) {
      loadError = error instanceof Error ? error.message : "Could not load Worlds.";
    } finally {
      loading = false;
      hasLoadedOnce = true;
    }
  };

  const setMode = (next: BrowseMode) => {
    mode = next;
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Browsing still works when storage is unavailable.
    }
  };

  const stopSample = () => {
    const active = audio;
    audio = null;
    if (active && active.state !== "closed") void active.close();
  };

  const toggleSample = async () => {
    if (audio) return stopSample();
    try {
      const context = new AudioContext();
      audio = context;
      await context.resume();
      if (audio !== context) return;
      auditionSample(context, () => {
        if (audio === context) stopSample();
      });
    } catch {
      stopSample();
      scoreNotice = "Could not start audio in this browser.";
    }
  };

  const openWorld = async (world: WorldDescriptor, pushHistory = true) => {
    if (disposed || (localOnly && world.source !== "first-party")) return;
    if (selectedWorld?.id === world.id && dialogElement?.open) return;
    previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    resetScoreViewer();
    stopSample();
    sample = null;
    selectedWorld = world;
    openedFromPage = pushHistory;
    sampleLoading = world.source === "first-party";
    if (sampleLoading) {
      void catalogueSample(world)
        .then((input) => {
          if (selectedWorld?.id === world.id) sample = input;
        })
        .catch(() => {
          if (selectedWorld?.id === world.id) scoreNotice = "Could not load the local study.";
        })
        .finally(() => {
          if (selectedWorld?.id === world.id) sampleLoading = false;
        });
    } else if (isScoreGallery) {
      scoreLifetime = new AbortController();
      void refreshScoreOwner();
      if (!pushHistory)
        void loadScoreRecipeFromUrl(new URL(window.location.href).searchParams.get("score"));
    }
    if (pushHistory) {
      const url = new URL(window.location.href);
      url.searchParams.set("world", world.id);
      url.searchParams.delete("score");
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- The current URL already includes the deployment base.
      pushState(url, page.state);
    }
    await tick();
    if (selectedWorld?.id !== world.id || !dialogElement) return;
    if (!dialogElement.open) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      dialogElement.showModal();
    }
  };

  const openPublishedWorld = (world: BackendWorldDescriptor) =>
    void openWorld(backendWorldToFrontendDescriptor(world));

  const openFromCatalogue = (world: WorldDescriptor) => {
    const loaded = availableWorlds.find((entry) => entry.id === world.id);
    if (loaded) void openWorld(loaded);
  };

  const catalogue: WorldCatalogue = $derived({
    worlds: availableWorlds,
    open: openFromCatalogue,
    preview: (world) =>
      browser && !localOnly ? cataloguePreview(world, window.location.href) : "",
    canManage: (world) =>
      !localOnly && Boolean(world.backend && (isAdmin || currentUserId === world.backend.ownerId)),
    loading: !localOnly && (loading || !hasLoadedOnce),
    hasMore: !localOnly && !loadError && hasMore,
    error: loadError,
    loadMore: () => void loadNext(),
  });

  const restorePageScroll = () => {
    if (previousBodyOverflow === null) return;
    document.body.style.overflow = previousBodyOverflow;
    previousBodyOverflow = null;
  };

  const closeModalNow = async () => {
    resetScoreViewer();
    stopSample();
    sample = null;
    if (document.fullscreenElement === stageElement && stageElement) {
      await document.exitFullscreen().catch(() => undefined);
    }
    dialogElement?.close();
    selectedWorld = null;
    nativeFullscreen = false;
    expanded = false;
    restorePageScroll();
    await tick();
    previouslyFocused?.focus();
    previouslyFocused = null;
  };

  const requestClose = () => {
    if (!selectedWorld) return;
    if (openedFromPage) {
      openedFromPage = false;
      history.back();
      void closeModalNow();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("world");
    url.searchParams.delete("score");
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- Only the current URL query changes.
    replaceState(url, page.state);
    void closeModalNow();
  };

  const syncWorldFromUrl = async () => {
    const params = new URL(window.location.href).searchParams;
    const id = params.get("world");
    if (!id) {
      if (selectedWorld) await closeModalNow();
      return;
    }
    if (selectedWorld?.id === id) {
      if (isScoreGallery) await loadScoreRecipeFromUrl(params.get("score"));
      return;
    }
    try {
      const world = await resolveCatalogueLink(
        id,
        availableWorlds,
        localOnly ? null : source,
        window.location.href,
      );
      if (!world || disposed || new URL(window.location.href).searchParams.get("world") !== id)
        return;
      await openWorld(world, false);
    } catch {
      // A stale shared link leaves the gallery available.
    }
  };

  const toggleFullscreen = async () => {
    if (expanded) {
      expanded = false;
      return;
    }
    const stage = stageElement;
    if (!stage) return;
    if (document.fullscreenElement === stage) {
      await document.exitFullscreen().catch(() => undefined);
      return;
    }
    try {
      if (document.fullscreenEnabled) {
        await stage.requestFullscreen();
        return;
      }
    } catch {
      // Some browser contexts only permit filling the viewport.
    }
    if (stageElement === stage && dialogElement?.open) expanded = true;
  };

  const refreshCurrentUser = async () => {
    const request = ++profileRequest;
    if (!hasAuthSession()) {
      currentUserId = null;
      isAdmin = false;
      return;
    }
    try {
      const profile = await getCurrentUserProfileState({ preferCached: true });
      if (request !== profileRequest) return;
      currentUserId = profile.userId;
      const me = profile.me as { roles?: string[]; user?: { roles?: string[] } } | null;
      isAdmin = [...(me?.roles ?? []), ...(me?.user?.roles ?? [])].some(
        (role) => role.toLowerCase() === "admin",
      );
    } catch {
      if (request !== profileRequest) return;
      currentUserId = null;
      isAdmin = false;
    }
  };

  onMount(() => {
    if (!children) {
      try {
        mode = localStorage.getItem(VIEW_STORAGE_KEY) === "stream" ? "stream" : "gallery";
      } catch {
        mode = "gallery";
      }
    }
    if (!localOnly) {
      try {
        scoreWalletProvider = getBrowserEthereumProvider();
      } catch {
        // A verified Services identity can still be used from a browser without an injected wallet.
      }
      void refreshCurrentUser();
    }
    void loadNext().then(() => {
      if (!disposed) void syncWorldFromUrl();
    });

    let observer: IntersectionObserver | undefined;
    if (loadSentinel && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) void loadNext();
        },
        { rootMargin: "800px" },
      );
      observer.observe(loadSentinel);
    }

    const onPopState = () => void syncWorldFromUrl();
    const onFullscreenChange = () => {
      nativeFullscreen = Boolean(stageElement && document.fullscreenElement === stageElement);
    };
    let observedServicesToken = localOnly ? null : getToken();
    const revokeDraftHandoffs = () => {
      issuedDraftHandoffs.forEach(revokeScoreDraftHandoff);
      issuedDraftHandoffs.clear();
    };
    const onAuthChange = () => {
      void refreshCurrentUser();
      const token = getToken();
      if (token === observedServicesToken) return;
      observedServicesToken = token;
      revokeDraftHandoffs();
      void refreshScoreOwner();
    };
    const onAccountsChanged = (accounts: unknown) => {
      revokeDraftHandoffs();
      void refreshScoreOwner(accounts);
    };
    scoreWalletProvider?.on?.("accountsChanged", onAccountsChanged);
    window.addEventListener("popstate", onPopState);
    if (!localOnly) {
      window.addEventListener("auth:change", onAuthChange);
      window.addEventListener("storage", onAuthChange);
    }
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      disposed = true;
      stopSample();
      observer?.disconnect();
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("auth:change", onAuthChange);
      window.removeEventListener("storage", onAuthChange);
      scoreWalletProvider?.removeListener?.("accountsChanged", onAccountsChanged);
      resetScoreViewer();
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      restorePageScroll();
    };
  });
</script>

{#if children}
  {@render children(catalogue)}
{:else}
  <div class="browser-art" aria-hidden="true">
    <img
      src={asset("/site/images/collective_performative_intelligence.jpeg")}
      alt=""
      fetchpriority="high"
    />
  </div>

  <section class="world-browser" aria-label="Worlds">
    <div class="browser-toolbar">
      <div class="browser-actions">
        <div class="view-toggle" role="group" aria-label="World browsing view">
          <button
            type="button"
            class:is-active={mode === "gallery"}
            aria-pressed={mode === "gallery"}
            onclick={() => setMode("gallery")}>Gallery</button
          >
          <button
            type="button"
            class:is-active={mode === "stream"}
            aria-pressed={mode === "stream"}
            onclick={() => setMode("stream")}>One by one</button
          >
        </div>
        <a class="publish-link" href={resolve("/worlds/upload")}
          >Publish a World <span aria-hidden="true">↗</span></a
        >
      </div>
    </div>

    {#if worlds.length > 0}
      {#if mode === "gallery"}
        <div class="gallery-list" aria-label="World gallery">
          {#each worlds as world (world.id)}
            <WorldTile
              {world}
              mode="gallery"
              canManage={isAdmin || currentUserId === world.ownerId}
              onOpen={openPublishedWorld}
            />
          {/each}
        </div>
      {:else}
        <div class="stream-list" aria-label="Worlds one by one">
          {#each worlds as world (world.id)}
            <WorldTile
              {world}
              mode="stream"
              canManage={isAdmin || currentUserId === world.ownerId}
              onOpen={openPublishedWorld}
            />
          {/each}
        </div>
      {/if}
    {:else if hasLoadedOnce && !loading && !loadError}
      <p class="browser-status">No Worlds have been published yet.</p>
    {/if}

    {#if loadError}
      <div class="browser-status" role="status">
        <p>
          {worlds.length
            ? "More Worlds could not be loaded."
            : "The Worlds registry is unavailable."}
        </p>
        <button type="button" onclick={() => void loadNext()}>Try again</button>
      </div>
    {/if}
    {#if loading || !hasLoadedOnce}
      <p class="browser-status" role="status">Loading Worlds…</p>
    {/if}
    <div class="load-sentinel" bind:this={loadSentinel}></div>
    {#if hasMore && !loading && !loadError && worlds.length > 0}
      <button class="load-more" type="button" onclick={() => void loadNext()}
        >Load more Worlds</button
      >
    {/if}
  </section>
{/if}

{#if selectedWorld}
  <dialog
    bind:this={dialogElement}
    class="world-dialog"
    class:expanded
    aria-label={selectedWorld.name}
    oncancel={(event) => {
      event.preventDefault();
      requestClose();
    }}
    onclick={(event) => {
      if (event.target === dialogElement) requestClose();
    }}
  >
    <div class="world-stage" bind:this={stageElement}>
      <div class="stage-bar">
        <h2>{selectedWorld.name}</h2>
        <div class="stage-actions">
          {#if sample && sample.worldId !== TONE_WORLD_ID}
            <button
              type="button"
              class="stage-studio"
              aria-pressed={Boolean(audio)}
              title="Listen to the local study at 120 BPM"
              onclick={() => void toggleSample()}
            >
              {audio ? "Stop" : "Play sample"}
            </button>
          {/if}
          {#if scoreResult?.scope === "public"}
            <button class="stage-studio" type="button" onclick={() => void copyScoreLink()}
              >Copy link</button
            >
          {/if}
          {#if scoreResult?.scope === "draft"}
            <button class="stage-studio" type="button" onclick={openDraftInStudio}
              >Open in Studio</button
            >
          {:else if galleryStudioUrl}
            <a
              class="stage-studio"
              href={resolve(galleryStudioUrl)}
              target="_blank"
              rel="noopener noreferrer">Open in Studio</a
            >
          {/if}
          <button
            type="button"
            aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            onclick={() => void toggleFullscreen()}>{fullscreen ? "⤡" : "⤢"}</button
          >
          <button type="button" aria-label="Close World" title="Close" onclick={requestClose}
            >×</button
          >
        </div>
      </div>
      <div class="world-player">
        {#if sampleLoading}
          <p class="score-link-loading" role="status">Opening local study…</p>
        {:else if scoreLinkChecking}
          <p class="score-link-loading" role="status">Opening shared score…</p>
        {:else}
          {#key selectedWorld.id}
            <WorldFrame
              world={selectedWorld}
              input={sample ?? scoreInput}
              onScoreViewerRequest={isScoreGallery ? handleScoreViewerRequest : undefined}
            />
          {/key}
        {/if}
        {#if scoreNotice}
          <button class="score-notice" type="button" onclick={() => (scoreNotice = "")}>
            <span role="status">{scoreNotice}</span><span aria-hidden="true"> ×</span>
          </button>
        {/if}
      </div>
    </div>
  </dialog>
{/if}

<style lang="postcss">
  @reference "$lib/styles/style.css";

  .world-browser {
    position: relative;
    z-index: 1;
    flex: 1;
    min-height: calc(100svh + var(--nav-offset, 3.5rem));
    padding: calc(var(--nav-offset, 3.5rem) + 1.5rem) clamp(0.65rem, 2vw, 2rem) 3rem;
    background: transparent;
    color: #fff !important;
  }

  .browser-art {
    position: absolute;
    inset: 0 0 auto;
    z-index: 0;
    pointer-events: none;
  }

  .browser-art img {
    display: block;
    width: 100%;
    height: auto;
  }

  .browser-art::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(
      180deg,
      rgba(4, 8, 11, 0.55),
      rgba(4, 8, 11, 0.48) 42%,
      #070b0e 100%
    );
  }

  .browser-toolbar {
    display: flex;
    align-items: end;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 1rem;
    margin: 0 0 1.2rem;
    padding: 0 clamp(0.25rem, 1vw, 0.75rem);
  }

  .browser-actions,
  .view-toggle {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }

  .browser-actions {
    flex-wrap: wrap;
    gap: 1rem;
  }

  .view-toggle {
    padding: 0.25rem;
    border: 1px solid rgba(255, 255, 255, 0.24);
    border-radius: 0.35rem;
    background: rgba(255, 255, 255, 0.04);
  }

  .view-toggle button,
  .publish-link,
  .load-more,
  .browser-status button {
    border: 0;
    border-radius: 0.25rem;
    padding: 0.48rem 0.75rem;
    background: transparent;
    color: rgba(255, 255, 255, 0.72);
    font-size: 0.82rem;
    cursor: pointer;
    text-decoration: none;
  }

  .view-toggle button.is-active {
    background: rgba(141, 229, 250, 0.18);
    color: #fff;
  }

  .view-toggle button:hover,
  .publish-link:hover,
  .load-more:hover,
  .browser-status button:hover {
    color: #fff;
  }

  .publish-link {
    border: 1px solid rgba(255, 255, 255, 0.3);
    white-space: nowrap;
  }

  .gallery-list {
    columns: 16rem;
    column-gap: 0.8rem;
    width: 100%;
  }

  .stream-list {
    height: min(80svh, 60rem);
    overflow-y: auto;
    scroll-snap-type: y mandatory;
    scrollbar-color: #47636c #10191e;
  }

  .stream-list:focus-visible,
  .view-toggle button:focus-visible,
  .publish-link:focus-visible,
  .load-more:focus-visible {
    outline: 2px solid #8de5fa;
    outline-offset: 2px;
  }

  .browser-status {
    margin: 2rem 0;
    color: #ffffff !important;
    text-align: center;
  }

  .browser-status button,
  .load-more {
    border: 1px solid rgba(255, 255, 255, 0.3);
  }

  .load-more {
    display: block;
    margin: 1rem auto;
  }

  .load-sentinel {
    height: 1px;
  }

  .world-dialog {
    position: fixed;
    inset: 0;
    width: min(96vw, 110rem);
    height: min(93dvh, 75rem);
    max-width: none;
    max-height: none;
    margin: auto;
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.28);
    border-radius: 0.5rem;
    overflow: hidden;
    background: #080d11;
    color: #fff;
    box-shadow: 0 30px 100px rgba(0, 0, 0, 0.7);
  }

  .world-dialog.expanded {
    width: 100vw;
    height: 100dvh;
    border: 0;
    border-radius: 0;
  }

  .world-dialog::backdrop {
    background: rgba(1, 5, 8, 0.82);
    backdrop-filter: blur(7px);
  }

  .world-stage {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    background: #080d11;
  }

  .world-stage:fullscreen {
    width: 100vw;
    height: 100dvh;
  }

  .stage-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    flex: none;
    min-height: 3.35rem;
    padding: 0.45rem 0.6rem 0.45rem 1rem;
    border-bottom: 1px solid rgba(255, 255, 255, 0.14);
  }

  .stage-bar h2 {
    margin: 0;
    overflow: hidden;
    color: #fff;
    font-size: 0.95rem;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .stage-actions {
    display: flex;
    flex: none;
    gap: 0.35rem;
  }

  .stage-actions button,
  .stage-studio {
    display: grid;
    height: 2.35rem;
    place-items: center;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 0.3rem;
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
    cursor: pointer;
    line-height: 1;
  }

  .stage-actions button {
    width: 2.35rem;
    font-size: 1.35rem;
  }

  .stage-studio,
  .stage-actions button.stage-studio {
    width: auto;
    padding-inline: 0.75rem;
    font-size: 0.82rem;
    text-decoration: none;
    white-space: nowrap;
  }

  .stage-actions button:hover,
  .stage-studio:hover {
    background: rgba(255, 255, 255, 0.18);
  }

  .stage-actions button:focus-visible,
  .stage-studio:focus-visible {
    outline: 2px solid #8de5fa;
  }

  .world-player {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .score-link-loading {
    margin: auto;
  }

  .score-notice {
    position: absolute;
    inset: auto 1rem 1rem auto;
    max-width: calc(100% - 2rem);
    padding: 0.7rem 0.95rem;
    background: #161d23;
    border: 1px solid rgba(255, 255, 255, 0.24);
    border-radius: 0.3rem;
    color: #fff;
    cursor: pointer;
  }

  .world-player :global(.world-frame-shell) {
    border: 0;
    border-radius: 0;
  }

  .world-player :global(.world-frame) {
    min-height: 0;
  }

  @media (max-width: 640px) {
    .world-browser {
      padding-left: 0.55rem;
      padding-right: 0.55rem;
    }

    .browser-toolbar {
      align-items: start;
    }

    .browser-actions {
      width: 100%;
      justify-content: space-between;
    }

    .gallery-list {
      columns: 2 9rem;
      column-gap: 0.55rem;
    }

    .stage-bar {
      gap: 0.4rem;
      padding-inline: 0.45rem;
    }

    .stage-studio,
    .stage-actions button.stage-studio {
      padding-inline: 0.5rem;
    }

    .world-dialog {
      width: 100vw;
      height: 100dvh;
      border: 0;
      border-radius: 0;
    }
  }
</style>
