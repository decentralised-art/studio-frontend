<script lang="ts">
  import { browser } from "$app/environment";
  import { base } from "$app/paths";
  import { onDestroy, onMount } from "svelte";
  import { readWorldSourceSelection, type WorldSourceSelection } from "$lib/worlds/interaction";
  import { buildWorldAssetUrl } from "$lib/worlds/api";
  import { createBackendWorldHost, type BackendWorldHost } from "$lib/worlds/backendHost";
  import {
    isTrustedScoreFrame,
    makeScoreViewerReply,
    readScoreViewerRequest,
    type ScoreViewerReply,
    type ScoreViewerRequest,
  } from "$lib/worlds/scoreGalleryHost";
  import {
    isWorldRuntimeMessage,
    WORLD_ERROR_MESSAGE_TYPE,
    WORLD_READY_MESSAGE_TYPE,
    WORLD_RENDERED_MESSAGE_TYPE,
    WORLD_STATE_MESSAGE_TYPE,
    type WorldDescriptor,
    type WorldRuntimeInput,
    type WorldRuntimeMessage,
    type WorldStateMessage,
  } from "$lib/worlds/types";

  type Props = {
    world: WorldDescriptor;
    input: WorldRuntimeInput | null;
    srcOverride?: string;
    title?: string;
    showStatus?: boolean;
    sandboxPermissions?: string;
    onSourceSelection?: (selection: WorldSourceSelection) => void;
    onScoreViewerRequest?: (request: ScoreViewerRequest) => Promise<ScoreViewerReply | undefined>;
  };

  let {
    world,
    input,
    srcOverride,
    title = world.name,
    showStatus = false,
    sandboxPermissions,
    onSourceSelection,
    onScoreViewerRequest,
  }: Props = $props();

  let iframeElement: HTMLIFrameElement | null = $state(null);
  let frameLoaded = $state(false);
  let worldReady = $state(false);
  let statusText = $state("Loading world");
  let errorText = $state("");
  let sdkFrameSrc = $state("");
  let worldHost: BackendWorldHost | null = null;
  let worldHostKey = "";
  let hostGeneration = 0;

  const usesSdkWorldHost = $derived(world.source === "backend");
  const rawSrc = $derived.by(() => {
    const entry = srcOverride ?? world.entry;
    if (world.source === "backend") return buildWorldAssetUrl(entry);
    return srcOverride ?? `${base}${world.entry}`;
  });
  const src = $derived(usesSdkWorldHost ? sdkFrameSrc || "about:blank" : rawSrc);
  const hostsScoreViewer = $derived(
    browser && Boolean(onScoreViewerRequest) && isTrustedScoreFrame(world, rawSrc, window.location),
  );
  const resolvedSandboxPermissions = $derived.by(() => {
    if (sandboxPermissions) return sandboxPermissions;
    if (world.source !== "backend") return "allow-scripts allow-same-origin allow-downloads";
    const permissions = world.permissions ?? [];
    return permissions.includes("browser.downloads")
      ? "allow-scripts allow-downloads"
      : "allow-scripts";
  });

  const cloneWorldRuntimeInput = (value: WorldRuntimeInput): WorldRuntimeInput =>
    JSON.parse(JSON.stringify(value)) as WorldRuntimeInput;

  const disposeWorldHost = () => {
    worldHost?.dispose();
    worldHost = null;
    worldHostKey = "";
    sdkFrameSrc = "";
  };

  const resetRuntimeState = () => {
    frameLoaded = false;
    worldReady = false;
    statusText = "Loading world";
    errorText = "";
  };

  const postInput = () => {
    if (!browser || !iframeElement?.contentWindow || !input) return;
    if (usesSdkWorldHost) {
      const payload = hostsScoreViewer ? input : { ...input, scoreViewer: undefined };
      worldHost?.pushState({ payload: cloneWorldRuntimeInput(payload) });
      statusText = worldReady ? "Sent world state" : "Waiting for world runtime";
      return;
    }
    const message: WorldStateMessage = {
      type: WORLD_STATE_MESSAGE_TYPE,
      payload: cloneWorldRuntimeInput(input),
    };
    iframeElement.contentWindow.postMessage(message, "*");
    statusText = worldReady ? "Sent world state" : "Waiting for world runtime";
  };

  const handleFrameLoad = () => {
    frameLoaded = true;
    postInput();
  };

  const handleRuntimeMessage = (message: WorldRuntimeMessage) => {
    if (message.worldId !== world.id) return;
    if (message.type === WORLD_READY_MESSAGE_TYPE) {
      worldReady = true;
      errorText = "";
      statusText = "World ready";
      postInput();
      return;
    }
    if (message.type === WORLD_RENDERED_MESSAGE_TYPE) {
      statusText = "World rendered";
      return;
    }
    if (message.type === WORLD_ERROR_MESSAGE_TYPE) {
      errorText = message.message;
      statusText = "World error";
    }
  };

  $effect(() => {
    const currentFrame = iframeElement;
    const currentWorld = world;
    const currentSrc = rawSrc;
    const currentScoreViewer = hostsScoreViewer;

    if (!browser || !currentFrame || currentWorld.source !== "backend") {
      hostGeneration += 1;
      disposeWorldHost();
      return;
    }

    const nextHostKey = `${currentWorld.id}:${currentSrc}:${currentScoreViewer}`;
    if (worldHost && worldHostKey === nextHostKey) return;

    const generation = ++hostGeneration;
    disposeWorldHost();
    resetRuntimeState();
    void createBackendWorldHost({
      permissions: currentWorld.permissions ?? [],
      valueLimits: currentWorld.backend?.valueLimits,
      iframe: currentFrame,
      ...(currentScoreViewer ? { worldId: currentWorld.id, accessToken: null } : {}),
      onReady: () => {
        if (generation !== hostGeneration) return;
        worldReady = true;
        errorText = "";
        statusText = "World ready";
        postInput();
      },
      onRendered: () => {
        if (generation !== hostGeneration) return;
        statusText = "World rendered";
      },
      onError: (message) => {
        if (generation !== hostGeneration) return;
        errorText = message.message;
        statusText = "World error";
      },
    })
      .then((host) => {
        if (generation !== hostGeneration || iframeElement !== currentFrame) {
          host.dispose();
          return;
        }
        worldHost = host;
        worldHostKey = nextHostKey;
        const entry = new URL(currentSrc, window.location.href);
        if (currentScoreViewer) {
          entry.searchParams.set("worldId", currentWorld.id);
          if (currentWorld.backend?.bundleHash) {
            entry.searchParams.set("v", currentWorld.backend.bundleHash);
          }
        }
        sdkFrameSrc = host.worldUrl(entry.href);
      })
      .catch((error) => {
        if (generation !== hostGeneration) return;
        errorText = error instanceof Error ? error.message : "Could not start World host";
        statusText = "World error";
      });
  });

  $effect(() => {
    const currentInput = input;
    const currentFrame = iframeElement;
    if (!browser || !currentInput || !currentFrame || !frameLoaded) return;
    postInput();
  });

  const handleScoreViewerMessage = async (event: MessageEvent) => {
    const viewer = input?.surface === "world-page" ? input.scoreViewer : undefined;
    const handleRequest = onScoreViewerRequest;
    const source = iframeElement?.contentWindow ?? null;
    if (!hostsScoreViewer || !worldReady || !viewer || !handleRequest || !source) return;
    const request = readScoreViewerRequest(event, {
      source,
      worldId: world.id,
      channelToken: worldHost?.channelToken,
      revision: viewer.revision,
    });
    if (!request) return;
    const host = worldHost;
    const response = await handleRequest(request);
    if (
      response &&
      hostsScoreViewer &&
      host === worldHost &&
      source === iframeElement?.contentWindow &&
      request.revision === input?.scoreViewer?.revision
    )
      source.postMessage(makeScoreViewerReply(request, response), "*");
  };

  onMount(() => {
    const handleMessage = (event: MessageEvent) => {
      void handleScoreViewerMessage(event);
      const selection = worldReady
        ? readWorldSourceSelection(event, {
            source: iframeElement?.contentWindow ?? null,
            worldId: worldHost?.worldId,
            channelToken: worldHost?.channelToken,
            context: input?.interaction,
          })
        : null;
      if (selection) onSourceSelection?.(selection);
      if (event.source !== iframeElement?.contentWindow || !isWorldRuntimeMessage(event.data))
        return;
      handleRuntimeMessage(event.data);
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  });

  onDestroy(() => {
    hostGeneration += 1;
    disposeWorldHost();
    worldReady = false;
  });
</script>

<div class="world-frame-shell">
  {#if showStatus || errorText}
    <div class="world-frame-status" class:is-error={Boolean(errorText)}>
      {errorText || statusText}
    </div>
  {/if}
  <iframe
    bind:this={iframeElement}
    class="world-frame"
    {src}
    {title}
    sandbox={resolvedSandboxPermissions}
    referrerpolicy="no-referrer"
    onload={handleFrameLoad}
  ></iframe>
</div>

<style lang="postcss">
  @reference "$lib/styles/style.css";

  .world-frame-shell {
    @apply relative flex min-h-0 flex-1 overflow-hidden rounded-md border border-white/10 bg-white;
  }

  .world-frame {
    @apply h-full min-h-[190px] w-full border-0 bg-white;
  }

  .world-frame-status {
    @apply absolute right-2 top-2 z-10 rounded-md border border-white/15 bg-black/70 px-2 py-1 text-[0.52rem] uppercase tracking-[0.16em] text-white/70;
  }

  .world-frame-status.is-error {
    @apply border-rose-300/30 bg-rose-950/80 text-rose-100;
  }

  :global(:root[data-theme="light"] .world-frame-shell) {
    border-color: var(--studio-node-border) !important;
  }
</style>
