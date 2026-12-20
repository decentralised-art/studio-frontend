<script lang="ts">
  import { pretty, short, type Trace, valid } from "./model";
  let {
    data,
    label,
    open,
  }: { data: Trace; label: (a: string) => string; open: (a: string) => void } = $props();
  let maxFrames = $state(80),
    maxSlots = $state(80);
</script>

<div class="trace">
  <div class="xrow wrap">
    <span class="pill" class:warn={data.success === false}
      >{data.success === false ? "Reverted" : data.success ? "Succeeded" : "Read result"}</span
    ><span>Block #{data.block_number}</span>{#if data.gas_used}<span class="number"
        >{data.gas_used} gas</span
      >{/if}
    {#if data.stale}<span class="warn">Stale evidence</span>{/if}
  </div>
  {#if data.tx_hash}<p class="number">{data.tx_hash}</p>{/if}
  {#if data.result !== undefined}
    <h3>Return value</h3>
    <pre>{data.result.length ? pretty(data.result) : data.return_data || "No return value"}</pre>
  {/if}
  {#if data.frames?.length}
    <h3>Call tree · {data.frames.length}</h3>
    {#each data.frames.slice(0, maxFrames) as f, rowIndex (rowIndex)}
      <div class="frame" style={"padding-left:" + Math.min(5, f.path.length) * 15 + "px"}>
        <span class="number">{f.path.length ? "↳ " : ""}{f.op}</span>
        <span title={f.from}>{label(f.from)}</span><span class="muted">→</span>
        {#if f.to && valid(f.to)}<button class="textAction" title={f.to} onclick={() => open(f.to!)}
            >{label(f.to)}</button
          >{:else}creation{/if}
        {#if f.method || f.selector}
          <span class="number" title={f.selector ?? undefined}>{f.method || f.selector}</span>
        {/if}
        {#if f.reverted || !f.success}<span class="warn"
            >{f.reverted ? "rolled back" : "failed"}</span
          >{/if}
        {#if f.entered === false}<span class="sub">not entered</span>{/if}
      </div>
    {/each}
    {#if data.frames.length > maxFrames}<button class="tool" onclick={() => (maxFrames += 80)}
        >More frames</button
      >{/if}
  {/if}
  {#if data.accesses?.length}
    <details>
      <summary>Storage accesses · {data.accesses.length}</summary>
      {#each data.accesses.slice(0, maxSlots) as item, rowIndex (rowIndex)}
        <div class="frame">
          <span class="number">{item.op}</span><span>{label(item.to)}</span><span
            class="number"
            title={item.slot}>slot {short(item.slot)}</span
          >
          {#if item.value}<span class="number" title={item.value}>{short(item.value)}</span
            >{/if}{#if item.reverted}<span class="warn">rolled back</span>{/if}
        </div>
      {/each}
      {#if data.accesses.length > maxSlots}<button class="tool" onclick={() => (maxSlots += 80)}
          >More slots</button
        >{/if}
    </details>
  {/if}
  <details>
    <summary>Response JSON</summary>
    <pre>{pretty(data)}</pre>
  </details>
</div>

<style>
  .trace {
    font-size: 14px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .trace .xrow {
    justify-content: flex-start;
    gap: 15px;
  }
  .trace p {
    font-size: 12px;
    margin: 12px 0;
  }
  .frame {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    border-top: 1px solid var(--rule);
    padding: 9px 0;
    font-size: 13px;
  }
  .frame .number {
    font-size: 11px;
    color: #c2b9f4;
  }
  .frame button {
    font-size: 13px;
  }
</style>
