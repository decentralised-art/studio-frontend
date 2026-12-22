<script lang="ts">
  import type { DemandEdge } from "decentralised-art/demand";
  import { type Search } from "./demandScope";
  import { type groups, outcome } from "./demand";
  import { short } from "./model";
  import Mark from "./Mark.svelte";
  import Icon from "./Icon.svelte";

  let {
    scope,
    peers,
    active,
    select,
  }: {
    scope: Search;
    peers: ReturnType<typeof groups>;
    active: DemandEdge;
    select: (edge: DemandEdge) => void;
  } = $props();

  const pageSize = 5;
  const incoming = $derived(scope.direction === "in");
  const index = $derived(
    Math.max(
      0,
      peers.findIndex((peer) => peer.rows.some((row) => row.evidence_id === active.evidence_id)),
    ),
  );
  const offset = $derived(Math.floor(index / pageSize) * pageSize);
  const visible = $derived(peers.slice(offset, offset + pageSize));
  const h = $derived(visible.length * 52);
  function path(i: number) {
    const y = i * 52 + 26;
    return incoming
      ? `M0 ${y} C68 ${y} 92 ${h / 2} 155 ${h / 2}`
      : `M0 ${h / 2} C68 ${h / 2} 92 ${y} 155 ${y}`;
  }
</script>

<section class="diagram" aria-label="One-hop graph">
  <div class="xrow legend">
    <span>{incoming ? "From peers" : "From selected address"}</span>
    <Icon name="arrow" size={16} />
    <span>{incoming ? "To selected address" : "To peers"}</span>
  </div>
  <div class="networkMap" class:incoming>
    <div class="node rootNode" title={scope.address}>
      <Mark value={scope.address} focus size={20} />
      <div><code>{short(scope.address)}</code><small>Selected</small></div>
    </div>
    <svg
      viewBox={"0 0 160 " + h}
      preserveAspectRatio="none"
      style:height={h + "px"}
      aria-hidden="true"
    >
      <defs>
        <marker
          id="arrowHead"
          markerWidth="7"
          markerHeight="7"
          refX="5"
          refY="3"
          orient="auto"
          markerUnits="userSpaceOnUse"
        >
          <path d="M0 0L6 3L0 6Z" fill="var(--mint)"></path>
        </marker>
      </defs>
      {#each visible as peer, i (peer.address)}
        {#if offset + i !== index}
          <path
            d={path(i)}
            fill="none"
            stroke="var(--muted)"
            stroke-opacity=".55"
            stroke-dasharray={peer.rows.some((row) => row.success && row.reverted === false)
              ? undefined
              : "4 4"}
            vector-effect="non-scaling-stroke"
          ></path>
        {/if}
      {/each}
      <path
        d={path(index - offset)}
        fill="none"
        stroke="var(--mint)"
        vector-effect="non-scaling-stroke"
        stroke-width="1.7"
        marker-end="url(#arrowHead)"
        stroke-dasharray={outcome(active) === "Succeeded" ? undefined : "5 4"}
      ></path>
    </svg>
    <div class="peerNodes">
      {#each visible as peer, i (peer.address)}
        <button
          class="node"
          aria-pressed={index === offset + i}
          title={peer.address ?? "Failed creation"}
          onclick={() => select(peer.rows[0])}
        >
          {#if peer.address}<Mark value={peer.address} size={19} />{:else}<Icon name="close" />{/if}
          <div>
            <code>{peer.address ? short(peer.address) : "No recipient"}</code>
            <small>{peer.rows.length === 1 ? peer.rows[0].op : peer.rows.length + " frames"}</small>
          </div>
        </button>
      {/each}
    </div>
  </div>
  <div class="xrow caption wrap">
    <small>1 hop · Dashed lines include failed, reverted or uncertain outcomes.</small>
    {#if peers.length > pageSize}
      <div class="buttons">
        <button
          class="xicon"
          aria-label="Previous peers"
          disabled={!offset}
          onclick={() => select(peers[offset - pageSize].rows[0])}><Icon name="left" /></button
        >
        <small>{offset + 1}–{offset + visible.length} of {peers.length}</small>
        <button
          class="xicon"
          aria-label="Next peers"
          disabled={offset + pageSize >= peers.length}
          onclick={() => select(peers[offset + pageSize].rows[0])}><Icon name="arrow" /></button
        >
      </div>
    {/if}
  </div>
</section>

<style>
  .diagram {
    background-image: radial-gradient(var(--rule) 0.8px, transparent 0.9px);
    background-size: 16px 16px;
    padding: 16px 20px 10px;
  }
  .legend {
    color: var(--muted);
    font-size: 11px;
    margin-bottom: 15px;
  }
  .networkMap {
    display: grid;
    align-items: center;
    grid-template-columns: min(36%, 178px) 1fr min(36%, 178px);
    margin-block: 10px;
    min-height: 114px;
  }
  .networkMap > svg {
    grid-column: 2;
    grid-row: 1;
    width: 100%;
    overflow: visible;
  }
  .rootNode {
    grid-column: 1;
    grid-row: 1;
  }
  .peerNodes {
    grid-column: 3;
    grid-row: 1;
    display: grid;
    gap: 6px;
    padding-block: 3px;
  }
  .incoming .rootNode {
    grid-column: 3;
  }
  .incoming .peerNodes {
    grid-column: 1;
  }
  .node {
    background: var(--panel);
    border: 1px solid var(--rule);
    border-radius: 6px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding-inline: 12px;
    height: 46px;
    text-align: left;
  }
  .node code {
    font-size: 12px;
  }
  .node small {
    font-size: 10px;
  }
  .node[aria-pressed="true"],
  .rootNode {
    border-color: color-mix(in srgb, var(--mint) 65%, var(--rule));
  }
  .node[aria-pressed="true"] {
    background: color-mix(in srgb, var(--mint) 7%, var(--panel));
  }
  .node:hover {
    background-color: var(--surface-card-hover);
  }
  .caption {
    margin-top: 13px;
  }
  @media (max-width: 550px) {
    .diagram {
      padding-inline: 10px;
    }
    .networkMap {
      grid-template-columns: 39% 1fr 39%;
    }
    .node {
      padding-inline: 6px;
      gap: 4px;
    }
    .node code {
      font-size: 11px;
    }
    .legend {
      font-size: 10px;
    }
  }
</style>
