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
  }: {
    s: Snapshot;
    chain: number;
    index: IndexState | null;
    label: (a: string) => string;
    open: (a: string) => void;
    more: () => void;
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
  type Point = { a: string; x: number; y: number; side: number };
  const layout = $derived.by(() => {
    const cols = [[] as string[], [] as string[], [root], [] as string[], [] as string[]];
    const seen = new SvelteSet([root]);
    function add(a: string, n: number) {
      a = a.toLowerCase();
      if (valid(a) && !seen.has(a)) {
        cols[n].push(a);
        seen.add(a);
      }
    }
    for (const l of links) {
      if (same(l.from, root)) add(l.to, 3);
      else if (same(l.to, root)) add(l.from, 1);
    }
    if (depth === 2)
      for (const l of links) {
        if (cols[3].includes(l.from.toLowerCase())) add(l.to, 4);
        if (cols[1].includes(l.to.toLowerCase())) add(l.from, 0);
      }
    const extended = cols[0].length + cols[4].length > 0;
    const count = Math.max(...cols.map((c) => c.length));
    const portrait = width > 0 && width < 660;
    const first = cols[0].length ? 0 : s.live && !cols[1].length && cols[3].length ? 2 : 1,
      last = cols[4].length ? 4 : s.live && !cols[3].length && cols[1].length ? 2 : 3;
    const step = extended ? 254 : 307;
    const w = portrait ? Math.max(368, count * 118 + 14) : (last - first) * step + 252;
    const h = portrait ? (last - first) * 119 + 83 : Math.max(284, count * 87 + 20);
    const points: Point[] = [];
    cols.forEach((c, n) =>
      c.forEach((a, i) =>
        points.push({
          a,
          x: portrait ? w / 2 + (i - (c.length - 1) / 2) * 118 : 126 + (n - first) * step,
          y: portrait
            ? 41 + (n - first) * 119
            : h / 2 + (i - (c.length - 1) / 2) * (c.length === 2 ? 130 : 87),
          side: n - 2,
        }),
      ),
    );
    const map = new Map(points.map((p) => [p.a, p]));
    const lines = links.flatMap((l, i) => {
      const a = map.get(l.from.toLowerCase()),
        b = map.get(l.to.toLowerCase());
      if (!a || !b || a === b) return [];
      const dir = (portrait ? b.y < a.y : b.x < a.x) ? -1 : 1;
      const x1 = a.x + dir * (a.side ? 89 : 101),
        x2 = b.x - dir * (b.side ? 89 : 101),
        mid = (x1 + x2) / 2;
      const halfHeight = s.live ? 35 : 28;
      const y1 = a.y + dir * (a.side ? halfHeight : 32),
        y2 = b.y - dir * (b.side ? halfHeight : 32),
        midY = (y1 + y2) / 2;
      return [
        {
          i,
          d: portrait
            ? `M${a.x} ${y1} C${a.x} ${midY} ${b.x} ${midY} ${b.x} ${y2}`
            : `M${x1} ${a.y} C${mid} ${a.y} ${mid} ${b.y} ${x2} ${b.y}`,
          clr: b.side <= 0 && a.side < 0 ? "in" : "out",
        },
      ];
    });
    return { w, h, points, lines, portrait };
  });
  let pane = $state<HTMLDivElement>(),
    width = $state(900);
  const scale = $derived(
    Math.min(1.13, Math.max(layout.portrait ? 0.74 : 0.72, width / layout.w)) * zoom,
  );
  $effect(() => {
    const view = pane,
      size = scale * layout.w,
      center = scale * layout.h;
    if (view) {
      view.scrollLeft = Math.max(0, (size - view.clientWidth) / 2);
      view.scrollTop = Math.max(0, (center - view.clientHeight) / 2);
    }
  });
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") large = false;
  }}
/>
<section class="panel rmap" class:large aria-label="Contract graph">
  <div class="xrow rhead">
    <h2>Connection map</h2>
    <div class="xrow" style="gap:8px;flex-wrap:wrap">
      <div class="segments" aria-label="Evidence">
        {#each modes as m (m)}<button
            aria-pressed={mode === m}
            onclick={() => {
              selection = m;
              depth = 1;
              height = null;
              load();
            }}>{m}</button
          >{/each}
      </div>
      {#if mode === "Roles"}
        <button
          class="tool"
          aria-label="Graph depth"
          title="Toggle graph depth"
          onclick={() => {
            depth = depth === 1 ? 2 : 1;
            load();
          }}>{depth === 1 ? "1 hop" : "2 hops"}</button
        >
      {/if}
      <button
        class="xicon"
        aria-label={large ? "Collapse map" : "Expand map"}
        onclick={() => (large = !large)}><Icon name={large ? "close" : "expand"} /></button
      >
    </div>
  </div>
  <div class="canvas" class:fuzzy={mode === "Candidates"}>
    <div class="mapkey">
      <span class="dot violet"></span>Used by <span class="dot"></span>{mode === "Roles"
        ? "Uses"
        : mode === "Calls"
          ? "Called"
          : "Possible target"}
    </div>
    <div class="maptools">
      <button
        class="xicon"
        aria-label="Zoom out"
        onclick={() => (zoom = Math.max(0.55, zoom - 0.14))}><Icon name="minus" /></button
      >
      <button class="xicon" aria-label="Reset zoom" onclick={() => (zoom = 1)}
        >{Math.round(zoom * 100)}%</button
      >
      <button class="xicon" aria-label="Zoom in" onclick={() => (zoom = Math.min(1.8, zoom + 0.14))}
        ><Icon name="plus" /></button
      >
    </div>
    <div class="viewport" bind:this={pane} bind:clientWidth={width}>
      <div
        style={"width:" +
          Math.ceil(layout.w * scale) +
          "px;height:" +
          Math.ceil(layout.h * scale) +
          "px;margin:auto;overflow:clip"}
      >
        <div
          class="mapinner"
          class:portrait={layout.portrait}
          style={"width:" +
            layout.w +
            "px;height:" +
            layout.h +
            "px;transform:scale(" +
            scale +
            ")"}
        >
          <svg
            width={layout.w}
            height={layout.h}
            viewBox={"0 0 " + layout.w + " " + layout.h}
            aria-hidden="true"
          >
            <defs>
              {#each ["in", "out"] as side (side)}
                <marker
                  id={"arr-" + side}
                  markerUnits="userSpaceOnUse"
                  markerWidth="9"
                  markerHeight="9"
                  refX="8"
                  refY="4.5"
                  orient="auto"
                  ><path d="M0 0 L9 4.5 0 9Z" fill={side === "in" ? "#b6a2ff" : "#69e7bd"}
                  ></path></marker
                >
              {/each}
            </defs>
            {#each layout.lines as line (line.i)}
              <path
                d={line.d}
                stroke={line.clr === "in" ? "#ac99f9" : "#62dcb4"}
                marker-end={"url(#arr-" + line.clr + ")"}
                stroke-opacity=".78"
                stroke-width="1.7"
                fill="none"
                stroke-dasharray={mode === "Candidates" ? "5 5" : undefined}
              ></path>
            {/each}
          </svg>
          {#each layout.points as p (p.a)}
            {@const linksHere = links.filter((l) =>
              p.side > 0 ? same(l.to, p.a) : same(l.from, p.a),
            )}
            {@const subtitle = p.side
              ? [...new Set(linksHere.map((l) => l.label))].join(" · ")
              : short(p.a)}
            <button
              class="vertex"
              class:live={s.live && !!p.side}
              class:root={!p.side}
              class:incoming={p.side < 0}
              style={"left:" + p.x + "px;top:" + p.y + "px"}
              disabled={!p.side}
              title={s.live && p.side ? p.a + "\n" + subtitle : p.a}
              onclick={() => open(p.a)}
            >
              {#if !layout.portrait || !p.side}<Mark
                  value={label(p.a)}
                  size={p.side ? 32 : 35}
                  focus={!p.side}
                />{/if}
              <span><b>{label(p.a)}</b><small>{subtitle}</small></span>
            </button>
          {/each}
        </div>
      </div>
    </div>
    {#if loading || problem || !links.length}
      <div class="nomap">
        {loading
          ? "Reading block…"
          : problem ||
            (incomplete
              ? "Evidence is unavailable or incomplete."
              : mode === "Roles"
                ? "No registered roles here. Check Calls or Candidates."
                : mode === "Calls"
                  ? "No successful internal calls in this sample."
                  : "No candidates found. Dynamic targets can remain unresolved.")}
      </div>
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
    {:else if s.live}
      <small>
        {#if mode === "Calls"}
          Deployment transaction only{#if calls.length}
            · Block #{calls[0].block_number}{/if}
        {:else if s.discovery}
          Candidates at block #{s.discovery.block_number} · Inferred from bytecode and reads
        {:else}
          No discovery snapshot available
        {/if}
      </small>
    {:else}
      <small
        >{mode === "Calls"
          ? "Successful internal calls in the loaded activity."
          : "Inferred from bytecode and reads. Usage is unconfirmed."}</small
      >
    {/if}
    {#if incomplete}<span class="warn">Partial</span>{/if}
    <button
      class="textAction"
      onclick={() => {
        large = false;
        more();
      }}>Details <Icon name="arrow" size={14} /></button
    >
  </div>
</section>

<style>
  .rmap {
    position: relative;
    overflow: hidden;
  }
  .large {
    position: fixed;
    inset: 12px;
    z-index: 10;
    box-shadow: 0 0 0 30px #080a0f;
    display: flex;
    flex-direction: column;
  }
  .large .canvas {
    flex: 1;
    display: grid;
    align-content: center;
  }
  .large .viewport {
    max-height: calc(100dvh - 245px);
  }
  .rhead {
    padding: 14px 19px;
    flex-wrap: wrap;
    gap: 12px;
  }
  .canvas {
    position: relative;
    min-width: 0;
    background-color: #0f141b;
    background-image:
      radial-gradient(#bbc8e71c 1px, transparent 1px),
      radial-gradient(ellipse at center, #1d534035, transparent 57%);
    background-size:
      16px 16px,
      100% 100%;
    border-block: 1px solid var(--rule);
    padding: 36px 0 34px;
  }
  .mapkey,
  .maptools {
    position: absolute;
    display: flex;
    align-items: center;
    font-size: 12px;
    color: #b1bbca;
    z-index: 1;
  }
  .mapkey {
    top: 14px;
    left: 19px;
    gap: 7px;
  }
  .mapkey span:nth-child(2) {
    margin-left: 10px;
  }
  .maptools {
    right: 12px;
    bottom: 8px;
    gap: 0;
    border-radius: 7px;
    border: 1px solid var(--rule);
    background: #141a22;
  }
  .maptools button {
    font: 11px var(--mono);
    padding: 5px 7px;
    height: 27px;
  }
  .viewport {
    max-height: 440px;
    overflow: auto;
    scrollbar-width: thin;
    scrollbar-color: #38485b transparent;
    overscroll-behavior: contain;
  }
  .mapinner {
    position: relative;
    transform-origin: top left;
  }
  .vertex {
    display: flex;
    gap: 11px;
    align-items: center;
    text-align: left;
    position: absolute;
    transform: translate(-50%, -50%);
    width: 178px;
    height: 62px;
    padding: 12px;
    background: linear-gradient(125deg, #1f2c30, #171e27);
    border-radius: 11px;
    border: 1px solid #37504f;
    box-shadow: 0 4px 14px #0004;
  }
  .incoming {
    border-color: #493f6d;
    background: linear-gradient(120deg, #29253e, #191e29);
  }
  .vertex span,
  .vertex b,
  .vertex small {
    display: block;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .vertex b {
    font-size: 15px;
    letter-spacing: -0.3px;
  }
  .vertex small {
    font: 12px var(--mono);
    color: var(--mint);
    margin-top: 5px;
  }
  .vertex.incoming small {
    color: #baaafd;
  }
  .vertex.root {
    width: 202px;
    height: 78px;
    background: linear-gradient(110deg, #163d34, #16312d);
    border-color: #70ddb6;
    box-shadow:
      0 0 0 5px #5effb90c,
      0 0 32px #34ffac12;
    cursor: default;
  }
  .root b {
    font-size: 18px;
  }
  .root small {
    color: #b0dbca;
  }
  .vertex:enabled:hover {
    border-color: #f6faf8;
    box-shadow: 0 0 0 3px #ffffff16;
  }
  .strip {
    display: flex;
    align-items: center;
    gap: 15px;
    font-size: 13px;
    flex-wrap: wrap;
    padding: 13px 19px;
  }
  .strip input {
    min-width: 65px;
    flex: 1;
    accent-color: var(--mint);
    cursor: pointer;
    height: 5px;
    padding: 0;
    border: 0;
  }
  .strip small {
    flex: 1;
    color: #bac4ce;
    font-size: 13px;
  }
  .nomap {
    position: absolute;
    max-width: 90%;
    font-size: 13px;
    top: 66%;
    left: 50%;
    transform: translateX(-50%);
    text-align: center;
    color: #c3ccd2;
  }
  .rhead h2 {
    margin-right: auto;
  }
  .number {
    font-size: 12px;
    color: #c6d3db;
  }
  .fuzzy .mapkey {
    opacity: 0.9;
  }
  @media (max-width: 600px) {
    .rhead,
    .strip {
      padding: 12px;
    }
    .strip {
      gap: 9px;
    }
    .mapkey {
      left: 12px;
    }
    .strip button {
      font-size: 12px;
    }
    .large {
      inset: 5px;
    }
    .maptools {
      right: 6px;
    }
    .canvas {
      padding-top: 31px;
    }
  }
  .portrait .vertex {
    width: 110px;
    height: 56px;
    justify-content: center;
    text-align: center;
    padding: 6px;
  }
  .portrait .vertex b {
    font-size: 14px;
  }
  .portrait .vertex small {
    font-size: 11px;
  }
  .portrait .vertex.root {
    width: 184px;
    height: 64px;
    text-align: left;
  }
  .portrait .vertex.root b {
    font-size: 17px;
  }
  .vertex.live {
    height: 70px;
  }
  .vertex.live small {
    white-space: pre;
    font: 11px/14px var(--mono);
    max-height: 28px;
  }
</style>
