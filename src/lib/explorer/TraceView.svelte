<script lang="ts">
  import { onDestroy } from "svelte";
  import { copyText, pretty, short, type Trace, type Param, typeOf, valid } from "./model";
  import Icon from "./Icon.svelte";

  let {
    data,
    label,
    open,
    outputs = [],
  }: {
    data: Trace;
    label: (a: string) => string;
    open: (a: string) => void;
    outputs?: Param[];
  } = $props();
  let maxFrames = $state(80),
    maxSlots = $state(80),
    showJSON = $state(false),
    decimal = $state(false),
    copied = $state(""),
    error = $state(false);
  let timer: ReturnType<typeof setTimeout>;
  onDestroy(() => clearTimeout(timer));

  const raw = $derived(
    data.result?.length ? pretty(data.result) : data.return_data || "No return value",
  );
  const values = $derived(
    (data.result || []).map((value, index) => {
      const param = outputs[index];
      const type = param ? typeOf(param) : "";
      const text = typeof value === "string" ? value : pretty(value);
      const isBytes = /^bytes\d*$/.test(type) && /^0x(?:[a-fA-F0-9]{2})+$/.test(text);
      return {
        name: param?.name || "Output " + (index + 1),
        type,
        text,
        byteCount: isBytes ? (text.length - 2) / 2 : 0,
      };
    }),
  );
  const byteView = $derived(values.some((v) => v.byteCount > 0 && v.byteCount <= 2048));
  function bytes(hex: string) {
    return (hex.slice(2).match(/../g) || []).map((v) => parseInt(v, 16)).join(" ");
  }
  async function copy(value: string, key: string) {
    clearTimeout(timer);
    try {
      await copyText(value);
      error = false;
      copied = key;
    } catch {
      error = true;
      copied = "";
    }
    timer = setTimeout(() => {
      copied = "";
      error = false;
    }, 2300);
  }
</script>

{#snippet copyButton(text: string, key: string)}
  <button
    type="button"
    class="clip"
    title={copied === key ? "Copied" : "Copy " + key}
    aria-label={"Copy " + key}
    onclick={() => copy(text, key)}
  >
    <Icon name={copied === key ? "check" : "copy"} size={14} />
  </button>
{/snippet}

<div class="trace">
  <div class="meta">
    <strong class:fail={data.success === false}
      >{data.success === false ? "Reverted" : data.success ? "Succeeded" : "Read result"}</strong
    >
    <span>Block #{data.block_number}</span>
    {#if data.gas_used}<span>{data.gas_used} gas</span>{/if}
    {#if data.stale}<span class="fail">Stale evidence</span>{/if}
  </div>
  {#if data.tx_hash}
    <div class="hash">
      <code>{data.tx_hash}</code>{@render copyButton(data.tx_hash, "transaction hash")}
    </div>
  {/if}
  <span role="status" class:sr-only={!error} class:fail={error}>
    {error ? "Select the text to copy it manually." : copied ? "Copied " + copied : ""}
  </span>

  {#if data.result !== undefined}
    <div class="heading">
      <h3>Return value</h3>
      <div class="tools">
        {#if byteView}
          <button
            type="button"
            aria-pressed={decimal && !showJSON}
            onclick={() => {
              decimal = !decimal || showJSON;
              showJSON = false;
            }}
            title="View each byte in decimal">Decimal bytes</button
          >
        {/if}
        {#if values.length}
          <button type="button" aria-pressed={showJSON} onclick={() => (showJSON = !showJSON)}
            >JSON</button
          >
        {/if}
        {@render copyButton(raw, "return value")}
      </div>
    </div>
    <pre hidden={!showJSON && values.length > 0}>{raw}</pre>
    {#if !showJSON}
      {#each values as value, i (i)}
        {@const asBytes = decimal && value.byteCount > 0 && value.byteCount <= 2048}
        {@const text = asBytes ? bytes(value.text) : value.text}
        <div class="output">
          <div class="field">
            <strong>{value.name}</strong>
            <span>{value.type}{value.byteCount ? " · " + value.byteCount + " B" : ""}</span>
          </div>
          <code class:decimal={asBytes}>{text}</code>
          {@render copyButton(text, "output " + (i + 1))}
        </div>
      {/each}
    {/if}
  {/if}

  {#if data.frames?.length}
    <div class="heading">
      <h3>Call tree</h3>
      <span>{data.frames.length}</span>
    </div>
    <ol class="tree">
      {#each data.frames.slice(0, maxFrames) as f, i (i)}
        <li class="line" class:fail={f.reverted || !f.success}>
          <div class="opcode" style={"--depth:" + Math.min(4, f.path.length)}>
            {#if f.path.length}<span aria-hidden="true">↳</span>{/if}
            <code>{f.op}</code>
          </div>
          <div class="path">
            <span title={f.from}>{label(f.from)}</span>
            <Icon name="arrow" size={13} />
            {#if f.to && valid(f.to)}
              <button type="button" title={f.to} onclick={() => open(f.to!)}>{label(f.to)}</button>
            {:else}<span>creation</span>{/if}
          </div>
          {#if f.method || f.selector}
            <code class="signature" title={f.selector ?? undefined}>{f.method || f.selector}</code>
          {/if}
          {#if f.reverted || !f.success || f.entered === false}
            <span class="flag"
              >{f.reverted ? "Rolled back" : !f.success ? "Failed" : "Not entered"}</span
            >
          {/if}
        </li>
      {/each}
    </ol>
    {#if data.frames.length > maxFrames}
      <button class="more" type="button" onclick={() => (maxFrames += 80)}>More frames</button>
    {/if}
  {/if}

  {#if data.accesses?.length}
    <details>
      <summary>Storage accesses · {data.accesses.length}</summary>
      {#each data.accesses.slice(0, maxSlots) as item, i (i)}
        <div class="access" class:fail={item.reverted}>
          <code>{item.op}</code><span>{label(item.to)}</span>
          <code title={item.slot}>slot {short(item.slot)}</code>
          {#if item.value}<code title={item.value}>{short(item.value)}</code>{/if}
          {#if item.reverted}<span>Rolled back</span>{/if}
        </div>
      {/each}
      {#if data.accesses.length > maxSlots}
        <button class="more" type="button" onclick={() => (maxSlots += 80)}>More slots</button>
      {/if}
    </details>
  {/if}
  <details>
    <summary>Response JSON</summary>
    <div class="responseCopy">
      <button type="button" onclick={() => copy(pretty(data), "response JSON")}
        ><Icon name="copy" size={14} />Copy JSON</button
      >
    </div>
    <pre>{pretty(data)}</pre>
  </details>
</div>

<style>
  .trace {
    font-size: 13px;
    min-width: 0;
    overflow-wrap: anywhere;
    container-type: inline-size;
    color: var(--fg);
  }
  .trace .meta,
  .hash,
  .heading,
  .tools,
  .path,
  .responseCopy,
  .access,
  .opcode {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .meta,
  .heading,
  .tools,
  .path,
  .access {
    flex-wrap: wrap;
  }
  .trace code,
  .trace pre,
  .trace .meta span {
    font: 12px/1.65 var(--mono);
  }
  .trace .meta {
    font-size: 12px;
    gap: 4px 14px;
    color: var(--muted);
  }
  .meta strong,
  .trace button[aria-pressed="true"] {
    color: var(--mint);
  }
  .trace .fail {
    color: color-mix(in srgb, #f46650 50%, var(--fg));
  }
  .trace .hash {
    justify-content: space-between;
    padding: 6px 0;
    color: var(--muted);
  }
  .hash code {
    user-select: all;
  }
  .trace .heading {
    min-height: 40px;
    margin-top: 12px;
    color: var(--muted);
    font-size: 12px;
    border-bottom: 1px solid var(--rule);
    padding-block: 5px;
  }
  .trace h3 {
    margin: 0;
    font: 600 13px/1.45 var(--font-sans);
    color: var(--fg);
  }
  .trace .tools {
    margin-left: auto;
    gap: 4px;
  }
  .trace button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 30px;
    max-width: 100%;
    padding: 3px 7px;
    font: 500 12px/1.4 var(--font-sans);
    border-radius: 3px;
  }
  .trace button[aria-pressed="true"],
  .trace button:hover {
    background: var(--surface-card-hover);
    color: var(--fg);
  }
  .trace button[aria-pressed="true"] {
    color: var(--mint);
    box-shadow: inset 0 -2px var(--mint);
  }
  .trace .clip {
    width: 30px;
    flex: none;
    color: var(--muted);
  }
  .trace pre {
    color: var(--fg);
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
    background: var(--surface-code);
    border: 0;
    border-radius: 0;
    max-height: 400px;
    overflow: auto;
    padding: 12px;
  }
  .trace pre[hidden] {
    display: none;
  }
  .trace .output {
    display: grid;
    grid-template-columns: minmax(100px, 24%) minmax(0, 1fr) 30px;
    gap: 12px;
    padding: 12px 0;
    align-items: start;
    border-bottom: 1px solid var(--rule);
  }
  .trace .output code {
    padding-top: 2px;
    max-height: 260px;
    overflow: auto;
    white-space: pre-wrap;
    font-size: 13px;
    user-select: text;
  }
  .output code.decimal {
    word-spacing: 0.22em;
    color: var(--mint);
  }
  .output .field span {
    display: block;
    font: 12px/1.6 var(--mono);
    color: var(--muted);
  }
  .trace .tree {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .trace .line {
    display: grid;
    grid-template-columns: minmax(112px, 23%) minmax(110px, 1fr) minmax(90px, 31%);
    align-items: center;
    gap: 3px 8px;
    border-bottom: 1px solid var(--rule);
    padding: 5px 0;
    min-height: 39px;
  }
  .line .opcode {
    padding-left: calc(6px * var(--depth));
    gap: 4px;
    color: color-mix(in srgb, var(--fg) 70%, var(--muted));
  }
  .line .path {
    color: var(--muted);
    gap: 4px;
    font-size: 12px;
  }
  .line .path button,
  .trace .more,
  .trace .responseCopy button {
    color: var(--mint);
    overflow-wrap: anywhere;
  }
  .line .path button {
    padding-inline: 3px;
  }
  .line .signature {
    color: var(--fg);
  }
  .line .flag {
    grid-column: 2/-1;
    font-size: 12px;
  }
  .trace details {
    border-bottom: 1px solid var(--rule);
    margin: 0;
  }
  .trace summary {
    cursor: pointer;
    padding-block: 12px;
    font-size: 12px;
    font-weight: 550;
  }
  .trace .access {
    padding-block: 8px;
    border-top: 1px solid var(--rule);
    color: var(--muted);
  }
  .trace .responseCopy {
    justify-content: flex-end;
    padding-bottom: 6px;
  }
  @container (max-width:480px) {
    .trace .line {
      grid-template-columns: minmax(90px, 30%) minmax(0, 1fr);
    }
    .line .signature {
      grid-column: 2;
    }
    .trace .output {
      grid-template-columns: minmax(0, 1fr) 30px;
      gap: 6px;
    }
    .output .clip {
      grid-row: 1;
      grid-column: 2;
    }
    .output code {
      grid-column: 1/-1;
    }
    .output .field {
      display: flex;
      align-items: baseline;
      gap: 8px;
      flex-wrap: wrap;
    }
  }
  @container (max-width: 290px) {
    .trace .line {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 10px;
    }
    .line .path {
      width: 100%;
    }
  }
</style>
