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
    demo,
    live = false,
    label,
    open,
  }: {
    chain: number;
    address: string;
    abi: Member[];
    initial: string;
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
  const selected = $derived(list.find((f) => signature(f) === method));
  let args = $state<string[]>([]),
    sender = $state(""),
    value = $state("0"),
    block = $state(""),
    data = $state("0x");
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
      if (block && !/^\d+$/.test(block))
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

<div class="pair">
  <section class="panel pad">
    <h2>Try a function</h2>
    <p class="sub">
      {#if live}
        Sepolia is read-only. Calls discard all state changes and return the result without a full
        storage trace.
      {:else}
        Both operations discard changes. Simulation also returns gas, nested calls and storage
        accesses.
      {/if}
    </p>
    <form
      onsubmit={(e) => {
        e.preventDefault();
        run(live ? "call" : "simulate");
      }}
      oninput={clear}
    >
      <label
        >Function
        <select
          value={method}
          onchange={(e) => {
            method = e.currentTarget.value;
            reset();
          }}
        >
          {#each list as f, rowIndex (rowIndex)}<option value={signature(f)}>{signature(f)}</option
            >{/each}
          <option value="raw()">Raw calldata</option>
        </select>
      </label>
      {#if selected}
        {#each selected.inputs || [] as p, i (i)}
          <label
            >{p.name || "Argument " + (i + 1)} · {typeOf(p)}
            <input
              bind:value={args[i]}
              inputmode={live && /^uint\d*$/.test(p.type) ? "numeric" : undefined}
              placeholder={p.type.startsWith("tuple") || p.type.includes("[")
                ? "JSON · quote large integers"
                : p.type}
            />
          </label>
        {/each}
        <p class="sub">
          {selected.stateMutability} · returns {(selected.outputs || []).map(typeOf).join(", ") ||
            "no values"}
        </p>
      {:else}
        <label>Hex data <input bind:value={data} /></label>
      {/if}
      <label>Sender · optional <input placeholder="0x…" bind:value={sender} /></label>
      <div class="xrow">
        <label>Value · wei<input bind:value inputmode="numeric" /></label>
        <label>Block<input placeholder="latest" bind:value={block} inputmode="numeric" /></label>
      </div>
      <div class="buttons wrap">
        <button class="primary" type="submit" disabled={busy}
          ><Icon name="play" size={15} />{live ? "Call only" : "Run simulation"}</button
        >
        {#if !live}
          <button class="tool" type="button" disabled={busy} onclick={() => run("call")}
            >Call only</button
          >
        {/if}
      </div>
    </form>
  </section>
  <section class="panel pad">
    <h2>Result</h2>
    {#if busy}<p class="sub">Running on the selected state…</p>
    {:else if problem}<p class="warn" role="alert">{problem}</p>
    {:else if result}<p class="sub">
        {operation === "call" ? "Call" : "Simulation"} · no transaction sent
      </p>
      <TraceView data={result} {label} {open} />
    {:else}<p class="sub">
        Select a function, enter its arguments and run a preview. No wallet is needed.
      </p>
      {#if demo && list.some((f) => f.name === "preview")}<p class="hint">
          Try preview(2) for pitch, offset and accent. Try perform(2) to see the storage writes that
          would occur.
        </p>{/if}
    {/if}
  </section>
</div>

<style>
  label {
    display: flex;
    flex-direction: column;
    gap: 7px;
    min-width: 0;
    flex: 1;
    margin: 14px 0;
    font-size: 13px;
    font-weight: 550;
    color: #becbd5;
  }
  form input,
  form select {
    font: 13px var(--mono);
    width: 100%;
    height: 42px;
  }
</style>
