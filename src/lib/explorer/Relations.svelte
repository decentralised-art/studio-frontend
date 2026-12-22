<script lang="ts">
  import { SvelteSet, SvelteMap } from "svelte/reactivity";
  import { onDestroy } from "svelte";
  import { client } from "./client";
  import {
    eventLinks,
    errorText,
    same,
    short,
    valid,
    type Snapshot,
    type IndexState,
    type Link,
    type Graph,
  } from "./model";
  import Icon from "./Icon.svelte";
  import Mark from "./Mark.svelte";
  let {
    s,
    chain,
    index,
    label,
    open,
    more,
    showTerm,
  }: {
    s: Snapshot;
    chain: number;
    index: IndexState | null;
    label: (a: string) => string;
    open: (a: string) => void;
    more: () => void;
    showTerm: (value: string) => void;
  } = $props();
  const modes = $derived(s.live ? ["Calls", "Candidates"] : ["Roles", "Calls", "Candidates"]);
  let selection = $state<string>(),
    depth = $state(1),
    height = $state<number | null>(null),
    loading = $state(false),
    problem = $state(""),
    zoom = $state(1),
    large = $state(false);
  let partial = $state(false),
    replacement = $state<Link[] | null>(null);
  const tip = $derived(s.outgoing?.tip ?? index?.tip ?? s.entry.block_number ?? 0);
  const floor = $derived(Math.min(tip, s.entry.block_number ?? index?.from_block ?? 0));
  const root = $derived(s.address.toLowerCase());
  let timer: ReturnType<typeof setTimeout>, job: AbortController | undefined;
  const fromGraph = (a?: Graph, b?: Graph) =>
    [...(a?.edges || []), ...(b?.edges || [])].map((e) => ({
      from: e.from,
      to: e.to,
      label: e.role,
    }));
  const candidates = $derived(
    (s.discovery?.findings || [])
      .filter((f) => !s.live || f.contract !== false)
      .map((f) => ({
        from: root,
        to: f.address,
        label: s.live && f.source === "getter" ? f.evidence : f.source,
      })),
  );
  const calls = $derived([...(s.received?.items || []), ...(s.sent?.items || [])]);
  const executed = $derived.by(() => {
    const edges = eventLinks(calls);
    if (!s.live) return edges;
    // Keep one line per pair while retaining each distinct call on that line.
    const labels = new SvelteMap<string, Set<string>>();
    for (const { frame: f } of calls) {
      if (!f.to || !f.success || f.reverted || f.op.includes("CREATE") || f.op === "TX") continue;
      const key = (f.from + f.to).toLowerCase();
      const names = labels.get(key) ?? new SvelteSet<string>();
      names.add(f.method || f.selector || f.op);
      labels.set(key, names);
    }
    return edges.map((edge) => ({
      ...edge,
      label: [...(labels.get((edge.from + edge.to).toLowerCase()) ?? [])].join("\n") || edge.label,
    }));
  });
  const mode = $derived(
    selection ?? (!s.live ? "Roles" : executed.length ? "Calls" : "Candidates"),
  );
  const links = $derived(
    replacement ??
      (mode === "Roles"
        ? fromGraph(s.incoming, s.outgoing)
        : mode === "Calls"
          ? executed
          : candidates),
  );
  const incomplete = $derived(
    replacement !== null
      ? partial
      : mode === "Roles"
        ? [s.outgoing, s.incoming].some((g) => !g?.complete || g.truncated)
        : mode === "Calls"
          ? [s.received, s.sent].some((p) => !p?.complete || p.truncated)
          : !s.discovery || s.discovery.truncated,
  );
  function load() {
    clearTimeout(timer);
    job?.abort();
    problem = "";
    partial = false;
    if (mode !== "Roles" || (depth === 1 && height === null)) {
      replacement = null;
      loading = false;
      return;
    }
    loading = true;
    replacement = [];
    const ctrl = new AbortController();
    job = ctrl;
    const net = client(chain, ctrl.signal),
      params = { depth, at_block: height ?? undefined };
    timer = setTimeout(async () => {
      try {
        const [a, b] = await Promise.all([
          net.graph(root, "in", params),
          net.graph(root, "out", params),
        ]);
        if (ctrl.signal.aborted) return;
        replacement = fromGraph(a, b);
        partial = [a, b].some((g) => !g.complete || g.truncated);
      } catch (e) {
        if (!ctrl.signal.aborted) problem = errorText(e);
      } finally {
        if (!ctrl.signal.aborted) loading = false;
      }
    }, 140);
  }
  onDestroy(() => {
    job?.abort();
    clearTimeout(timer);
  });
  let pane = $state<HTMLDivElement>(),
    width = $state(800),
    room = $state(430);
  let hover = $state(""),
    drag = $state(false);
  let graph: HTMLElement;
  $effect(() => {
    if (!large) return;
    // Keep keyboard and screen-reader navigation within the expanded graph.
    const muted: HTMLElement[] = [];
    let node: HTMLElement | null = graph;
    while (node?.parentElement && !node.classList.contains("studioFrame")) {
      for (const other of node.parentElement.children) {
        if (other !== node && other instanceof HTMLElement && !other.inert) {
          muted.push(other);
          other.inert = true;
        }
      }
      node = node.parentElement;
    }
    return () => {
      for (const el of muted) el.inert = false;
    };
  });
  let pos: { x: number; y: number; l: number; t: number; id: number } | undefined;
  const layout = $derived.by(() => {
    const cols: string[][] = [[], [], [root], [], []];
    const seen = new SvelteSet([root]);
    function add(a: string, n: number) {
      const key = a.toLowerCase();
      if (valid(key) && !seen.has(key)) {
        cols[n].push(key);
        seen.add(key);
      }
    }
    for (const l of links) {
      if (same(l.from, root)) add(l.to, 3);
      if (same(l.to, root)) add(l.from, 1);
    }
    if (depth === 2)
      for (const l of links) {
        if (cols[3].includes(l.from.toLowerCase())) add(l.to, 4);
        if (cols[1].includes(l.to.toLowerCase())) add(l.from, 0);
      }
    const used = cols.map((c, i) => (c.length ? i : -1)).filter((i) => i >= 0);
    const count = Math.max(...cols.map((c) => c.length));
    const portrait = width < 530 && used.length > 1;
    const two = used.length === 2 && count === 1;
    const compact = portrait && !two;
    const span = compact ? 109 : two ? 206 : 170;
    const gap = portrait
      ? 9
      : two
        ? Math.min(190, Math.max(108, width - 2 * span - 124))
        : used.length > 3
          ? 48
          : Math.min(128, Math.max(66, (width - span * 3 - 72) / 2));
    const tall = two && s.live;
    const row = tall ? 125 : compact ? 61 : 72;
    const stride = row + (compact ? 11 : count <= 2 ? 48 : 29);
    const pitch = portrait ? (two ? row + (room < 300 ? 10 : 54) : row + 49) : span + gap;
    const w = portrait
      ? Math.max(2 * 10 + span * count + (count - 1) * gap, 265)
      : (used.length - 1) * pitch + span + 48;
    const h = portrait
      ? pitch * (used.length - 1) + row + 24
      : row + stride * (count - 1) + (tall ? 106 : 28);
    const points = used.flatMap((n, idx) =>
      cols[n].map((a, i) => {
        const off = i - (cols[n].length - 1) / 2;
        const side = n - 2;
        const rel = links.filter((l) => (side < 0 ? same(l.from, a) : same(l.to, a)));
        const items = side === 0 ? [] : [...new SvelteSet(rel.flatMap((l) => l.label.split("\n")))];
        const x = portrait ? w / 2 + off * (span + gap) : 24 + span / 2 + idx * pitch;
        const y = portrait
          ? 12 + row / 2 + idx * pitch
          : h / 2 + off * stride + (tall ? (idx ? 27 : -27) : 0);
        const full = tall && side !== 0;
        const box = full ? 62 + Math.min(items.length, 3) * 27 : tall ? 88 : row;
        return { x, y, a, side, items, box, full };
      }),
    );
    const byId = new Map(points.map((p) => [p.a, p]));
    const lines = links.flatMap((link, i) => {
      const a = byId.get(link.from.toLowerCase()),
        b = byId.get(link.to.toLowerCase());
      if (!a || !b || a === b) return [];
      const parts = tall && !portrait ? link.label.split("\n").slice(0, 3) : [link.label];
      const inbound = a.side < 0 && b.side <= 0;
      return parts.map((name, j) => {
        const shift = (j - (parts.length - 1) / 2) * 22;
        const sign = portrait ? Math.sign(b.y - a.y) || 1 : Math.sign(b.x - a.x) || 1;
        const yFor = (p: typeof a) => (p.full ? p.y - p.box / 2 + 75 + j * 27 : p.y + shift);
        const x1 = portrait ? a.x : a.x + (sign * span) / 2,
          x2 = portrait ? b.x : b.x - (sign * span) / 2;
        const y1 = portrait ? a.y + (sign * a.box) / 2 : yFor(a),
          y2 = portrait ? b.y - (sign * b.box) / 2 : yFor(b);
        const mid = (x1 + x2) / 2,
          cy = (y1 + y2) / 2;
        const d = portrait
          ? "M" + x1 + " " + y1 + " C" + x1 + " " + cy + " " + x2 + " " + cy + " " + x2 + " " + y2
          : "M" +
            x1 +
            " " +
            y1 +
            " C" +
            mid +
            " " +
            y1 +
            " " +
            mid +
            " " +
            y2 +
            " " +
            x2 +
            " " +
            y2;
        return { key: i + "-" + j, d, x1, x2, y1, y2, inbound, from: a.a, to: b.a, name };
      });
    });
    return { points, lines, span, w, h, portrait, compact, tall };
  });
  const fit = $derived(
    Math.max(
      layout.portrait && layout.tall ? 0.8 : 0.65,
      Math.min(1.05, width / layout.w, (room - 8) / layout.h),
    ),
  );
  const scale = $derived(fit * zoom);
  function centre() {
    if (!pane) return;
    pane.scrollTo({
      left: Math.max(0, (pane.scrollWidth - width) / 2),
      top: Math.max(0, (pane.scrollHeight - room) / 2),
    });
  }
  $effect(() => {
    const node = pane;
    if (node && width && room && layout && scale) {
      const id = requestAnimationFrame(centre);
      return () => cancelAnimationFrame(id);
    }
  });
  function reset() {
    zoom = 1;
    centre();
  }
  function down(e: PointerEvent) {
    if (
      !pane ||
      (e.target as HTMLElement)?.closest("button") ||
      e.button !== 0 ||
      e.pointerType === "touch"
    )
      return;
    pos = { x: e.clientX, y: e.clientY, l: pane.scrollLeft, t: pane.scrollTop, id: e.pointerId };
    pane.setPointerCapture(pos.id);
    drag = true;
  }
  function pan(e: PointerEvent) {
    if (!pos || !pane || e.pointerId !== pos.id) return;
    pane.scrollLeft = pos.l + pos.x - e.clientX;
    pane.scrollTop = pos.t + pos.y - e.clientY;
  }
  function end() {
    pos = undefined;
    drag = false;
  }
  const scope = $derived(
    mode === "Roles"
      ? "Roles registered in DCN"
      : mode === "Calls"
        ? s.live
          ? "Calls in the deployment transaction"
          : "Calls in sampled executions"
        : "Possible links from code and reads",
  );
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") large = false;
  }}
/>
<section bind:this={graph} class="rmap" class:large aria-label="Contract graph">
  <div class="rhead">
    <div class="segments" role="group" aria-label="Evidence">
      {#each modes as m (m)}
        <button
          aria-pressed={mode === m}
          onclick={() => {
            selection = m;
            depth = 1;
            height = null;
            zoom = 1;
            load();
          }}>{m}</button
        >
      {/each}
    </div>
    {#if mode === "Roles"}
      <button
        class="tool depth"
        aria-label="Graph depth"
        title="Toggle graph depth"
        onclick={() => {
          depth = depth === 1 ? 2 : 1;
          zoom = 1;
          load();
        }}>{depth === 1 ? "1 hop" : "2 hops"}</button
      >
    {/if}
    <div class="maptools">
      <button
        class="xicon"
        aria-label="Zoom out"
        disabled={zoom <= 0.6}
        onclick={() => (zoom = Math.max(0.6, zoom - 0.2))}><Icon name="minus" size={14} /></button
      >
      <button class="reset" title="Fit graph" aria-label="Reset zoom" onclick={reset}
        >{Math.round(zoom * 100)}%</button
      >
      <button
        class="xicon"
        aria-label="Zoom in"
        disabled={zoom >= 2.6}
        onclick={() => (zoom = Math.min(2.6, zoom + 0.2))}><Icon name="plus" size={14} /></button
      >
      <button
        class="xicon"
        title={large ? "Collapse map" : "Expand map"}
        aria-label={large ? "Collapse map" : "Expand map"}
        onclick={() => {
          large = !large;
          zoom = 1;
        }}><Icon name={large ? "close" : "expand"} size={15} /></button
      >
    </div>
  </div>
  <div class="canvas" class:fuzzy={mode === "Candidates"}>
    <div
      class="viewport"
      class:drag
      bind:this={pane}
      bind:clientWidth={width}
      bind:clientHeight={room}
      role="group"
      aria-label={scope}
      onpointerdown={down}
      onpointermove={pan}
      onpointerup={end}
      onlostpointercapture={end}
      onpointercancel={end}
    >
      <div
        class="bounds"
        style:width={Math.ceil(layout.w * scale) + "px"}
        style:height={Math.ceil(layout.h * scale) + "px"}
      >
        <div
          class="mapinner"
          class:compact={layout.compact}
          style:width={layout.w + "px"}
          style:height={layout.h + "px"}
          style:transform={"scale(" + scale + ")"}
        >
          <svg width={layout.w} height={layout.h} aria-hidden="true">
            {#each layout.lines as line (line.key)}
              <g
                class:incoming={line.inbound}
                class:quiet={hover && !same(hover, line.from) && !same(hover, line.to)}
              >
                <path d={line.d} fill="none" stroke="currentColor" stroke-width="1.6"></path>
                <circle
                  cx={line.x1}
                  cy={line.y1}
                  r="4.25"
                  fill="var(--studio-flow-bg)"
                  stroke="currentColor"
                  stroke-width="1.6"
                ></circle>
                <circle
                  cx={line.x2}
                  cy={line.y2}
                  r="4.25"
                  fill="currentColor"
                  stroke="var(--studio-flow-bg)"
                  stroke-width="1"
                ></circle>
                <path
                  d="M-5 -4L2 0L-5 4"
                  stroke="currentColor"
                  fill="none"
                  stroke-width="1.9"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  transform={"translate(" +
                    (line.x1 + line.x2) / 2 +
                    " " +
                    (line.y1 + line.y2) / 2 +
                    ") rotate(" +
                    (Math.atan2(
                      (line.y2 - line.y1) * (layout.portrait ? 1 : 2),
                      (line.x2 - line.x1) * (layout.portrait ? 2 : 1),
                    ) *
                      180) /
                      Math.PI +
                    ")"}
                ></path>
              </g>
            {/each}
          </svg>
          {#each layout.points as p (p.a)}
            <div
              class="unit"
              class:root={!p.side}
              class:inbound={p.side < 0}
              class:full={p.full}
              style:width={layout.span + "px"}
              style:height={p.box + "px"}
              style:left={p.x - layout.span / 2 + "px"}
              style:top={p.y - p.box / 2 + "px"}
            >
              <button
                class="vertex"
                aria-current={!p.side ? "true" : undefined}
                title={p.a}
                aria-label={p.side ? "Open " + label(p.a) : "Show " + label(p.a) + " source"}
                onpointerenter={() => (hover = p.a)}
                onpointerleave={() => (hover = "")}
                onfocus={() => (hover = p.a)}
                onblur={() => (hover = "")}
                onclick={() => {
                  if (p.side) {
                    large = false;
                    open(p.a);
                  } else {
                    large = false;
                    showTerm(label(p.a));
                  }
                }}
              >
                {#if !layout.compact}<Mark
                    value={p.a}
                    focus={!p.side}
                    size={layout.tall ? 24 : 19}
                  />{/if}
                <span class="nodecopy">
                  <strong>{label(p.a)}</strong>
                  <span class="sublabel"
                    >{p.items.length && !p.full ? p.items.join(" · ") : short(p.a)}</span
                  >
                </span>
                {#if p.side && !layout.compact}<Icon name="external" size={13} />{/if}
              </button>
              {#if p.full}
                {#each p.items.slice(0, 3) as sig, i (i)}
                  <button
                    class="portrow"
                    title={"Locate " + sig + " in source"}
                    onclick={() => {
                      large = false;
                      showTerm(sig);
                    }}><span>{sig}</span><Icon name="code" size={14} /></button
                  >
                {/each}
              {/if}
            </div>
          {/each}
        </div>
      </div>
    </div>
    {#if problem || loading || !layout.lines.length}
      <p class="nomap" role="status">
        {problem ||
          (loading
            ? "Reading block…"
            : mode === "Roles"
              ? "No registered roles in this view."
              : mode === "Calls"
                ? "No calls in this sample."
                : "No contract candidates found.")}
      </p>
    {/if}
  </div>
  <div class="strip">
    {#if mode === "Roles"}
      <span class="number">Block #{height ?? tip}</span>
      <input
        aria-label="Block height"
        type="range"
        min={floor}
        max={tip}
        value={height ?? tip}
        disabled={floor === tip}
        oninput={(e) => {
          height = Number(e.currentTarget.value);
          load();
        }}
      />
      <button
        class="textAction"
        onclick={() => {
          height = null;
          load();
        }}>Latest</button
      >
    {:else}
      <span class="scope" title={scope}
        >{s.live && mode === "Calls"
          ? calls.length
            ? (s.execution?.archived_at_block
                ? "Archived deployment · #"
                : (s.execution?.trace_provider || "PublicNode") + " · Deployment · #") +
              calls[0].block_number
            : "Deployment only"
          : mode === "Candidates"
            ? "Inferred · #" + (s.discovery?.block_number ?? "—")
            : "Sampled calls"}</span
      >
    {/if}
    {#if incomplete && !s.live}<span class="warn">Partial</span>{/if}
    <button
      class="textAction detail"
      onclick={() => {
        large = false;
        more();
      }}>Details <Icon name="arrow" size={13} /></button
    >
  </div>
</section>

<style>
  .rmap {
    display: flex;
    flex-direction: column;
    position: relative;
    min-width: 0;
    min-height: 0;
    container: graph/inline-size;
    background: var(--studio-flow-bg);
    isolation: isolate;
  }
  .rmap.large {
    position: fixed;
    inset: 0;
    z-index: 90;
  }
  .rhead,
  .strip,
  .maptools {
    display: flex;
    align-items: center;
  }
  .rhead {
    padding: 7px 12px;
    gap: 8px;
    flex-shrink: 0;
    flex-wrap: wrap;
    border-bottom: 1px solid var(--rule);
    background: var(--panel);
  }
  .maptools {
    margin-left: auto;
    gap: 2px;
    color: var(--muted);
  }
  .maptools button:last-child {
    margin-left: 5px;
    border-left: 1px solid var(--rule);
    border-radius: 0;
  }
  .maptools .reset {
    font: 11px var(--mono);
    min-width: 44px;
    height: 30px;
  }
  .maptools .reset:hover {
    background: var(--surface-card-hover);
    color: var(--fg);
  }
  .canvas {
    position: relative;
    min-height: 0;
    flex: 1;
    background-color: var(--studio-flow-bg);
    background-image: radial-gradient(
      circle,
      color-mix(in srgb, var(--studio-flow-pattern) 70%, transparent) 0.85px,
      transparent 1px
    );
    background-size: 18px 18px;
    background-position: 50% 50%;
  }
  .viewport {
    position: absolute;
    inset: 0;
    display: grid;
    overflow: auto;
    scrollbar-width: thin;
    cursor: grab;
    user-select: none;
    overscroll-behavior: contain;
  }
  .viewport.drag {
    cursor: grabbing;
  }
  .bounds {
    margin: auto;
    position: relative;
    overflow: clip;
    align-self: center;
    justify-self: safe center;
  }
  .mapinner {
    position: relative;
    transform-origin: top left;
  }
  .mapinner > svg {
    position: absolute;
    inset: 0;
    z-index: 2;
    pointer-events: none;
    overflow: visible;
  }
  .mapinner g {
    color: var(--mint);
    transition: opacity 120ms;
  }
  .mapinner g.incoming {
    color: var(--blue);
  }
  .mapinner g.quiet {
    opacity: 0.3;
  }
  .fuzzy g path:first-child {
    stroke-dasharray: 5 5;
  }
  .unit {
    display: flex;
    flex-direction: column;
    position: absolute;
    align-items: stretch;
    background: color-mix(in srgb, var(--studio-node-bg) 96%, var(--surface-page));
    border: 1px solid var(--studio-node-border-strong);
    border-radius: 7px;
    box-shadow: 0 6px 15px #0001;
    --wire: var(--mint);
  }
  .unit.inbound {
    --wire: var(--blue);
  }
  .unit:hover,
  .unit:focus-within {
    border-color: var(--wire);
  }
  .unit.root {
    border-color: color-mix(in srgb, var(--mint) 76%, transparent);
    background: color-mix(in srgb, var(--surface-page) 94%, var(--mint));
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--mint) 8%, transparent);
  }
  .vertex {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 15px;
    text-align: left;
    border-radius: 6px;
  }
  .vertex:hover,
  .portrow:hover {
    background: var(--studio-node-bg-hover);
  }
  .vertex :global(svg:last-child:not(.stamp)) {
    color: var(--muted);
    margin-left: auto;
    align-self: flex-start;
    margin-top: 12px;
  }
  .nodecopy {
    display: grid;
    min-width: 0;
    gap: 4px;
  }
  .nodecopy strong {
    font: 600 15px/1.2 var(--font-sans);
    letter-spacing: 0.01em;
  }
  .nodecopy strong,
  .sublabel,
  .portrow span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sublabel,
  .portrow {
    font: 11px/1.35 var(--mono);
    color: var(--muted);
  }
  .unit:not(.full):not(.root) .sublabel {
    color: var(--wire);
  }
  .root strong {
    font-size: 17px;
  }
  .full .vertex {
    flex: 0 0 60px;
  }
  .portrow {
    display: flex;
    align-items: center;
    text-align: left;
    padding: 0 13px 0 16px;
    height: 27px;
    border-top: 1px solid var(--rule);
    gap: 4px;
    justify-content: space-between;
    color: var(--wire);
    font-size: 12px;
  }
  .portrow :global(svg) {
    color: var(--muted);
  }
  .compact .vertex {
    padding: 0 9px;
  }
  .compact .nodecopy strong {
    font-size: 13px;
  }
  .compact .sublabel {
    font-size: 10px;
  }
  .nomap {
    margin: 0;
    position: absolute;
    bottom: 10px;
    left: 8px;
    right: 8px;
    text-align: center;
    font-size: 12px;
    color: var(--muted);
    pointer-events: none;
  }
  .strip {
    flex-shrink: 0;
    min-height: 36px;
    border-top: 1px solid var(--rule);
    gap: 12px;
    padding: 3px 14px;
    background: var(--panel);
    color: var(--muted);
    font-size: 11.5px;
  }
  .strip input {
    height: 24px;
    min-width: 0;
    flex: 1;
    accent-color: var(--mint);
    cursor: pointer;
  }
  .strip .detail {
    margin-left: auto;
    white-space: nowrap;
  }
  .strip .number {
    font-size: 11px;
  }
  @container graph (max-width:455px) {
    .rhead {
      padding: 5px 7px;
      gap: 4px;
    }
    .rhead .segments button {
      padding-inline: 7px;
      font-size: 11px;
    }
    .maptools {
      gap: 0;
    }
    .maptools .reset {
      min-width: 36px;
    }
    .maptools .xicon {
      width: 26px;
    }
    .rhead .depth {
      font-size: 11px;
      padding-inline: 5px;
    }
    .strip {
      padding-inline: 8px;
      gap: 7px;
    }
    .strip .number {
      font-size: 10px;
    }
  }
  @container graph (max-width:376px) {
    .maptools .reset {
      display: none;
    }
    .rhead .segments button {
      padding-inline: 6px;
    }
    .rhead .maptools button:last-child {
      margin-left: 1px;
    }
  }
</style>
