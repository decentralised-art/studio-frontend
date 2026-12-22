<script lang="ts">
  import { untrack, onDestroy } from "svelte";
  import { client } from "./client";
  import {
    type Member,
    type Trace,
    typeOf,
    methods,
    signature,
    parameter,
    valid,
    errorText,
  } from "./model";
  import TraceView from "./TraceView.svelte";
  import Icon from "./Icon.svelte";
  let {
    chain,
    address,
    abi,
    initial,
    onMethod,
    demo,
    live = false,
    label,
    open,
  }: {
    chain: number;
    address: string;
    abi: Member[];
    initial: string;
    onMethod: (method: string) => void;
    demo: boolean;
    live?: boolean;
    label: (a: string) => string;
    open: (a: string) => void;
  } = $props();
  const list = $derived(methods(abi));
  let method = $state(
    untrack(
      () =>
        initial ||
        signature(
          (live && list.find((f) => signature(f) === "score(uint8)")) ||
            list.find((f) => f.name === "preview") ||
            list[0] || { type: "raw" },
        ),
    ),
  );
  $effect(() => {
    onMethod(method);
  });
  const selected = $derived(list.find((f) => signature(f) === method));
  let args = $state<string[]>([]),
    sender = $state(""),
    value = $state("0"),
    block = $state(""),
    data = $state("0x");
  const returns = $derived((selected?.outputs ?? []).map(typeOf).join(", "));
  const optionsLabel = $derived(
    [
      sender ? "Custom sender" : "",
      value && value !== "0" ? value + " wei" : "",
      block ? "Block #" + block : "Latest block",
    ]
      .filter(Boolean)
      .join(" · "),
  );
  let result = $state<Trace>(),
    busy = $state(false),
    problem = $state(""),
    operation = $state(""),
    ctrl: AbortController;
  function reset() {
    args =
      selected?.inputs?.map((p) => {
        if (live && method === "score(uint8)") return "62";
        return demo && p.type === "uint256" ? "2" : "";
      }) || [];
    clear();
  }
  function clear() {
    ctrl?.abort();
    busy = false;
    result = undefined;
    problem = "";
  }
  untrack(reset);
  onDestroy(() => ctrl?.abort());
  async function run(kind: "call" | "simulate") {
    clear();
    busy = true;
    ctrl = new AbortController();
    operation = kind;
    const job = ctrl;
    try {
      if (sender && !valid(sender)) throw Error("Enter a valid sender address.");
      if (!/^\d+$/.test(value)) throw Error("Value must be a non-negative integer in wei.");
      if (block && (!/^\d+$/.test(block) || !Number.isSafeInteger(Number(block))))
        throw Error("Use a block number or leave the field blank.");
      if (!selected && !/^0x([0-9a-f]{2})*$/i.test(data))
        throw Error("Provide even-length hexadecimal data starting with 0x.");
      const typed = selected
        ? { abi, method, args: (selected.inputs || []).map((p, i) => parameter(p, args[i] ?? "")) }
        : { data };
      const r = await client(chain, job.signal).post<Trace>(kind, {
        to: address,
        ...typed,
        ...(sender ? { from: sender } : {}),
        value,
        block: block ? Number(block) : "latest",
      });
      if (!job.signal.aborted) result = r;
    } catch (e) {
      if (!job.signal.aborted) problem = errorText(e);
    } finally {
      if (!job.signal.aborted) busy = false;
    }
  }
</script>

<div class="request">
  <form
    onsubmit={(e) => {
      e.preventDefault();
      run(live ? "call" : "simulate");
    }}
    oninput={clear}
  >
    <div class="field">
      <label for="dcn-function">Function</label>
      <div>
        <select
          id="dcn-function"
          value={method}
          onchange={(e) => {
            method = e.currentTarget.value;
            reset();
          }}
        >
          {#each list as f, rowIndex (rowIndex)}
            <option value={signature(f)}>{signature(f)}</option>
          {/each}
          <option value="raw()">Raw calldata</option>
        </select>
        {#if selected}
          <div class="prototype">
            {selected.stateMutability || "function"}
            <span>→</span>
            {returns || "no return values"}
          </div>
        {/if}
      </div>
    </div>

    {#if selected}
      {#each selected.inputs || [] as p, i (i)}
        <div class="field">
          <label for={"dcn-arg-" + i}
            >{p.name || "Argument " + (i + 1)}
            <span>{typeOf(p)}</span>
          </label>
          <input
            id={"dcn-arg-" + i}
            bind:value={args[i]}
            inputmode={/^uint\d*$/.test(p.type) ? "numeric" : undefined}
            autocomplete="off"
            spellcheck="false"
            placeholder={p.type.startsWith("tuple") || p.type.includes("[")
              ? "JSON · quote large integers"
              : p.type === "bool"
                ? "true or false"
                : p.type}
          />
        </div>
      {/each}
    {:else}
      <div class="field">
        <label for="dcn-hex">Hex data</label>
        <input id="dcn-hex" bind:value={data} spellcheck="false" autocomplete="off" />
      </div>
    {/if}

    <details class="parameters">
      <summary>Call options <span>{optionsLabel}</span></summary>
      <div class="field">
        <label for="dcn-sender">Sender <span>optional</span></label>
        <input
          id="dcn-sender"
          placeholder="0x…"
          bind:value={sender}
          spellcheck="false"
          autocomplete="off"
        />
      </div>
      <div class="field">
        <label for="dcn-amount">Value <span>wei</span></label>
        <input id="dcn-amount" bind:value inputmode="numeric" />
      </div>
      <div class="field">
        <label for="dcn-height">Block</label>
        <input id="dcn-height" placeholder="latest" bind:value={block} inputmode="numeric" />
      </div>
    </details>

    <div class="submitStrip">
      <button class="primary" type="submit" disabled={busy}>
        <Icon name="play" size={14} />{live ? "Call only" : "Run simulation"}
      </button>
      {#if !live}
        <button class="tool" type="button" disabled={busy} onclick={() => run("call")}
          >Call only</button
        >
      {/if}
      {#if busy}
        <button type="button" class="tool" onclick={clear}>Cancel</button>
      {:else}
        <span>No transaction sent</span>
      {/if}
    </div>
  </form>

  <section class="response" aria-label="Result" aria-busy={busy}>
    {#if busy}
      <p role="status">
        {operation === "call" ? "Calling" : "Simulating"}
        {selected ? method : "raw calldata"}…
      </p>
    {:else if problem}
      <p class="problem" role="alert">{problem}</p>
    {:else if result}
      <span class="sr-only" role="status"
        >{operation === "call" ? "Call" : "Simulation"} completed at block {result.block_number}</span
      >
      <TraceView data={result} outputs={selected?.outputs} {label} {open} />
    {:else}
      <p>
        {#if live}
          Sepolia · Read the result at the selected block. This connection has no storage trace.
        {:else}
          Use simulation to inspect gas, nested calls and storage. Both options discard changes.
        {/if}
      </p>
    {/if}
  </section>
</div>

<style>
  .request {
    min-width: 0;
    container-type: inline-size;
    font-size: 13px;
  }
  .request form {
    padding: 18px clamp(12px, 3cqi, 24px) 0;
    display: grid;
    gap: 14px;
    grid-template-columns: minmax(0, 1fr);
  }
  .field {
    display: grid;
    grid-template-columns: minmax(108px, 22%) minmax(0, 1fr);
    gap: 12px;
    align-items: start;
  }
  .field > div {
    min-width: 0;
  }
  .field label {
    display: flex;
    flex-wrap: wrap;
    min-width: 0;
    align-items: baseline;
    gap: 2px 6px;
    padding-top: 8px;
    line-height: 1.4;
    font-weight: 550;
    color: var(--fg);
    overflow-wrap: anywhere;
  }
  .field label span,
  .prototype {
    font: 12px/1.5 var(--mono);
    color: var(--muted);
    overflow-wrap: anywhere;
  }
  .prototype {
    margin-top: 6px;
  }
  .prototype span {
    margin-inline: 3px;
  }
  .request form input,
  .request form select {
    font: 13px var(--mono);
    width: 100%;
    min-width: 0;
    max-width: 100%;
    height: 36px;
    border-radius: 4px;
    color: var(--fg);
    border: 1px solid var(--border-strong);
    background-color: var(--surface-input);
    padding: 0 10px;
  }
  .request form select {
    padding-right: 28px;
    text-overflow: ellipsis;
  }
  .request form :is(input, select):focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .request .parameters {
    border-block: 1px solid var(--rule);
    margin: 0;
  }
  .request .parameters summary {
    cursor: pointer;
    padding: 11px 0;
    font-size: 12px;
    font-weight: 550;
  }
  .parameters summary span {
    float: right;
    color: var(--muted);
    max-width: 58%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 450;
  }
  .parameters .field {
    margin: 4px 0 12px;
  }
  .submitStrip {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding-bottom: 15px;
  }
  .submitStrip :is(.primary, .tool) {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 12px;
    min-height: 34px;
    padding-inline: 12px;
    border-radius: 4px;
  }
  .submitStrip span {
    margin-left: auto;
    font-size: 12px;
    color: var(--muted);
  }
  .request .response {
    border-top: 1px solid var(--rule);
    padding: 15px clamp(12px, 3cqi, 24px);
  }
  .request .response p {
    margin: 0;
    font-size: 13px;
    line-height: 1.6;
    color: var(--muted);
  }
  .request .response .problem {
    color: color-mix(in srgb, #f46650 50%, var(--fg));
  }
  @container (max-width: 465px) {
    .field {
      grid-template-columns: minmax(0, 1fr);
      gap: 6px;
    }
    .field label {
      padding: 0;
    }
    .request form input,
    .request form select {
      height: 42px;
      font-size: 16px;
    }
    .submitStrip :is(.primary, .tool) {
      min-height: 40px;
    }
    .submitStrip span {
      width: 100%;
      margin: 4px 0 0;
    }
  }
</style>
