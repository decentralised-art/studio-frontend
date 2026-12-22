<script lang="ts">
  import { tick, onMount, onDestroy, untrack } from "svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { resolve, base } from "$app/paths";
  import { client, request } from "$lib/explorer/client";
  import {
    type Config,
    type IndexState,
    type Entry,
    type Source,
    type Snapshot,
    type Trace,
    type Member,
    type EventItem,
    valid,
    same,
    short,
    pretty,
    hashValid,
    signature,
    methods,
    parseAbi,
    transactions,
    mergeRows,
    compose,
    abiFor,
    copyText,
    errorText,
    saveText,
  } from "$lib/explorer/model";
  import Mark from "$lib/explorer/Mark.svelte";
  import Icon from "$lib/explorer/Icon.svelte";
  import CodeView from "$lib/explorer/CodeView.svelte";
  import Relations from "$lib/explorer/Relations.svelte";
  import Simulate from "$lib/explorer/Simulate.svelte";
  import TraceView from "$lib/explorer/TraceView.svelte";
  import SiteNav from "$lib/site/SiteNav.svelte";
  import { inspectorTabs as tabs } from "$lib/site/navigation";
  import DockPanel from "$lib/components/ui/DockPanel.svelte";
  import SourcePeek from "$lib/explorer/SourcePeek.svelte";
  import DemandExplorer from "$lib/explorer/DemandExplorer.svelte";
  import "./explorer.css";

  let cfg = $state<Config>(),
    idx = $state<IndexState | null>(null),
    loading = $state(true),
    loadingContract = $state(false),
    problem = $state(""),
    notice = $state(""),
    ready = $state(""),
    focusTerm = $state("");
  let viewport = $state(1440),
    leftWidth = $state(245),
    rightWidth = $state(300);
  let hideLeft = $state(false),
    hideRight = $state(false),
    closedPeek = $state(false);
  let sidebar = $state<HTMLDialogElement>(),
    floating = $state<"left" | "right" | null>(null);
  const inlineLeft = $derived(viewport >= 1110);
  const inlineRight = $derived(viewport >= 844);
  const left = $derived(inlineLeft && !hideLeft);
  const right = $derived(inlineRight && !hideRight);
  const lSize = $derived(Math.min(leftWidth, Math.floor(viewport * 0.257)));
  const rSize = $derived(Math.min(rightWidth, Math.floor(viewport * 0.333)));
  const lShown = $derived(left || floating === "left");
  const rShown = $derived(right || floating === "right");
  function saveView() {
    try {
      localStorage.setItem(
        "dcn.explorer.layout.1",
        JSON.stringify({ hideLeft, hideRight, leftWidth, rightWidth, closedPeek }),
      );
    } catch {
      /* optional layout preferences */
    }
  }
  function closeFloat() {
    if (sidebar?.open) sidebar.close();
    floating = null;
  }
  function toggleDock(side: "left" | "right", force = false) {
    closeFloat();
    if (side === "left" && inlineLeft) {
      hideLeft = force ? false : !hideLeft;
      saveView();
    } else if (side === "right" && inlineRight) {
      hideRight = force ? false : !hideRight;
      saveView();
    } else {
      floating = side;
      sidebar?.showModal();
    }
  }
  function findContract() {
    toggleDock("left", true);
    void tick().then(() => document.getElementById("contract-query")?.focus());
  }
  let sourceJump = $state(0),
    callJump = $state(0),
    currentMethod = $state("");
  function preview(value: string) {
    closeFloat();
    if (!s?.source?.files.length) {
      change(active, "Interface");
      return;
    }
    sourceJump++;
    focusTerm = value;
    closedPeek = false;
    saveView();
    if (tab !== "Overview") change(active, "Source");
  }
  function openSource() {
    if (!focusTerm)
      focusTerm =
        s?.sent?.items.find((i) => i.frame.method)?.frame.method ||
        s?.discovery?.findings.find((f) => f.source === "getter" && f.contract !== false)
          ?.evidence ||
        "";
    change(active, "Source");
  }
  function tryMethod(value: string) {
    callJump++;
    method = value;
    change(active, "Simulate");
  }
  function moveBetweenSections(e: KeyboardEvent) {
    const btn = e.currentTarget as HTMLButtonElement;
    const choices = Array.from(btn.parentElement?.querySelectorAll("button") || []);
    const to =
      e.key === "ArrowLeft"
        ? choices.indexOf(btn) - 1
        : e.key === "ArrowRight"
          ? choices.indexOf(btn) + 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? choices.length - 1
              : null;
    if (to === null || !choices.length) return;
    e.preventDefault();
    choices[(to + choices.length) % choices.length].focus();
  }
  let entries = $state<Entry[]>([]),
    results = $state<Entry[] | null>(null),
    s = $state<Snapshot>(),
    active = $state(""),
    tab = $state("Overview"),
    method = $state("");
  let query = $state(""),
    field = $state("all"),
    favoriteOnly = $state(false),
    saved = $state<string[]>([]),
    showFilters = $state(false),
    searching = $state(false),
    searchError = $state(""),
    usage = $state(""),
    roleFilter = $state("all");
  let offset = $state(0),
    hasMore = $state(false),
    nextCreation = $state<string | null>(),
    queryOffset = $state(0),
    queryMore = $state(false),
    queryCursor = $state<string | null>(),
    searchKey = $state("");
  let trace = $state<Trace>(),
    tracing = $state(false),
    traceError = $state(""),
    tx = $state(""),
    moreBusy = $state(false),
    moreError = $state("");
  let manual = $state<Member[] | null>(null),
    abiInput = $state(""),
    abiError = $state(""),
    sendSource = $state(false),
    dialog = $state<HTMLDialogElement>(),
    busyGraph = $state(false);
  let selectJob: AbortController,
    initJob: AbortController,
    searchJob: AbortController,
    traceJob: AbortController,
    messages: ReturnType<typeof setTimeout>;
  const chain = $derived(cfg?.chain_id || 0);
  const demo = $derived(!!cfg?.demo);
  const live = $derived(!!cfg?.live);
  const names = $derived(
    new Map(entries.map((e) => [e.address.toLowerCase(), e.name || short(e.address)])),
  );
  const label = (a: string) => names.get(a?.toLowerCase()) || short(a);
  const storageKey = $derived("dcn.explorer.saved." + chain);
  const abi = $derived(manual || (s ? abiFor(s) : []));
  const functions = $derived(methods(abi));
  const events = $derived(transactions([...(s?.received?.items || []), ...(s?.sent?.items || [])]));
  const sourceText = $derived(
    !s?.source
      ? "Unavailable"
      : s.source.status === "verified"
        ? demo
          ? "Local sample"
          : s.source.match === "exact_match"
            ? "Exact match"
            : "Registry verified"
        : s.source.status === "partial"
          ? "Partial match"
          : s.source.status === "missing"
            ? "No source"
            : s.source.status === "disabled"
              ? "Lookup off"
              : "Unverified",
  );
  let brief = $state("Propose three musical uses and sketch a standalone Solidity composition.");
  let composing = $state(false);
  const context = $derived(
    s && composing
      ? compose(
          s,
          chain,
          idx,
          abi,
          sendSource,
          trace?.frames?.some((f) => same(f.from, active) || same(f.to, active))
            ? trace
            : undefined,
          demo,
          !!manual,
          brief,
          demo || live ? location.origin + base + "/dcn" : "",
        )
      : null,
  );
  const filtered = $derived.by(() => {
    const text = query.toLowerCase().trim();
    const records = results ?? entries;
    return records.filter(
      (e) =>
        (!favoriteOnly || saved.includes(e.address)) &&
        (roleFilter === "all" || (roleFilter === "catalogue" ? !!e.owner : !e.owner)) &&
        (!usage || e.used === undefined || String(e.used) === usage) &&
        (!!results ||
          field !== "all" ||
          !text ||
          [e.name, e.address, e.owner, e.creator, e.metadata?.description].some((x) =>
            x?.toLowerCase().includes(text),
          )),
    );
  });
  const initialContract = () =>
    entries.find((e) => demo && e.name === "Afterimage") ||
    entries.find((e) => e.owner) ||
    entries[0];
  function flash(msg: string) {
    notice = msg;
    clearTimeout(messages);
    messages = setTimeout(() => (notice = ""), 2600);
  }
  async function copy(text: string) {
    try {
      await copyText(text);
      flash("Copied to clipboard");
    } catch (e) {
      flash(errorText(e));
    }
  }
  function toggleSave(a: string) {
    const next = saved.includes(a) ? saved.filter((v) => v !== a) : [...saved, a];
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      saved = next;
      flash(next.includes(a) ? "Saved on this browser" : "Removed from saved");
    } catch {
      flash("Local storage unavailable");
    }
  }
  function change(a: string, next = "Overview", replace = false) {
    if (!valid(a)) return;
    closeFloat();
    const p = new URLSearchParams({
      chain: String(chain),
      address: a.toLowerCase(),
      tab: next.toLowerCase(),
    });
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- query appended to the resolved route
    void goto(resolve("/explore") + "?" + p.toString(), {
      replaceState: replace,
      noScroll: true,
      keepFocus: true,
    });
  }
  function open(a: string) {
    method = "";
    change(a);
  }
  function sync(url: URL) {
    if (!cfg || cfg.demand || loading) return;
    const params = url.searchParams;
    if (params.get("chain") && params.get("chain") !== String(chain)) {
      problem = "This link points to a different chain.";
      return;
    }
    const a = params.get("address") || initialContract()?.address || "";
    if (!a) return;
    if (!valid(a)) {
      problem = "Invalid contract address in this link.";
      return;
    }
    problem = "";
    tab = tabs.find((t) => t.toLowerCase() === params.get("tab")) || tabs[0];
    if (!same(a, active)) {
      method = "";
      void select(a.toLowerCase());
    }
  }
  $effect(() => {
    const url = page.url,
      configured = cfg,
      waiting = loading;
    if (configured && !waiting) untrack(() => sync(url));
  });
  async function start() {
    initJob?.abort();
    selectJob?.abort();
    searchJob?.abort();
    traceJob?.abort();
    const job = (initJob = new AbortController());
    loading = true;
    problem = "";
    ready = "";
    active = "";
    entries = [];
    results = null;
    idx = null;
    cfg = undefined;
    s = undefined;
    loadingContract = false;
    searching = false;
    try {
      const c = await request<Config>("config", job.signal);
      if (c.demand) {
        if (!job.signal.aborted) cfg = c;
        return;
      }
      const net = client(c.chain_id, job.signal);
      if (c.live && c.chain_id === 11155111) {
        if (job.signal.aborted) return;
        cfg = c;
        hasMore = false;
        nextCreation = undefined;
        try {
          const stars = JSON.parse(
            localStorage.getItem("dcn.explorer.saved." + c.chain_id) || "[]",
          );
          saved = Array.isArray(stars)
            ? stars.filter((a) => typeof a === "string" && valid(a)).slice(0, 2000)
            : [];
        } catch {
          saved = [];
        }
        entries = saved.map((address) => ({ address }));
        return;
      }
      const [status, index, cat, all] = await Promise.allSettled([
        request<{ ready: boolean; chain_id: number }>("ready", job.signal),
        net.read<IndexState>("index"),
        net.catalogue(0),
        net.creations(),
      ]);
      if (job.signal.aborted) return;
      if (cat.status === "rejected" && all.status === "rejected") throw cat.reason;
      cfg = c;
      if (index.status === "fulfilled") idx = index.value;
      const cPage = cat.status === "fulfilled" ? cat.value : undefined,
        aPage = all.status === "fulfilled" ? all.value : undefined;
      if (status.status !== "fulfilled" || !status.value.ready)
        ready = "The API reports limited capabilities. Some results may be unavailable.";
      if (!aPage || !cPage) ready = "One directory is unavailable. Showing the available results.";
      offset = cPage?.items.length || 0;
      hasMore = (cPage?.total || 0) > offset;
      nextCreation = aPage?.next_cursor;
      try {
        const x = JSON.parse(localStorage.getItem("dcn.explorer.saved." + c.chain_id) || "[]");
        saved = Array.isArray(x)
          ? x.filter((a) => typeof a === "string" && valid(a)).slice(0, 2000)
          : [];
      } catch {
        saved = [];
      }
      entries = mergeRows(
        cPage?.items || [],
        aPage?.items || [],
        saved
          .filter((address) => !c.demo || aPage?.items.some((e) => same(address, e.address)))
          .map((address) => ({ address })),
      );
      if (c.demo) {
        saved = saved.filter((address) => entries.some((e) => same(address, e.address)));
        // Only the disposable demo has a local registry with a known small inventory.
        const extras = entries.filter((e) => !e.owner && !!e.creator).slice(0, 8);
        const found = await Promise.all(
          extras.map(async (e) => {
            const x = await net.read<Source>("source/" + e.address).catch(() => null);
            return x?.status === "verified" && x.contractName ? { ...e, name: x.contractName } : e;
          }),
        );
        if (!job.signal.aborted) entries = mergeRows(entries, found);
      }
    } catch (e) {
      if (!job.signal.aborted) problem = errorText(e);
    } finally {
      if (!job.signal.aborted) loading = false;
    }
  }
  async function select(address: string) {
    selectJob?.abort();
    traceJob?.abort();
    dialog?.close();
    window.scrollTo({ top: 0, behavior: "instant" });
    const job = (selectJob = new AbortController());
    focusTerm = "";
    active = address;
    loadingContract = true;
    s = undefined;
    manual = null;
    abiInput = "";
    abiError = "";
    trace = undefined;
    tx = "";
    tracing = false;
    traceError = "";
    moreBusy = false;
    moreError = "";
    busyGraph = false;
    sendSource = false;
    try {
      const net = client(chain, job.signal);
      const data = live
        ? await net.read<Snapshot>("sepolia/" + address)
        : await net.snapshot(entries.find((e) => same(e.address, address)) || { address }, demo);
      if (job.signal.aborted) return;
      const name =
        data.entry.name || (data.source?.status === "verified" ? data.source.contractName : "");
      entries = mergeRows(entries, data.related || [], [
        { ...data.entry, name: name || undefined },
      ]);
      s = data;
      if (
        page.url.searchParams.get("compose") === "1" &&
        page.url.searchParams.get("address")?.toLowerCase() === address
      ) {
        composing = true;
        await tick();
        if (job.signal.aborted) return;
        dialog?.showModal();
      }
      if (live) {
        trace = data.execution;
        tx = trace?.tx_hash || "";
        return;
      }
      const recent = transactions([
        ...(data.received?.items || []),
        ...(data.sent?.items || []),
      ])[0];
      if (recent) void inspect(recent.tx_hash);
    } catch (e) {
      if (!job.signal.aborted) problem = errorText(e);
    } finally {
      if (!job.signal.aborted) loadingContract = false;
    }
  }
  function clearFilter() {
    searchJob?.abort();
    searching = false;
    results = null;
    queryMore = false;
    queryCursor = null;
    searchError = "";
  }
  async function search(more = false) {
    const q = query.trim();
    if (!chain) return;
    if (!more && field === "all" && valid(q)) {
      clearFilter();
      open(q);
      query = "";
      return;
    }
    if (live) {
      searchError = q && !filtered.length ? "Paste a Sepolia contract address." : "";
      return;
    }
    if (!more && field === "all" && hashValid(q) && active) {
      change(active, "Activity");
      closeFloat();
      query = "";
      await inspect(q);
      return;
    }
    searchJob?.abort();
    const job = (searchJob = new AbortController()),
      net = client(chain, job.signal);
    searching = true;
    searchError = "";
    const key = [field, q, usage].join("|");
    const cont = more && key === searchKey;
    try {
      if (more && results === null && !q && !usage) {
        const c = hasMore ? await net.catalogue(offset) : undefined;
        const a = nextCreation ? await net.creations(nextCreation) : undefined;
        if (job.signal.aborted) return;
        entries = mergeRows(entries, c?.items || [], a?.items || []);
        offset += c?.items.length || 0;
        hasMore = !!c && offset < (c.total || 0);
        nextCreation = a?.next_cursor;
        return;
      }
      if (!q && !usage) {
        clearFilter();
        searchKey = "";
        return;
      }
      const external = field === "creator" || field === "selector";
      const options = external
        ? { [field]: q, used: usage || undefined }
        : { [field === "all" ? "q" : field]: q, q_used: usage || undefined };
      const list = external
        ? await net.creations(cont ? queryCursor || undefined : undefined, options)
        : await net.catalogue(cont ? queryOffset : 0, options);
      if (job.signal.aborted) return;
      searchKey = key;
      queryOffset = (cont ? queryOffset : 0) + list.items.length;
      queryMore = !external && queryOffset < (list.total || 0);
      queryCursor = list.next_cursor;
      entries = mergeRows(entries, list.items);
      const matched = new Set(list.items.map((e) => e.address.toLowerCase()));
      results = mergeRows(
        cont ? results || [] : [],
        entries.filter(
          (e) =>
            matched.has(e.address) ||
            (field === "all" &&
              !usage &&
              [e.name, e.owner, e.creator, e.address].some((x) =>
                x?.toLowerCase().includes(q.toLowerCase()),
              )),
        ),
      );
      if (list.complete === false) searchError = "Partial index. Some matches may be missing.";
    } catch (e) {
      if (!job.signal.aborted) searchError = errorText(e);
    } finally {
      if (!job.signal.aborted) searching = false;
    }
  }
  async function inspect(hash: string) {
    if (live) {
      trace = s?.execution;
      return;
    }
    if (!hashValid(hash)) {
      traceError = "Enter a 32-byte transaction hash.";
      return;
    }
    traceJob?.abort();
    const job = (traceJob = new AbortController());
    tx = hash;
    trace = undefined;
    traceError = "";
    tracing = true;
    try {
      const net = client(chain, job.signal);
      const data = await net.read<Trace>("execution", { tx_hash: hash });
      if (!job.signal.aborted) trace = data;
    } catch (e) {
      if (!job.signal.aborted) traceError = errorText(e);
    } finally {
      if (!job.signal.aborted) tracing = false;
    }
  }
  async function moreEvents() {
    if (!s) return;
    const item = s,
      job = selectJob,
      net = client(chain, job.signal);
    moreBusy = true;
    moreError = "";
    try {
      for (const k of ["received", "sent"] as const) {
        const first = item[k];
        if (!first?.next_cursor) continue;
        const data = await net.events(item.address, k === "received" ? "in" : "out", {
          cursor: first.next_cursor,
        });
        if (!job.signal.aborted) item[k] = { ...data, items: [...first.items, ...data.items] };
      }
    } catch (e) {
      if (!job.signal.aborted) moreError = errorText(e);
    } finally {
      if (!job.signal.aborted) moreBusy = false;
    }
  }
  async function moreGraph(k: "outgoing" | "incoming" | "past") {
    if (!s || busyGraph) return;
    const item = s,
      job = selectJob,
      first = item[k];
    if (!first?.next_cursor) return;
    busyGraph = true;
    try {
      const data = await client(chain, job.signal).graph(
        item.address,
        k === "incoming" ? "in" : "out",
        { history: k === "past" ? true : undefined, cursor: first.next_cursor },
      );
      if (!job.signal.aborted) item[k] = { ...data, edges: [...first.edges, ...data.edges] };
    } catch (e) {
      if (!job.signal.aborted) flash(errorText(e));
    } finally {
      if (!job.signal.aborted) busyGraph = false;
    }
  }
  function applyAbi() {
    try {
      manual = parseAbi(abiInput);
      method = "";
      abiError = "";
      flash("Using a custom ABI for this selection");
    } catch (e) {
      abiError = errorText(e);
    }
  }
  onMount(() => {
    try {
      const opt = JSON.parse(localStorage.getItem("dcn.explorer.layout.1") || "{}");
      hideLeft = opt.hideLeft === true;
      hideRight = opt.hideRight === true;
      closedPeek = opt.closedPeek === true;
      if (opt.leftWidth >= 206 && opt.leftWidth <= 388) leftWidth = opt.leftWidth;
      if (opt.rightWidth >= 254 && opt.rightWidth <= 440) rightWidth = opt.rightWidth;
    } catch {
      /* fall back to default panel sizing */
    }
    void start();
  });
  onDestroy(() => {
    initJob?.abort();
    selectJob?.abort();
    traceJob?.abort();
    searchJob?.abort();
    clearTimeout(messages);
  });
  $effect(() => {
    if ((floating === "left" && inlineLeft) || (floating === "right" && inlineRight)) closeFloat();
  });
  const inspectedAt = $derived(s?.discovery?.block_number ?? idx?.indexed_through);
  const tabsIcon = ["layers", "code", "func", "branch", "clock", "play"];
  const scopeName = $derived(
    live ? "Sepolia" : demo ? "Local EVM" : chain ? "Chain " + chain : "Offline",
  );
  const compactCompiler = $derived(
    (s?.source?.compiler || s?.entry.provenance?.compiler || "").split("+")[0],
  );
  const addressName = $derived(s?.entry.owner || s?.entry.creator || "");
  const archived = $derived(s?.execution?.archived_at_block);
  const traceDescription = $derived(
    archived
      ? "Archived PublicNode trace from snapshot #" +
          archived +
          ". The block and transaction still match. Calls have not been replayed."
      : s?.execution
        ? s.execution.trace_provider === "dRPC"
          ? "dRPC · receipt and trace · block cross-checked with PublicNode"
          : "PublicNode · receipt and block checked · deployment transaction only"
        : "No verified deployment trace available.",
  );
  const callSample = $derived([...(s?.sent?.items || []), ...(s?.received?.items || [])]);
  const errors = $derived([ready, ...(s?.issues || [])].filter(Boolean));
  function share() {
    void copy(
      new URL(
        resolve("/explore") +
          "?chain=" +
          chain +
          "&address=" +
          active +
          "&tab=" +
          tab.toLowerCase(),
        location.origin,
      ).href,
    );
  }
</script>

<svelte:head
  ><title>{s ? label(s.address) + " · " : ""}Contract Explorer · decentralised.art</title
  ></svelte:head
>
<svelte:window
  bind:innerWidth={viewport}
  onkeydown={(e) => {
    if (e.key === "Escape") closeFloat();
    if (
      e.key === "/" &&
      !(
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) &&
      !dialog?.open &&
      !document.querySelector(".rmap.large")
    ) {
      e.preventDefault();
      findContract();
    }
  }}
/>
{#snippet addressLink(a: string)}
  <button class="addresslink" title={a} onclick={() => open(a)}
    ><Mark value={a} size={16} /><span>{label(a)}</span><Icon name="external" size={13} /></button
  >
{/snippet}
{#snippet activity(t: EventItem)}
  <button
    class="event"
    class:selected={tab === "Activity" && t.tx_hash === tx}
    onclick={() => {
      change(active, "Activity");
      void inspect(t.tx_hash);
    }}
  >
    <span class="eventIcon" class:reverted={!t.frame.success || t.frame.reverted}
      ><Icon name={t.frame.reverted || !t.frame.success ? "close" : "arrow"} size={15} /></span
    >
    <span class="eventId"
      ><strong
        >{t.frame.op} <span>·</span>
        {same(t.frame.from, active) ? label(t.frame.to || "") : label(t.frame.from)}</strong
      ><small>{short(t.tx_hash)}</small></span
    >
    <span class="number">#{t.block_number}</span>
  </button>
{/snippet}
{#snippet library()}
  <DockPanel
    title="Contracts"
    position="left"
    resizable={inlineLeft}
    sizePx={lSize}
    minSizePx={206}
    maxSizePx={Math.min(388, Math.floor(viewport * 0.257))}
    onHide={() => (inlineLeft ? toggleDock("left") : closeFloat())}
    onResize={(v) => {
      leftWidth = v;
      saveView();
    }}
  >
    <div class="directory">
      <div class="qtools">
        <form
          onsubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <div class="search">
            <button type="submit" class="xicon" aria-label="Search contracts"
              ><Icon name="search" /></button
            >
            <input
              id="contract-query"
              aria-label="Find contracts"
              type="text"
              placeholder={field === "all"
                ? live
                  ? "Name or Sepolia address…"
                  : "Name, address or tx…"
                : field === "q_method"
                  ? "preview(uint256)"
                  : field === "q_abi"
                    ? "uint256,address"
                    : field === "creator"
                      ? "Creator address"
                      : "0x12345678"}
              autocomplete="off"
              bind:value={query}
              oninput={clearFilter}
            />
            {#if query}<button
                type="button"
                class="xicon"
                aria-label="Clear search"
                onclick={() => {
                  clearFilter();
                  query = "";
                }}><Icon name="close" size={14} /></button
              >{:else}<kbd>/</kbd>{/if}
          </div>
          {#if showFilters}
            <div class="filters">
              <select aria-label="Search field" bind:value={field} onchange={clearFilter}>
                <option value="all">Name or address</option><option value="q_method"
                  >Function or signature</option
                ><option value="q_abi">ABI input types</option><option value="creator"
                  >Creator address</option
                ><option value="selector">Selector</option>
              </select>
              <select aria-label="Usage" bind:value={usage} onchange={clearFilter}
                ><option value="">Any usage</option><option value="true">Used</option><option
                  value="false">No usage indexed</option
                ></select
              >
              <select aria-label="Directory" bind:value={roleFilter}
                ><option value="all">All loaded contracts</option><option value="catalogue"
                  >DCN catalogue</option
                ><option value="external">Outside catalogue page</option></select
              >
              <div class="xrow">
                <button
                  class="textAction"
                  type="button"
                  onclick={() => {
                    roleFilter = "all";
                    usage = "";
                    field = "all";
                    query = "";
                    clearFilter();
                  }}>Reset</button
                ><button type="submit" class="tool">Search</button>
              </div>
              <small
                >Method and ABI filters search the DCN catalogue. Creator and selector use the
                network index.</small
              >
            </div>
          {/if}
        </form>
        {#if !live}<button
            class="xicon"
            title="Search filters"
            aria-label="Search filters"
            aria-pressed={showFilters}
            onclick={() => (showFilters = !showFilters)}><Icon name="filter" /></button
          >{/if}
      </div>

      <div class="sideswitch">
        <button aria-pressed={!favoriteOnly} onclick={() => (favoriteOnly = false)}
          >All contracts</button
        ><button aria-pressed={favoriteOnly} onclick={() => (favoriteOnly = true)}
          ><Icon name="star" size={14} /> Saved {saved.length || ""}</button
        >
      </div>
      {#if searching}<p class="sub">Searching…</p>{/if}{#if searchError}<p class="warn">
          {searchError}
        </p>{/if}
      <div class="contractList">
        {#each filtered as item (item.address)}
          <button
            class="contract"
            aria-pressed={active === item.address}
            onclick={() => open(item.address)}
            title={item.address}
          >
            <Mark value={item.address} size={19} focus={item.address === active} />
            <span class="contractName"
              ><b>{label(item.address)}</b><small
                >{item.name
                  ? short(item.address)
                  : item.creator
                    ? "External creation"
                    : "Address"}</small
              ></span
            >
            {#if saved.includes(item.address)}<Icon
                name="star"
                size={14}
              />{:else if item.address === active}<Icon name="arrow" size={15} />{/if}
          </button>
        {:else}
          <p class="sub pad">
            {loading
              ? "Connecting…"
              : favoriteOnly
                ? "Star a contract to keep it in this browser."
                : query
                  ? "Enter a complete address and press Return."
                  : "No contracts loaded."}
          </p>
        {/each}
        {#if results ? queryMore || queryCursor : hasMore || nextCreation}<button
            class="tool"
            disabled={searching}
            onclick={() => void search(true)}>Load more</button
          >{/if}
      </div>
    </div>
    {#if s && functions.length}
      <section class="methodlist" aria-label="Function outline">
        <div class="railrow">
          <span class="railhead">Functions</span><button
            class="textAction"
            onclick={() => change(active, "Interface")}
            title="Open interface">ABI <Icon name="external" size={13} /></button
          >
        </div>
        <div class="methods">
          {#each functions as fn, i (i)}
            {@const sig = signature(fn)}
            <div
              class="methodrow"
              class:selected={tab === "Simulate" ? currentMethod === sig : focusTerm === sig}
            >
              <button
                class="method"
                title={s.source?.files.length ? "Find " + sig + " in source" : "Open interface"}
                onclick={() => preview(sig)}
              >
                <Icon name="func" size={13} /><span>{sig}</span>
              </button>
              <button
                class="xicon try"
                title={"Try " + sig}
                aria-label={"Try " + sig}
                onclick={() => tryMethod(sig)}><Icon name="play" size={13} /></button
              >
            </div>
          {/each}
        </div>
      </section>
    {/if}
  </DockPanel>
{/snippet}
{#snippet inspector()}
  <DockPanel
    title="Inspector"
    position="right"
    resizable={inlineRight}
    sizePx={rSize}
    minSizePx={254}
    maxSizePx={Math.min(440, Math.floor(viewport * 0.333))}
    onHide={() => (inlineRight ? toggleDock("right") : closeFloat())}
    onResize={(v) => {
      rightWidth = v;
      saveView();
    }}
  >
    {#if s}
      <div class="inscontent">
        <section>
          <div class="idhead">
            <Mark value={active} size={24} focus /><strong>{label(active)}</strong>
            <button
              class="xicon star"
              title={saved.includes(active) ? "Remove from saved" : "Save in this browser"}
              aria-label="Save contract"
              aria-pressed={saved.includes(active)}
              onclick={() => toggleSave(active)}><Icon name="star" size={17} /></button
            >
          </div>
          <button class="address" title="Copy contract address" onclick={() => copy(active)}
            ><span>{active}</span><Icon name="copy" size={14} /></button
          >
          <div class="sourceLine">
            <span class:ok={s.source?.status === "verified"} title={s.source?.message}
              >{#if s.source?.status === "verified"}<Icon
                  name="check"
                  size={15}
                />{/if}{sourceText}</span
            >
            {#if s.source?.url}
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- External registry URL supplied by the resolver -->
              <a href={s.source.url} target="_blank" rel="noopener noreferrer" title="Open registry"
                >{s.source.provider}<Icon name="external" size={13} /></a
              >{:else if s.source?.files?.length}<button class="textAction" onclick={openSource}
                >Source <Icon name="external" size={12} /></button
              >{/if}
          </div>
        </section>
        <section>
          <div class="railrow"><h2 class="railhead">Contract</h2></div>
          <dl>
            <div>
              <dt>Network</dt>
              <dd>{scopeName}</dd>
            </div>
            {#if compactCompiler}<div>
                <dt>Compiler</dt>
                <dd title={s.source?.compiler}>{compactCompiler}</dd>
              </div>{/if}
            <div>
              <dt>Created</dt>
              <dd class="number">
                {s.entry.block_number !== undefined ? "#" + s.entry.block_number : "Unknown"}
              </dd>
            </div>
            {#if addressName}<div>
                <dt>Deployer</dt>
                <dd>
                  <button
                    title={"Copy " + addressName}
                    class="inlinecopy"
                    onclick={() => copy(addressName)}
                    >{short(addressName)}<Icon name="copy" size={12} /></button
                  >
                </dd>
              </div>{/if}
            {#if s.entry.tx_hash}<div>
                <dt>Creation tx</dt>
                <dd>
                  <button
                    class="inlinecopy"
                    title="Inspect deployment"
                    onclick={() => {
                      change(active, "Activity");
                      void inspect(s!.entry.tx_hash!);
                    }}>{short(s.entry.tx_hash)}<Icon name="external" size={12} /></button
                  >
                </dd>
              </div>{/if}
          </dl>
          {#if s.entry.creator && !live}
            <button
              class="textAction filterby"
              onclick={() => {
                field = "creator";
                showFilters = true;
                query = addressName;
                toggleDock("left", true);
                void search();
              }}>Find contracts by deployer <Icon name="arrow" size={13} /></button
            >
          {/if}
        </section>
        {#if tab !== "Activity"}
          <section>
            <div class="railrow">
              <h2 class="railhead">
                {live ? (archived ? "Archived calls" : "Deployment calls") : "Recent activity"}
              </h2>
              <button
                class="xicon"
                aria-label="Show activity"
                title="Show activity"
                onclick={() => change(active, "Activity")}
                ><Icon name="external" size={14} /></button
              >
            </div>
            {#if live}
              {#each callSample.slice(0, 8) as t, i (i)}
                <button
                  class="callLine"
                  title="Inspect call tree"
                  onclick={() => change(active, "Activity")}
                >
                  <Icon name="branch" size={16} />
                  <span
                    ><b>{t.frame.method || t.frame.selector || t.frame.op}</b>
                    <small>{label(t.frame.from)} → {label(t.frame.to || "")} · {t.frame.op}</small
                    ></span
                  >
                  <Icon name="external" size={12} />
                </button>
              {:else}<p class="sub">No deployment calls available.</p>{/each}
            {:else}
              {#each events.slice(0, 6) as t (t.tx_hash)}{@render activity(t)}{:else}<p class="sub">
                  No calls in the loaded sample.
                </p>{/each}
            {/if}
          </section>
        {/if}
        {#if s.discovery}
          <section>
            <div class="railrow">
              <h2 class="railhead">Discovery</h2>
              <button
                class="xicon"
                aria-label="Review connections"
                title="Review connections"
                onclick={() => change(active, "Connections")}
                ><Icon name="external" size={14} /></button
              >
            </div>
            {#each s.discovery.findings.slice(0, 6) as f, i (i)}
              <div class="finding">
                <button
                  title={f.evidence}
                  class="siglink"
                  disabled={!s.source?.files.length}
                  onclick={() => preview(f.evidence)}
                  >{f.source === "getter" ? f.evidence : f.source}</button
                >
                {#if f.contract === false}<span class="muted" title={f.address}>No code</span
                  >{:else}<button
                    class="textAction"
                    title={f.address}
                    onclick={() => open(f.address)}
                    >{label(f.address)} <Icon name="arrow" size={13} /></button
                  >{/if}
              </div>
            {:else}<p class="sub">No candidates returned.</p>{/each}
            {#if s.discovery.truncated || s.discovery.findings.length > 6}<button
                class="textAction"
                onclick={() => change(active, "Connections")}>More evidence</button
              >{/if}
          </section>
        {/if}
      </div>
    {:else}<p class="pad sub">
        {loading || loadingContract ? "Reading contract…" : "Select a contract to inspect."}
      </p>{/if}
  </DockPanel>
{/snippet}

{#snippet contractInspector()}
  <div class="dx">
    <header class="taskbar">
      <button
        class="xicon switch"
        aria-label={lShown ? "Hide contracts" : "Show contracts"}
        title={lShown ? "Hide contracts" : "Show contracts"}
        aria-pressed={lShown}
        onclick={() => toggleDock("left")}><Icon name="panelLeft" size={18} /></button
      >
      <div class="identity">
        {#if active}
          <h1 title={label(active)}>{label(active)}</h1>
          <button
            class="baraddr"
            aria-label="Copy contract address"
            title={"Copy " + active}
            onclick={() => copy(active)}
            ><span>{short(active)}</span><Icon name="copy" size={14} /></button
          >
        {:else}<h1>Contract explorer</h1>{/if}
      </div>
      <div class="actions">
        {#if s}
          <button
            class="xicon share"
            aria-label="Copy link"
            title="Copy link to this view"
            onclick={share}><Icon name="link" size={16} /></button
          >
          <button
            class="primary compose"
            aria-label="Compose with this"
            onclick={() => {
              sendSource = false;
              composing = true;
              dialog?.showModal();
            }}
          >
            <span>Compose<span class="long">&nbsp;with this</span></span><Icon
              name="external"
              size={15}
            />
          </button>
        {/if}
        <button
          class="xicon switch"
          title={rShown ? "Hide inspector" : "Show inspector"}
          aria-label={rShown ? "Hide inspector" : "Show inspector"}
          aria-pressed={rShown}
          onclick={() => toggleDock("right")}><Icon name="panelRight" size={18} /></button
        >
      </div>
    </header>
    <div
      class="workarea"
      style:grid-template-columns={(left ? lSize : 0) +
        "px minmax(0,1fr) " +
        (right ? rSize : 0) +
        "px"}
    >
      {#if left}{@render library()}{/if}
      <main id="contract-details" aria-busy={loading || loadingContract}>
        {#if loading}<p class="state">Connecting to DCN…</p>
        {:else if problem}
          <section class="panel pad">
            <h2>Explorer unavailable</h2>
            <p>{problem}</p>
            {#if live}<p class="sub">
                Use a contract address deployed on Sepolia. The public node and registry may
                temporarily limit requests.
              </p>{:else}<p class="sub">
                Run the isolated demo in the Studio fork with <code>npm run explorer:demo</code> after
                building, or configure a local Contracts API. No public fallback is used.
              </p>{/if}
            <div class="buttons">
              <button class="tool" onclick={() => void start()}>Retry</button><a
                class="tool"
                href={resolve("/explore?view=graph")}>Reset link</a
              >
            </div>
          </section>
        {:else if loadingContract}<p class="state">Inspecting {short(active)}…</p>
        {:else if s && cfg}
          {@const addr = s.address}
          <nav class="tabrow" aria-label="Contract sections">
            {#each tabs as t, i (t)}
              <button
                aria-current={tab === t ? "page" : undefined}
                onkeydown={moveBetweenSections}
                onclick={() => change(addr, t)}
              >
                <Icon name={tabsIcon[i]} size={14} />
                {live && t === "Simulate" ? "Call" : t}
              </button>
            {/each}
          </nav>
          {#if errors.length || (!live && (idx?.stale || !idx?.complete))}
            <details class="issues">
              <summary>{errors[0] || "Partial network index"}</summary>
              <p>Source and index coverage may be incomplete.</p>
              {#each errors.slice(1) as msg, i (i)}<p>{msg}</p>{/each}
            </details>
          {/if}
          {#if tab === "Overview"}
            <div class="overview" class:withPeek={!closedPeek && !!s.source?.files?.length}>
              <Relations
                {s}
                {chain}
                {label}
                {open}
                index={idx}
                more={() => change(addr, "Connections")}
                showTerm={preview}
              />
              {#if s.source?.files.length}
                {#if closedPeek}
                  <button
                    class="peekback"
                    onclick={() => {
                      closedPeek = false;
                      saveView();
                    }}
                    ><Icon name="code" size={15} /> Show source preview <Icon
                      name="up"
                      size={13}
                    /></button
                  >
                {:else}{#key sourceJump}<SourcePeek
                      {s}
                      {focusTerm}
                      openFile={openSource}
                      collapse={() => {
                        closedPeek = true;
                        saveView();
                      }}
                    />{/key}{/if}
              {/if}
            </div>
          {:else if tab === "Source"}
            <div class="fullcode">
              {#key sourceJump}<CodeView source={s.source} {demo} {copy} {focusTerm} />{/key}
            </div>
          {:else}
            {#key tab}
              <div class="readarea">
                {#if tab === "Interface"}
                  <section class="panel">
                    <div class="pad xrow wrap">
                      <h2>Interface</h2>
                      <div class="buttons">
                        <span class="pill"
                          >{manual
                            ? "Custom · unverified"
                            : !abi.length
                              ? "Unknown"
                              : s.source?.abi?.length
                                ? demo
                                  ? "Local sample"
                                  : "Registry"
                                : "Declared ABI"}</span
                        >{#if abi.length}<button class="tool" onclick={() => copy(pretty(abi))}
                            >Copy ABI</button
                          >{/if}
                      </div>
                    </div>
                    {#each abi as f, rowIndex (rowIndex)}
                      <div class="abirow borderTop">
                        <span class="kind">{f.stateMutability || f.type}</span>
                        <div>
                          <b class="number">{signature(f)}</b>
                          {#if f.outputs?.length}<small
                              >Returns {f.outputs
                                .map((p) => [p.type, p.name].filter(Boolean).join(" "))
                                .join(", ")}</small
                            >{/if}
                        </div>
                        {#if f.type === "function"}<button
                            class="tool"
                            onclick={() => {
                              method = signature(f);
                              change(addr, "Simulate");
                            }}>Try <Icon name="play" size={13} /></button
                          >{/if}
                      </div>
                    {:else}<p class="sub pad">
                        No usable ABI. Paste an interface below or simulate raw calldata.
                      </p>{/each}
                    <details class="pad borderTop">
                      <summary>Inspect ABI JSON</summary>
                      <pre>{pretty(abi)}</pre>
                    </details>
                    <details class="pad borderTop">
                      <summary>Supply a custom ABI</summary>
                      <p class="sub">
                        Only for this selection. Check the code and implementation before trusting
                        the result.
                      </p>
                      <textarea
                        bind:value={abiInput}
                        rows="6"
                        placeholder="Paste an ABI array"
                        aria-label="Custom ABI"
                      ></textarea>
                      <div class="buttons">
                        <button class="tool" onclick={applyAbi}>Use ABI</button><button
                          class="textAction"
                          onclick={() => {
                            manual = null;
                            method = "";
                            abiInput = "";
                            abiError = "";
                          }}>Reset</button
                        >
                      </div>
                      {#if abiError}<p class="warn">{abiError}</p>{/if}
                    </details>
                  </section>
                {:else if tab === "Connections"}
                  <div class="pair">
                    {#if live}
                      <section class="panel pad">
                        <h2>Deployment evidence</h2>
                        <p class="sub">
                          {traceDescription}
                        </p>
                        {#if trace}<TraceView data={trace} {label} {open} />{/if}
                      </section>
                    {:else}
                      {#each ["incoming", "outgoing", "past"] as id (id)}
                        {@const k = id as "incoming" | "outgoing" | "past"}
                        {@const g = s[k]}
                        <section class="panel pad">
                          <h2>
                            {k === "past" ? "Role history" : k === "outgoing" ? "Uses" : "Used by"}
                          </h2>
                          <p class="sub">
                            Registered roles · {g ? "block #" + g.at_block : "unavailable"}
                            {g && !g.complete ? "· partial coverage" : ""}
                          </p>
                          {#each g?.edges || [] as link, rowIndex (rowIndex)}
                            <div class="relrow borderTop">
                              {@render addressLink(k === "incoming" ? link.from : link.to)}
                              <div>
                                <b>{link.role}</b><small
                                  >{link.source} · #{link.block_number}
                                  {link.end_block != null
                                    ? "→ #" + link.end_block
                                    : "→ active"}</small
                                >
                              </div>
                            </div>
                          {:else}<p class="sub">No registered links in this sample.</p>{/each}
                          {#if g?.next_cursor}<button
                              class="tool"
                              disabled={busyGraph}
                              onclick={() => moreGraph(k)}>Load more</button
                            >{:else if g?.truncated}<span class="warn">Truncated</span>{/if}
                        </section>
                      {/each}{/if}
                    <section class="panel pad">
                      <h2>Discovered candidates</h2>
                      <p class="sub">
                        Evidence of a possible link. Check Activity for actual calls.
                      </p>
                      {#each s.discovery?.findings || [] as f, rowIndex (rowIndex)}
                        <div class="relrow borderTop">
                          {#if f.contract === false}<span class="number" title={f.address}
                              >{short(f.address)} · no code</span
                            >{:else}{@render addressLink(f.address)}{/if}
                          <div><b>{f.source}</b><small>{f.evidence}</small></div>
                        </div>
                      {:else}<p class="sub">No candidates returned.</p>{/each}
                      {#if s.discovery?.truncated}<span class="warn">Truncated</span>{/if}
                      {#if s.discovery}<details>
                          <summary
                            >Bytecode evidence · {s.discovery.dynamic_sites.length} dynamic sites</summary
                          >
                          <pre>{pretty(s.discovery)}</pre>
                        </details>{/if}
                    </section>
                  </div>
                {:else if tab === "Activity"}
                  <div class="pair history">
                    <section class="panel">
                      <div class="pad">
                        <h2>
                          {live
                            ? archived
                              ? "Archived deployment"
                              : "Deployment"
                            : "Transactions"}
                        </h2>
                        {#if live}<p class="sub">
                            Only the creation transaction is shown. No global Sepolia index.
                          </p>{:else}<p class="sub">
                            {events.length} loaded · incoming and outgoing calls
                          </p>
                          {#if !s.received?.complete || !s.sent?.complete || s.received?.truncated || s.sent?.truncated}<span
                              class="warn">Partial sample</span
                            >{/if}{/if}
                      </div>
                      {#each events as t (t.tx_hash)}{@render activity(t)}{:else}<p class="pad sub">
                          No observed calls in this range.
                        </p>{/each}
                      {#if s.received?.next_cursor || s.sent?.next_cursor}<button
                          class="tool"
                          disabled={moreBusy}
                          onclick={moreEvents}>Load more</button
                        >{/if}
                      {#if moreError}<p class="pad warn">{moreError}</p>{/if}
                    </section>
                    <section class="panel pad">
                      <h2>Execution trace</h2>
                      {#if live}<p class="sub">
                          {traceDescription}
                        </p>{:else}<form
                          class="buttons traceFind"
                          onsubmit={(e) => {
                            e.preventDefault();
                            void inspect(tx);
                          }}
                        >
                          <input
                            placeholder="Transaction hash"
                            aria-label="Transaction hash"
                            bind:value={tx}
                          /><button type="submit" class="tool">Inspect</button>
                        </form>{/if}
                      {#if tracing}<p>Fetching execution…</p>{:else if traceError}<p class="warn">
                          {traceError}
                        </p>{:else if trace}
                        {#if !trace.frames?.some((f) => same(f.from, addr) || same(f.to, addr))}<p
                            class="warn"
                          >
                            The selected address does not appear in these call frames.
                          </p>{/if}
                        {#key trace.tx_hash}<TraceView data={trace} {label} {open} />{/key}
                      {:else}<p class="sub">Select a transaction to review its call tree.</p>{/if}
                    </section>
                  </div>
                {:else}
                  {#key addr + callJump}<Simulate
                      onMethod={(value) => (currentMethod = value)}
                      {live}
                      {chain}
                      address={addr}
                      {abi}
                      initial={method}
                      {demo}
                      {label}
                      {open}
                    />{/key}
                {/if}
              </div>
            {/key}
          {/if}
        {:else}
          <section class="start">
            <Icon name="branch" size={24} />
            <h2>Open a contract</h2>
            <p>
              {live
                ? "Enter a Sepolia address to inspect its code and calls."
                : "Search by contract name or address."}
            </p>
            <button class="tool" onclick={findContract}
              ><Icon name="search" size={14} />Find a contract</button
            >
          </section>
        {/if}
      </main>
      {#if right}{@render inspector()}{/if}
    </div>
    <footer class="statusline">
      <span class="network" title={"Chain ID " + chain}
        ><i class:warn={!cfg || (!live && !idx?.complete)}></i>{scopeName}</span
      >
      {#if inspectedAt !== undefined && inspectedAt !== null}<span
          class="number"
          title={live ? "Finalized block" : "Current snapshot"}>#{inspectedAt}</span
        >{/if}
      <button
        class="xicon"
        aria-label="Refresh network"
        title="Refresh network"
        disabled={loading}
        onclick={() => void start()}><Icon name="refresh" size={13} /></button
      >
      <span class="statusInfo"
        >{#if live}Finalized · PublicNode · Sourcify{s?.execution?.trace_provider === "dRPC"
            ? " · dRPC trace"
            : ""}{:else if idx}{idx.transactions} transactions · {idx.gap_count}
          gaps{:else}Index unavailable{/if}</span
      >
      <span class="routeinfo">{live ? "Read only" : demo ? "Private demo" : "DCN Contracts"}</span>
    </footer>
    <dialog
      class="floating"
      class:fromRight={floating === "right"}
      aria-label={floating === "left" ? "Contract directory" : "Contract inspector"}
      bind:this={sidebar}
      onclose={() => {
        if (!sidebar?.open) floating = null;
      }}
    >
      {#if floating === "left"}{@render library()}{:else if floating === "right"}{@render inspector()}{/if}
      {#if notice && floating}<div class="flash" role="status">{notice}</div>{/if}
    </dialog>
    <dialog
      class="composer"
      onclose={() => (composing = false)}
      bind:this={dialog}
      aria-labelledby="composer-title"
    >
      {#if s}
        <div class="xrow">
          <h2 id="composer-title">Compose with this</h2>
          <button class="xicon" aria-label="Close composer" onclick={() => dialog?.close()}
            ><Icon name="close" /></button
          >
        </div>
        <div class="buttons target">
          <Mark value={active} focus /><b>{label(active)}</b><span class="number"
            >{short(active)}</span
          >
        </div>
        <p class="sub">
          Give your agent the interface, connected contracts and available call evidence. Review the
          export before sharing.
        </p>
        {#if demo}<p class="hint">
            Local demo · This address exists only until the network restarts.
          </p>{/if}
        <label class="brief"
          >Creative brief
          <textarea
            aria-label="Creative brief"
            rows="2"
            bind:value={brief}
            placeholder="What would you like to compose?"
          ></textarea>
        </label>
        {#if s.source?.files.length}
          <label class="buttons include"
            ><input type="checkbox" bind:checked={sendSource} /> Include {s.source.files.length} source
            {s.source.files.length === 1 ? "file" : "files"} ({sourceText.toLowerCase()})</label
          >
        {/if}
        {#if context}
          <textarea
            aria-label="Composition context"
            readonly
            rows="7"
            value={context?.instructions || ""}
          ></textarea>
          <div class="buttons wrap">
            <button class="primary" onclick={() => copy(context!.instructions)}
              ><Icon name="copy" />Copy prompt</button
            >
            <button class="tool" onclick={() => saveText(active + ".md", context!.instructions)}
              >Markdown ↓</button
            >
            <button
              class="tool"
              onclick={() =>
                saveText(active + ".json", pretty(context!.metadata), "application/json")}
              >JSON ↓</button
            >
          </div>
        {/if}
      {/if}
      {#if notice && composing}<span role="status" class="sub">{notice}</span>{/if}
    </dialog>
    {#if notice && !floating && !composing}<div class="flash" role="status">{notice}</div>{/if}
  </div>
{/snippet}

<div class="studioFrame">
  <SiteNav explorer {live} />
  {#if cfg?.demand}
    <DemandExplorer />
  {:else}
    {@render contractInspector()}
  {/if}
</div>
