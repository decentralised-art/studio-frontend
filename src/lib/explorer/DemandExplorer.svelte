<script lang="ts">
  import { untrack, onDestroy, tick } from "svelte";
  import { page } from "$app/state";
  import { base, resolve } from "$app/paths";
  import { goto } from "$app/navigation";
  import { DemandClient, DemandError, type DemandPending } from "decentralised-art/demand";
  import { copyText, short, valid } from "./model";
  import { search, evidenceLocation, maxBlocks, type Search, type Direction } from "./demandScope";
  import {
    inspect,
    graphPage,
    groups,
    peerOf,
    outcome,
    failure,
    example,
    fetchReport,
    type Report,
    type Connection,
    timestamp,
  } from "./demand";
  import Icon from "./Icon.svelte";
  import DemandGraph from "./DemandGraph.svelte";
  import DemandQuality from "./DemandQuality.svelte";

  const client = new DemandClient({
    baseUrl: base + "/dcn",
    fetch: (url, options) => fetch(url, { ...options, credentials: "omit" }),
  });
  let address = $state(""),
    first = $state(""),
    last = $state(""),
    direction = $state<Direction>("in");
  let scope = $state<Search>(),
    report = $state.raw<Report>(),
    pending = $state<DemandPending>();
  let cursors = $state<string[]>([]),
    selected = $state.raw<Connection>(),
    verify = $state(false),
    proxy = $state(false),
    busy = $state(""),
    problem = $state(""),
    invalid = $state(""),
    notice = $state("");
  let job: AbortController | undefined, toast: ReturnType<typeof setTimeout>;
  let detail = $state<HTMLElement>();
  const draft = $derived(
    search({
      address: address.trim(),
      direction,
      from_block: first.trim(),
      to_block: last.trim() || first.trim(),
    }),
  );
  const changed = $derived(!draft || !scope || evidenceLocation(draft) !== evidenceLocation(scope));
  const graph = $derived(report?.graph);
  const frames = $derived(graph?.edges ?? []);
  const links = $derived(graph?.quality?.static_edges ?? []);
  const peers = $derived(scope ? groups(frames, scope, links) : []);
  const active = $derived(selected ?? frames[0] ?? links[0]);
  const count = $derived(scope ? scope.to_block - scope.from_block + 1 : 0);
  const missing = $derived(report && !report.exact && graph?.cache_coverage !== "covered");
  const extra = $derived(!!graph?.quality && (verify || proxy));
  const canFetch = $derived(!!pending || missing || extra);
  const coverage = $derived(
    graph?.cache_coverage === "covered"
      ? "Range cached"
      : graph?.cache_coverage === "partial"
        ? "Partly cached"
        : "Range not cached",
  );

  function setFields(value: Search) {
    address = value.address;
    direction = value.direction;
    first = String(value.from_block);
    last = value.to_block === value.from_block ? "" : String(value.to_block);
  }
  function loadUrl(url: URL) {
    const p = url.searchParams;
    job?.abort();
    report = undefined;
    scope = undefined;
    cursors = [];
    pending = undefined;
    problem = "";
    invalid = "";
    busy = "";
    selected = undefined;
    if (p.has("chain") && p.get("chain") !== "1") {
      invalid = "This local index only accepts Ethereum mainnet links.";
      return;
    }
    const a = p.get("address");
    const hasBlocks = p.has("from_block") || p.has("height") || p.has("to_block");
    if (!a && !hasBlocks) setFields(example);
    else {
      address = a || "";
      direction = p.get("direction") === "out" ? "out" : "in";
      first = p.get("height") ?? p.get("from_block") ?? "";
      last = p.get("to_block") || "";
      if (
        (p.has("height") && (p.has("from_block") || p.has("to_block"))) ||
        (p.has("direction") && p.get("direction") !== direction)
      ) {
        invalid = "Check the direction and block range in this link.";
        return;
      }
    }
    if (draft) void read(draft);
    else if (!valid(address)) invalid = "Enter an Ethereum address beginning with 0x.";
    else if (hasBlocks) invalid = "Check the block numbers and range.";
  }
  $effect(() => {
    const url = page.url;
    untrack(() => loadUrl(url));
  });
  onDestroy(() => {
    job?.abort();
    clearTimeout(toast);
  });

  function navigate(next: Search) {
    const query = evidenceLocation(next);
    if (page.url.search.slice(1) === query) {
      setFields(next);
      void read(next);
      return;
    }
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- append a validated scope to the resolved route
    void goto(resolve("/explore") + "?" + query, { noScroll: true, keepFocus: true });
  }
  function apply() {
    if (!draft) {
      invalid = valid(address.trim())
        ? "Enter a block or an ascending range of up to " + maxBlocks + " blocks."
        : "Enter a 42-character Ethereum address beginning with 0x.";
      return;
    }
    navigate(draft);
  }
  function choose(dir: Direction) {
    const jump = !changed && direction !== dir;
    direction = dir;
    if (jump && draft) navigate(draft);
  }
  function openPeer(peer: string) {
    if (!scope) return;
    navigate({
      ...scope,
      address: peer.toLowerCase(),
      direction: scope.direction === "in" ? "out" : "in",
    });
  }
  function begin(message: string) {
    job?.abort();
    job = new AbortController();
    busy = message;
    problem = "";
    invalid = "";
    return job.signal;
  }
  async function read(next: Search) {
    const signal = begin("Checking local index…");
    scope = next;
    report = undefined;
    verify = false;
    proxy = false;
    selected = undefined;
    cursors = [];
    pending = undefined;
    try {
      const result = await inspect(client, next, signal);
      if (!signal.aborted) report = result;
    } catch (e) {
      if (!signal.aborted) problem = failure(e);
    } finally {
      if (!signal.aborted) busy = "";
    }
  }
  async function fetchMissing() {
    if (!scope || !canFetch || busy || changed) return;
    const signal = begin(pending ? "Checking job…" : "Requesting traces…");
    try {
      const result = await fetchReport(
        client,
        scope,
        signal,
        (value) => {
          if (!signal.aborted) {
            pending = value;
            busy = "Waiting for traces…";
          }
        },
        pending,
        { verify, proxy },
      );
      if (signal.aborted) return;
      pending = undefined;
      verify = false;
      proxy = false;
      report = result;
      selected = undefined;
      cursors = [];
    } catch (e) {
      if (signal.aborted) return;
      if (
        e instanceof DemandError &&
        !["poll_limit", "busy", "dcn_timeout", "dcn_unavailable"].includes(e.code)
      )
        pending = undefined;
      problem = failure(e);
    } finally {
      if (!signal.aborted) busy = "";
    }
  }
  async function turn(next: string[]) {
    if (!scope || !report || busy) return;
    const signal = begin("Reading local page…");
    try {
      const result = await graphPage(client, scope, signal, next.at(-1));
      if (signal.aborted) return;
      report = { ...report, graph: result };
      cursors = next;
      selected = undefined;
    } catch (e) {
      if (!signal.aborted) problem = failure(e);
    } finally {
      if (!signal.aborted) busy = "";
    }
  }
  async function select(edge: Connection, show = false) {
    selected = edge;
    await tick();
    if (show && matchMedia("(max-width: 1030px)").matches)
      detail?.scrollIntoView({ block: "start" });
  }
  async function copy(value: string, label: string) {
    try {
      await copyText(value);
      notice = label + " copied";
    } catch {
      notice = "Select and copy the value manually.";
    }
    clearTimeout(toast);
    toast = setTimeout(() => (notice = ""), 2200);
  }
</script>

{#snippet field(label: string, value: string)}
  <div class="record">
    <dt>{label}</dt>
    <dd>
      <code>{value}</code><button
        class="xicon"
        aria-label={"Copy " + label}
        title={"Copy " + label}
        onclick={() => copy(value, label)}><Icon name="copy" size={14} /></button
      >
    </dd>
  </div>
{/snippet}

<div class="dx demand">
  <header class="taskbar">
    <Icon name="branch" size={19} />
    <div class="identity">
      <h1>Contract connections</h1>
      {#if scope}<button
          class="baraddr"
          title={scope.address}
          aria-label="Copy selected address"
          onclick={() => copy(scope!.address, "Address")}
        >
          <span>{short(scope.address)}</span><Icon name="copy" size={13} />
        </button>{/if}
    </div>
    {#if scope}<button class="tool" onclick={() => copy(location.href, "Range link")}
        ><Icon name="link" size={14} />Copy link</button
      >{/if}
  </header>

  <div class="evidenceWorkspace">
    <aside class="traceForm">
      <h2>Trace search</h2>
      <form
        onsubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <label
          >Ethereum address
          <textarea
            rows="2"
            spellcheck="false"
            autocomplete="off"
            placeholder="0x…"
            bind:value={address}
            oninput={() => (invalid = "")}
          ></textarea>
        </label>
        <fieldset>
          <legend>Direction</legend>
          <div class="segments">
            <button type="button" aria-pressed={direction === "in"} onclick={() => choose("in")}
              >Incoming</button
            >
            <button type="button" aria-pressed={direction === "out"} onclick={() => choose("out")}
              >Outgoing</button
            >
          </div>
        </fieldset>
        <div class="range">
          <label
            >From block<input
              inputmode="numeric"
              placeholder="Block"
              bind:value={first}
              oninput={() => (invalid = "")}
            /></label
          >
          <label
            >To block<input
              inputmode="numeric"
              placeholder="Same block"
              bind:value={last}
              oninput={() => (invalid = "")}
            /></label
          >
        </div>
        <p class="sub">Leave the end blank for one block. Up to {maxBlocks} blocks per search.</p>
        {#if invalid}<p class="warn" role="alert">{invalid}</p>{/if}
        <button class="primary" type="submit" disabled={!!busy && !changed}
          ><Icon name="search" size={15} />Check cache</button
        >
      </form>
      {#if graph && scope && (graph.quality || canFetch)}
        <section class="checks" aria-label="Provider checks">
          {#if graph.quality}
            <fieldset disabled={!!busy || !!pending || changed}>
              <legend>Optional RPC checks</legend>
              <label><input type="checkbox" bind:checked={verify} />Compare two trace sources</label
              >
              <label
                ><input type="checkbox" bind:checked={proxy} />Sample proxy at #{scope.to_block}</label
              >
            </fieldset>
          {/if}
          <small
            >{pending
              ? "Polling only checks the submitted job."
              : "Fetching traces and running checks use RPC allowance. No transaction is sent."}</small
          >
          {#if canFetch}
            <button class="tool" disabled={!!busy || changed} onclick={fetchMissing}
              ><Icon name="download" size={14} />{pending
                ? "Resume polling"
                : extra
                  ? "Run checks"
                  : "Fetch missing traces"}</button
            >
          {/if}
        </section>
      {/if}
      <div class="sample">
        <button class="textAction" onclick={() => navigate(example)}
          >Open example range <Icon name="arrow" size={14} /></button
        >
        <small>#{example.from_block} – #{example.to_block} · Incoming</small>
      </div>
    </aside>

    <main aria-label="Trace evidence" aria-busy={!!busy}>
      {#if scope}
        <section class="summary">
          <div class="xrow wrap">
            <h2>{scope.direction === "in" ? "Incoming" : "Outgoing"} connections</h2>
            <code>#{scope.from_block}{count > 1 ? " – #" + scope.to_block : ""}</code>
          </div>
          {#if graph}
            <p class="sub">
              <span class:warn={graph.cache_coverage !== "covered"}>{coverage}</span> · {frames.length}
              {frames.length === 1 ? "frame" : "frames"} on this page · {peers.length}
              {peers.length === 1 ? "peer" : "peers"}
            </p>
            {#if missing && frames.length}<small
                >Other cached traces already mention this address.</small
              >{/if}
            {#if !graph.quality}<small>This server has no data quality view.</small>{/if}
          {/if}
          {#if busy}<p role="status">{busy}{pending ? " Job " + short(pending.job_id) : ""}</p>{/if}
          {#if changed}<p class="warn">Check the cache to apply your edits.</p>{/if}
          {#if problem}<p class="warn" role="alert">{problem}</p>{/if}
        </section>

        {#if graph?.quality}
          <DemandQuality quality={graph.quality} {openPeer} />
        {/if}
        {#if graph && active}
          <DemandGraph {scope} {peers} {active} {select} />
          {#if links.length}
            <section class="staticLinks" aria-label="Static links">
              <div class="pager xrow wrap">
                <h2>Static links · {links.length}</h2>
                <small>These references do not establish execution.</small>
              </div>
              {#each links as edge (edge)}
                {@const peer = peerOf(edge, scope)}
                <button
                  class="frame static"
                  aria-pressed={edge === active}
                  onclick={() => select(edge, true)}
                >
                  <code>{edge.block_number === null ? "—" : "#" + edge.block_number}</code>
                  <span title={peer}>{short(peer)}</span>
                  <code>{edge.kind}</code>
                  <span>{edge.source}</span>
                </button>
              {/each}
            </section>
          {/if}
        {/if}
        {#if graph && frames.length}
          <section aria-label="Execution frames">
            <div class="pager xrow">
              <h2>Execution frames</h2>
              <div class="buttons">
                <button
                  class="xicon"
                  disabled={!cursors.length || !!busy}
                  aria-label="Previous page"
                  onclick={() => turn(cursors.slice(0, -1))}><Icon name="left" /></button
                >
                <span>Page {cursors.length + 1}</span>
                <button
                  class="xicon"
                  disabled={!graph.next_cursor || !!busy}
                  aria-label="Next page"
                  onclick={() => graph?.next_cursor && turn([...cursors, graph.next_cursor])}
                  ><Icon name="arrow" /></button
                >
              </div>
            </div>
            {#if graph.truncated && !graph.next_cursor}<p class="warn trunc">
                Results truncated. Narrow the block range.
              </p>{/if}
            <div class="frame labels">
              <span>Block</span><span>Peer</span><span>Operation</span><span>Outcome</span>
            </div>
            {#each frames as edge (edge.evidence_id)}
              {@const peer = peerOf(edge, scope)}
              <button
                class="frame"
                aria-pressed={edge === active}
                onclick={() => select(edge, true)}
              >
                <code>{edge.block_number}</code>
                <span title={peer || "No recipient"}>{peer ? short(peer) : "No recipient"}</span>
                <code>{edge.op}</code>
                <span class:warn={outcome(edge) !== "Succeeded"}>{outcome(edge)}</span>
              </button>
            {/each}
          </section>
        {:else if graph}
          <div class="empty">
            <Icon name="branch" size={24} />
            <h2>
              {graph.cache_coverage === "covered" ? "No matching frames" : "No cached matches"}
            </h2>
            <p>
              {graph.cache_coverage === "covered"
                ? "The provider reported no matching frames for this direction and range."
                : "The local index cannot yet rule out matching traces."}
            </p>
          </div>
        {/if}
      {:else}
        <div class="empty">
          <Icon name="search" size={24} />
          <h2>Choose an address and block</h2>
          <p>Search the local trace cache before requesting new data.</p>
        </div>
      {/if}
    </main>

    <aside class="details" aria-label="Evidence details" bind:this={detail}>
      {#if active && scope && !("evidence_id" in active)}
        {@const peer = peerOf(active, scope)}
        <h2>Static link</h2>
        <p class="sub">
          A reference can exist even if no transaction used it in the selected range.
        </p>
        <dl>
          {@render field("From", active.from)}
          {@render field("To", active.to)}
          <dt>Kind</dt>
          <dd>{active.kind}</dd>
          <dt>Source</dt>
          <dd>{active.source}</dd>
          <dt>{active.source.startsWith("catalogue:") ? "Start block" : "Sampled block"}</dt>
          <dd>{active.block_number ?? "Unspecified"}</dd>
          {#if active.end_block != null}<dt>End block (exclusive)</dt>
            <dd>{active.end_block}</dd>{/if}
          {#if active.block_hash}{@render field("Block hash", active.block_hash)}{/if}
        </dl>
        {#if peer}<button class="tool visit" onclick={() => openPeer(peer)}
            >Open peer <Icon name="arrow" size={14} /></button
          >{/if}
      {:else if active && scope && "evidence_id" in active}
        {@const peer = peerOf(active, scope)}
        <div class="xrow">
          <h2>Frame details</h2>
          <span class:warn={outcome(active) !== "Succeeded"}>{outcome(active)}</span>
        </div>
        <p><code>{active.op} {active.selector || ""}</code></p>
        {#if active.reverted === null && active.success}<p class="sub">
            This frame succeeded. Missing parent frames leave its final outcome uncertain.
          </p>
        {:else if active.success && active.reverted}<p class="sub">
            An ancestor reverted the effects of this frame.
          </p>
        {:else if !active.success}<p class="sub">
            This attempt failed. It does not show a successful interaction.
          </p>{/if}
        <dl>
          {@render field("From", active.from)}
          {#if active.to}{@render field("To", active.to)}{:else}<dt>To</dt>
            <dd>No recipient</dd>{/if}
        </dl>
        {#if peer}<button class="tool visit" onclick={() => openPeer(peer)}
            >Open peer <Icon name="arrow" size={14} /></button
          >{/if}
        <dl>
          {@render field("Transaction hash", active.tx_hash)}
          <div class="pairing">
            <div>
              <dt>Transaction index</dt>
              <dd>{active.tx_index}</dd>
            </div>
            <div>
              <dt>Trace depth</dt>
              <dd>{active.trace_depth}</dd>
            </div>
          </div>
          <dt>Trace path</dt>
          <dd>
            <code
              >{active.trace_address.length
                ? "[" + active.trace_address.join(", ") + "]"
                : "[] · Transaction root"}</code
            >
          </dd>
          {@render field("Evidence ID", active.evidence_id)}
          {@render field("Block #" + active.block_number, active.block_hash)}
          <dt>Source</dt>
          <dd>
            <code>{active.source}</code> · {active.trace_verification === "dual"
              ? "Two sources agree"
              : active.trace_verification === "single"
                ? "One source"
                : "Provider reported"}
          </dd>
          <dt>Recorded locally</dt>
          <dd>{timestamp(active.recorded_at)}</dd>
        </dl>
      {:else}
        <h2>Frame details</h2>
        <p class="sub">Select a frame to inspect the transaction, trace path and evidence ID.</p>
      {/if}
      <p class="sub explanation">
        Even when two reports agree, a cached range may omit calls or contain older results.
      </p>
    </aside>
  </div>
  <footer class="statusline">
    <span class="network"><i></i>Ethereum mainnet</span>
    <span class="statusInfo">Chain 1 · Local trace index</span>
    <span class="routeinfo">Partial history · Read only</span>
  </footer>
  {#if notice}<div class="flash" role="status">{notice}</div>{/if}
</div>

<style>
  .evidenceWorkspace {
    display: grid;
    grid-template-columns: minmax(232px, 19%) minmax(0, 1fr) minmax(280px, 24%);
    min-height: 0;
  }
  .evidenceWorkspace > * {
    min-width: 0;
    overflow: auto;
  }
  aside {
    padding: 18px;
    background: var(--panel);
  }
  .traceForm {
    border-right: 1px solid var(--rule);
  }
  .details {
    border-left: 1px solid var(--rule);
  }
  form {
    display: grid;
    gap: 15px;
    margin-top: 17px;
  }
  label,
  legend {
    display: grid;
    gap: 6px;
    font-size: 12px;
    color: var(--muted);
  }
  textarea {
    width: 100%;
    resize: vertical;
    word-break: break-all;
  }
  legend {
    margin-bottom: 6px;
  }
  fieldset {
    min-width: 0;
  }
  .segments button {
    flex: 1;
  }
  .range,
  .pairing {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .range input {
    width: 100%;
    font-family: var(--mono);
  }
  .traceForm form p {
    margin: -5px 0 0;
  }
  .sample,
  .explanation {
    border-top: 1px solid var(--rule);
    margin-top: 18px;
    padding-top: 12px;
  }
  .summary {
    border-bottom: 1px solid var(--rule);
    padding: 16px 20px 10px;
  }
  .summary code {
    font-size: 12px;
    color: var(--muted);
  }
  .checks {
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid var(--rule);
    display: grid;
    gap: 8px;
  }
  .checks label {
    display: flex;
    align-items: center;
    padding-block: 4px;
    color: var(--fg);
  }
  .checks input {
    accent-color: var(--mint);
  }
  .staticLinks {
    max-height: 16rem;
    overflow: auto;
  }
  .staticLinks .pager {
    position: sticky;
    top: 0;
    background: var(--bg);
  }
  .frame.static[aria-pressed="true"] {
    box-shadow: inset 3px 0 var(--orchid);
  }
  .pager {
    padding: 8px 16px 8px 20px;
    border-block: 1px solid var(--rule);
  }
  .pager span {
    font: 12px var(--mono);
  }
  .frame {
    width: 100%;
    text-align: left;
    display: grid;
    grid-template-columns: 1fr 1.15fr 1.1fr 1fr;
    gap: 6px;
    align-items: center;
    padding: 11px 20px;
    font: 12px var(--mono);
    border-bottom: 1px solid var(--rule);
  }
  .frame :last-child {
    text-align: right;
    font: 12px var(--font-sans);
  }
  .labels {
    background: var(--panel);
    color: var(--muted);
    font: 12px var(--font-sans);
    padding-block: 6px;
  }
  .frame[aria-pressed="true"] {
    background: var(--color-accent-soft);
    box-shadow: inset 3px 0 var(--mint);
  }
  .frame[aria-pressed="false"]:hover {
    background: var(--surface-card-hover);
  }
  .trunc {
    padding-inline: 20px;
  }
  .record,
  .details dl > dt,
  .pairing {
    margin-top: 12px;
  }
  dd {
    margin: 2px 0 0;
    font-size: 12px;
  }
  .record dd {
    display: flex;
    align-items: center;
    gap: 5px;
    justify-content: space-between;
  }
  .record code {
    user-select: all;
    word-break: break-all;
  }
  .visit {
    margin-top: 12px;
  }
  .empty {
    display: grid;
    align-content: center;
    justify-items: center;
    padding: 44px 20px;
    text-align: center;
    color: var(--muted);
  }
  .empty h2 {
    margin-top: 12px;
    color: var(--fg);
  }
  @media (max-width: 1030px) {
    .evidenceWorkspace {
      grid-template-columns: 235px minmax(0, 1fr);
      overflow: auto;
      align-content: start;
    }
    .evidenceWorkspace > * {
      overflow: visible;
    }
    .traceForm {
      grid-row: span 2;
    }
    .details {
      border: 0;
      border-top: 1px solid var(--rule);
    }
    .details dl {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: 16px;
    }
    .details dl > dt {
      grid-column: 1;
    }
    .details dl > dd {
      margin-top: 12px;
    }
  }
  @media (max-width: 700px) {
    .evidenceWorkspace {
      display: block;
    }
    .traceForm {
      border: 0;
      border-bottom: 1px solid var(--rule);
    }
    .traceForm h2 {
      display: none;
    }
    form {
      margin: 0;
      gap: 10px;
    }
    .sample {
      margin-top: 8px;
      padding-top: 4px;
    }
    .frame {
      font-size: 11px;
      padding-inline: 10px;
      grid-template-columns: 1fr 1.16fr 1.08fr 1fr;
      gap: 4px;
    }
    .frame :last-child {
      font-size: 11px;
    }
    .details dl {
      display: block;
    }
    .details dl > dd {
      margin-top: 3px;
    }
  }
</style>
