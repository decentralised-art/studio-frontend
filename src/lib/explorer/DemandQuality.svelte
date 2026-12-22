<script lang="ts">
  import type { DemandQuality } from "decentralised-art/demand";
  import { timestamp } from "./demand";
  import { short } from "./model";

  let {
    quality,
    openPeer,
  }: {
    quality: DemandQuality;
    openPeer: (address: string) => void;
  } = $props();

  const count = $derived(quality.to_block - quality.from_block + 1);
  const known = $derived(quality.sources.filter((row) => row.source_hash !== null).length);
  const changes = $derived(quality.proxy_history.filter((row) => row.changed).length);
  const kinds = {
    eip1967: "EIP-1967",
    eip1167: "EIP-1167",
    beacon: "Beacon",
    none: "No recognized proxy",
    unresolved: "Unresolved",
  };
</script>

<section class="quality" aria-label="Data quality">
  <div class="xrow wrap">
    <strong
      >{quality.covered_blocks}/{count} blocks cached · {quality.dual_blocks} checked by two sources</strong
    >
    <small>
      {#if quality.first_checked_at && quality.first_checked_at !== quality.last_checked_at}
        Oldest report · {timestamp(quality.first_checked_at)} ·
      {/if}
      Last trace report · {timestamp(quality.last_checked_at)}
    </small>
  </div>
  {#if quality.missing_ranges.length}
    <small class="warn"
      >Missing blocks · {quality.missing_ranges
        .map((gap) =>
          gap.from_block === gap.to_block
            ? "#" + gap.from_block
            : "#" + gap.from_block + "–" + gap.to_block,
        )
        .join(", ")}</small
    >
  {/if}
  {#if quality.truncated}
    <small class="warn">Some details were omitted. Narrow the block range.</small>
  {/if}
  <details>
    <summary
      >Proxy history · {quality.proxy_history.length}
      {quality.proxy_history.length === 1 ? "sample" : "samples"}
      {#if changes}<span> · {changes} {changes === 1 ? "change" : "changes"}</span>{/if}
    </summary>
    {#if quality.proxy_history.length}
      <small
        >Samples show the implementation at each block end. Changes between samples can be missed.</small
      >
      <ol>
        {#each quality.proxy_history as point (point.block_number)}
          <li class:changed={point.changed === true}>
            <div class="xrow wrap">
              <strong>#{point.block_number} · {kinds[point.kind]}</strong>
              {#if point.changed}<span>Changed since prior sample</span>{/if}
            </div>
            {#if point.implementation}
              Implementation
              <button
                class="textAction"
                title={point.implementation}
                onclick={() => openPeer(point.implementation!)}
                >{short(point.implementation)}</button
              >
            {/if}
            {#if point.beacon}
              Beacon
              <button
                class="textAction"
                title={point.beacon}
                onclick={() => openPeer(point.beacon!)}>{short(point.beacon)}</button
              >
            {/if}
            <small>Recorded {timestamp(point.recorded_at)} · Block hash</small>
            <code>{point.block_hash}</code>
            {#if point.implementation_code_hash}
              <small>Implementation code hash</small><code>{point.implementation_code_hash}</code>
            {/if}
          </li>
        {/each}
      </ol>
    {:else}
      <small>No sample for this range. Choose “Sample proxy” to inspect the last block.</small>
    {/if}
  </details>
  <details>
    <summary>Sources and licenses · {known} with source hashes</summary>
    {#each quality.sources as source (source)}
      <div class="origin">
        <div class="xrow wrap">
          <strong>{source.origin === "unknown" ? "No recorded source" : source.origin}</strong>
          <span>{source.license ? "Declared license · " + source.license : "License unknown"}</span>
        </div>
        <code>{source.address}</code>
        {#if source.source_hash}<small>Source hash</small><code>{source.source_hash}</code>{/if}
        {#if source.artifact_hash}<small>Artifact hash</small><code>{source.artifact_hash}</code
          >{/if}
      </div>
    {:else}
      <small>No source or license recorded for this address.</small>
    {/each}
  </details>
</section>

<style>
  .quality {
    padding: 10px 20px;
    font-size: 12px;
    border-bottom: 1px solid var(--rule);
    background: var(--panel);
  }
  .quality details {
    margin: 0;
    padding-top: 6px;
    max-height: 23rem;
    overflow: auto;
  }
  .quality summary {
    min-height: 18px;
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--panel);
  }
  summary span,
  .changed span {
    color: var(--orchid);
  }
  ol {
    margin: 8px 0 0 4px;
    padding: 0;
  }
  li {
    border-left: 1px solid var(--rule);
    padding: 0 0 9px 14px;
    position: relative;
  }
  li::before {
    content: "";
    position: absolute;
    left: -4px;
    top: 5px;
    height: 7px;
    width: 7px;
    background: var(--muted);
    border-radius: 50%;
  }
  .changed::before {
    background: var(--orchid);
  }
  .origin {
    padding: 6px 0;
  }
  code {
    font-size: 11px;
    user-select: all;
    word-break: break-all;
  }
</style>
