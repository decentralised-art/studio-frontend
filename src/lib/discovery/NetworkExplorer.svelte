<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- route() extends resolve('/'), and the activity adapter constructs base-prefixed first-party URLs. */
  import { SvelteURLSearchParams } from "svelte/reactivity";
  import { onMount } from "svelte";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import Icon from "$lib/explorer/Icon.svelte";
  import Mark from "$lib/explorer/Mark.svelte";
  import { copyText, short, valid } from "$lib/explorer/model";
  import type { WorldCatalogue } from "$lib/worlds/catalogue";
  import { contractHref, loadActivity, SEPOLIA_CANON, type ActivityFeed } from "./activity";
  import {
    accountsFor,
    discover,
    matches,
    readList,
    toggleList,
    type Account,
    type Work,
  } from "./network";
  import WorldPrint from "./WorldPrint.svelte";
  import "./network.css";

  let {
    catalogue,
    live,
    demo,
    hasPT,
    localOnly,
  }: {
    catalogue: WorldCatalogue;
    live: boolean;
    demo: boolean;
    hasPT: boolean;
    localOnly: boolean;
  } = $props();
  const views = [
    ["", "Discover", "compass"],
    ["following", "Following", "people"],
    ["saved", "Saved", "bookmark"],
    ["accounts", "Accounts", "network"],
  ];
  const kinds = [
    ["", "All"],
    ["worlds", "Worlds"],
    ["pt", "Performative transactions"],
    ["contract", "Contracts"],
  ];
  const home = $derived(resolve("/"));
  const graph = $derived(
    live ? contractHref(11155111, SEPOLIA_CANON) : resolve("/explore") + "?view=graph",
  );
  const area = $derived(page.url.searchParams.get("feed") || "");
  const view = $derived(views.find(([key]) => key === area) || views[0]);
  const by = $derived(page.url.searchParams.get("by") || "");
  const kind = $derived(
    kinds.find(([key]) => key === page.url.searchParams.get("kind"))?.[0] || "",
  );
  let query = $state("");
  let field: HTMLInputElement;
  let activity = $state.raw<ActivityFeed>({ items: [], issues: [], demo: false, live: false });
  let loading = $state(true);
  let pulling: AbortController | undefined;
  let following = $state<string[]>([]);
  let favorites = $state<string[]>([]);
  let stars = $state<string[]>([]);
  let layout = $state<string | null>(null);
  const gallery = $derived(layout ? layout === "gallery" : kind === "worlds");
  let notice = $state("");
  let clear: ReturnType<typeof setTimeout>;
  const items = $derived(discover(catalogue.worlds, activity.items, hasPT));
  const accounts = $derived(accountsFor(items));
  const selected = $derived(accounts.find((a) => a.id === by));
  const search = $derived(query.trim().toLowerCase());
  const scope = $derived(
    items.filter((w) => {
      if (by && w.account?.id !== by) return false;
      if (area === "following" && (!w.account || !following.includes(w.account.id))) return false;
      if (area === "saved" && !saved(w)) return false;
      return !search || matches(w, search);
    }),
  );
  const visible = $derived(scope.filter((w) => !kind || w.kind === kind));
  const directory = $derived(accounts.filter((a) => scope.some((w) => w.account?.id === a.id)));
  const connections = $derived(items.filter((w) => w.links.length > 0));
  const starKey = $derived("dcn.explorer.saved." + activity.chainId);
  const localPT = $derived(live && page.url.origin === "http://127.0.0.1:5198");
  const other = $derived(demo && page.url.origin === "http://127.0.0.1:5197");
  const network = $derived(live ? "Sepolia" : demo ? "Local demo" : "DCN");
  const followKey = "dcn.social.following.1";
  const saveKey = "dcn.social.saved.1";
  const viewKey = "dcn-worlds-view";

  function route(feed = "", category = "", profile = "") {
    const q = new SvelteURLSearchParams();
    if (feed) q.set("feed", feed);
    if (category) q.set("kind", category);
    if (profile) q.set("by", profile);
    return home + (q.size ? "?" + q : "");
  }
  function flash(s: string) {
    clearTimeout(clear);
    notice = s;
    clear = setTimeout(() => (notice = ""), 2600);
  }
  function sync() {
    following = readList(followKey);
    favorites = readList(saveKey);
    stars = activity.chainId ? readList(starKey).map((a) => a.toLowerCase()) : [];
    try {
      layout = localStorage.getItem(viewKey);
    } catch {
      layout = null;
    }
  }
  function toggleView(next: boolean) {
    layout = next ? "gallery" : "stream";
    try {
      localStorage.setItem(viewKey, layout);
    } catch {
      flash("Layout preference is temporary.");
    }
  }
  function saved(w: Work) {
    return w.kind === "contract" ? stars.includes(w.item?.address || "") : favorites.includes(w.id);
  }
  function save(work: Work) {
    try {
      if (work.kind === "contract" && work.item?.address)
        stars = toggleList(starKey, work.item.address);
      else favorites = toggleList(saveKey, work.id);
      flash(saved(work) ? "Saved in this browser" : "Removed from saved");
    } catch {
      flash("Could not save this work in your browser.");
    }
  }
  function follow(account: Account) {
    try {
      following = toggleList(followKey, account.id);
      flash(
        following.includes(account.id)
          ? "Following in this browser"
          : "Unfollowed " + account.label,
      );
    } catch {
      flash("Could not update local follows.");
    }
  }
  async function share(w: Work) {
    try {
      await copyText(new URL(w.href, page.url).href);
      flash("Link copied");
    } catch {
      flash("Clipboard unavailable");
    }
  }
  async function refresh() {
    pulling?.abort();
    const job = (pulling = new AbortController());
    loading = true;
    try {
      const data = await loadActivity(job.signal);
      if (job.signal.aborted) return;
      activity = data;
      sync();
    } catch {
      if (!job.signal.aborted) flash("Could not refresh the network.");
    } finally {
      if (!job.signal.aborted) loading = false;
    }
  }
  function shortcuts(e: KeyboardEvent) {
    if (
      e.key !== "/" ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      document.querySelector("dialog[open]") ||
      (e.target instanceof HTMLElement &&
        e.target.closest("input,textarea,select,[contenteditable]"))
    )
      return;
    e.preventDefault();
    field?.focus();
  }
  onMount(() => {
    sync();
    void refresh();
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("keydown", shortcuts);
    return () => {
      pulling?.abort();
      clearTimeout(clear);
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("keydown", shortcuts);
    };
  });
</script>

{#snippet avatar(a: Account, size = 36)}
  <span
    class="avatar"
    class:house={a.id === "dcn"}
    style:width={size + "px"}
    style:height={size + "px"}
    aria-hidden="true"
  >
    {#if a.id === "dcn"}<b style:font-size={size * 0.55 + "px"}>d.</b>{:else}<Mark
        value={a.identity || a.id}
        size={Math.round(size * 0.54)}
      />{/if}
  </span>
{/snippet}
{#snippet followButton(a: Account, small = false)}
  {@const on = following.includes(a.id)}
  <button
    class="follow"
    class:small
    class:on
    aria-label={(on ? "Unfollow " : "Follow ") + a.label}
    aria-pressed={on}
    title={(on ? "Unfollow " : "Follow ") + a.label + " in this browser"}
    onclick={() => follow(a)}
  >
    <Icon name={on ? "check" : "plus"} size={small ? 16 : 14} />{#if !small}{on
        ? "Following"
        : "Follow"}{/if}
  </button>
{/snippet}
{#snippet accountRow(a: (typeof accounts)[number], small = false)}
  <div class="accountRow">
    <a href={route("", "", a.id)} title={a.identity || a.label} onclick={() => (query = "")}>
      {@render avatar(a, small ? 36 : 44)}
      <span class="accountInfo"
        ><b>{a.label}</b><small
          >{Array.from(a.roles).join(" · ")}{#if !small}
            · {a.total} {a.total === 1 ? "work" : "works"}{/if}</small
        ></span
      >
    </a>
    {@render followButton(a, small)}
  </div>
{/snippet}
{#snippet attribution(work: Work)}
  {@const a = work.account}
  <div class="author">
    {#if a}
      <a href={route("", "", a.id)} title={a.identity || a.label} onclick={() => (query = "")}>
        {@render avatar(a)}
        <span class="accountInfo">
          <b>{a.label}</b>
          <small>{a.role + (work.kind !== "worlds" ? " · " + network : "")}</small>
        </span>
      </a>
    {:else}
      <span class="avatar"><Mark value={work.item?.address || work.id} /></span>
      <span class="accountInfo"
        ><b>{work.kind === "worlds" ? "World" : "Contract"}</b><small>{network}</small></span
      >
    {/if}
    {#if a && !by}<div class="inlineFollow">{@render followButton(a, true)}</div>{/if}
    <span class={"workType " + work.kind}
      ><Icon name={work.world ? "world" : work.kind === "pt" ? "compose" : "code"} size={15} />
      {work.world ? "World" : work.kind === "pt" ? "PT" : "Contract"}
    </span>
  </div>
{/snippet}
{#snippet actions(w: Work)}
  <div class="actions">
    {#if w.world}
      {@const world = w.world}
      <button onclick={() => catalogue.open(world)}
        ><Icon name="expand" size={16} /> Enter world</button
      >
      {#if catalogue.canManage(world)}
        <a
          data-sveltekit-reload
          href={resolve("/worlds/[slug]", { slug: world.slug }) + "?manage=1"}>Manage</a
        >
      {/if}
    {:else if w.kind === "contract"}
      <a data-sveltekit-reload href={w.href.replace("tab=overview", "tab=connections")}
        ><Icon name="branch" size={16} /> Connections</a
      >
      <a data-sveltekit-reload href={w.href + "&compose=1"}
        ><Icon name="compose" size={16} /> Compose<span class="qualifier"> with this</span></a
      >
    {:else}
      <a data-sveltekit-reload href={w.href}><Icon name="external" size={16} /> Open in PT Studio</a
      >
    {/if}
    <span class="spacer"></span>
    <button
      class="icon"
      aria-label={"Copy link to " + w.name}
      title="Copy link"
      onclick={() => share(w)}><Icon name="link" size={17} /></button
    >
    <button
      class="icon"
      aria-label={(saved(w) ? "Unsave " : "Save ") + w.name}
      aria-pressed={saved(w)}
      title={saved(w) ? "Remove from saved" : "Save in this browser"}
      onclick={() => save(w)}><Icon name="bookmark" size={18} /></button
    >
  </div>
{/snippet}
{#snippet post(w: Work)}
  <article class="post" aria-label={w.name}>
    {@render attribution(w)}
    {#if w.world}
      {@const world = w.world}
      <button class="artwork" onclick={() => catalogue.open(world)} aria-label={"Open " + w.name}>
        <WorldPrint id={world.id} preview={catalogue.preview(world)} />
        <span class="caption"
          ><strong>{w.name}</strong><span class="enter"><Icon name="external" size={24} /></span
          ></span
        >
      </button>
      <p class="description">{w.detail}</p>
    {:else if w.item}
      {@const item = w.item}
      <a class="chainTitle" data-sveltekit-reload href={w.href}>
        <span class={"stampBox " + w.kind}
          >{#if w.kind === "pt"}<Icon name="compose" size={28} />{:else}<Mark
              value={item.address || w.id}
              size={27}
            />{/if}</span
        >
        <span>
          <strong>{w.name}</strong>
          <small
            >{#if w.kind === "pt"}{item.type} · Performative transaction{:else}{short(
                item.address,
              )}{#if live && item.verified}
                · Exact match{/if}{/if}</small
          >
        </span>
        <Icon name="external" size={20} />
      </a>
      {#if w.detail}<p class="description">{w.detail}</p>{/if}
    {/if}
    {#if w.links.length}
      <div class="relations">
        <span>{w.world ? "Accepts" : w.kind === "pt" ? "Uses" : "Linked to"}</span>
        {#each w.links as link (link.href)}
          <a data-sveltekit-reload title={link.role} href={link.href}
            ><Mark value={link.address || link.name} size={14} />{link.name}</a
          >
        {/each}
      </div>
    {/if}
    {@render actions(w)}
  </article>
{/snippet}

<main class="networkHome" id="network">
  <aside class="navRail">
    <nav aria-label="Browse network">
      {#each views as [key, title, icon] (key)}
        <a
          href={route(key)}
          aria-current={view[0] === key && !by ? "page" : undefined}
          onclick={() => (query = "")}><Icon name={icon} size={19} />{title}</a
        >
      {/each}
    </nav>
    <div class="tools">
      <h2>Explore & build</h2>
      <a data-sveltekit-reload href={graph}><Icon name="branch" size={18} />Contract graph</a>
      {#if hasPT}<a data-sveltekit-reload href={resolve("/studio")}
          ><Icon name="compose" size={18} />PT Studio</a
        >{/if}
      {#if !localOnly}<a data-sveltekit-reload href={resolve("/worlds/upload")}
          ><Icon name="plus" size={18} />Publish a world</a
        >{/if}
      <a data-sveltekit-reload href={resolve("/api-reference")}
        ><Icon name="code" size={18} />API reference</a
      >
      <a data-sveltekit-reload href={resolve("/mcp")}
        ><Icon name="layers" size={18} />MCP for agents</a
      >
    </div>
    <div class="networkInfo">
      <b><i></i>{network}</b>
      <p>
        {live
          ? "Read-only · Afterimage II"
          : demo
            ? "Isolated EVM & local worlds"
            : "Public network"}
      </p>
      {#if localPT}<a data-sveltekit-reload href="http://127.0.0.1:5197/"
          >Open local demo <Icon name="external" size={14} /></a
        >
      {:else if other}<a data-sveltekit-reload href="http://127.0.0.1:5198/"
          >Explore Sepolia <Icon name="external" size={14} /></a
        >{/if}
    </div>
  </aside>

  <div class="center">
    <div class="topbar">
      <h1>{by ? "Account" : view[1]}</h1>
      <label class="find"
        ><Icon name="search" size={19} />
        <input
          bind:this={field}
          type="search"
          aria-label="Search network"
          bind:value={query}
          maxlength={160}
          placeholder="Search works, accounts, addresses…"
        />
        {#if !query}<kbd>/</kbd>{/if}
      </label>
      <button
        class="icon"
        aria-label="Refresh activity"
        title="Refresh activity"
        disabled={loading}
        onclick={refresh}><Icon name="refresh" size={18} /></button
      >
    </div>
    {#if by}
      <div class="profile">
        {#if selected}
          {@render accountRow(selected)}
          {#if selected.identity}<code>{selected.identity}</code>{/if}
        {:else if !loading && !catalogue.loading}This account is outside the current selection.{/if}
        <a onclick={() => (query = "")} href={home}
          ><Icon name="left" size={15} /> Back to Discover</a
        >
      </div>
    {:else if area === "following" || area === "saved"}
      <p class="hint">
        {area === "saved" ? "Saved works" : "Works by accounts you follow"} in this browser, from the
        current selection.
      </p>
    {/if}

    {#if area !== "accounts"}
      <div class="filters">
        <nav aria-label="Work type">
          {#each kinds as [key, title] (key)}
            <a
              href={route(view[0], key, by)}
              aria-current={kind === key ? "page" : undefined}
              aria-label={title}
            >
              {#if key === "pt"}<span class="wideName">{title}</span><span class="shortName"
                  >PTs</span
                >{:else}{title}{/if}
            </a>
          {/each}
        </nav>
        <div class="views">
          <button
            class="icon"
            aria-pressed={gallery}
            aria-label="Gallery"
            title="Gallery"
            onclick={() => toggleView(true)}><Icon name="grid" size={16} /></button
          >
          <button
            class="icon"
            aria-pressed={!gallery}
            aria-label="One by one"
            title="One by one"
            onclick={() => toggleView(false)}><Icon name="stream" size={16} /></button
          >
        </div>
      </div>
    {/if}

    {#if valid(search) && activity.chainId}
      <a class="lookup" data-sveltekit-reload href={contractHref(activity.chainId, search)}
        >Inspect {short(search)} on {network} <Icon name="external" /></a
      >
    {/if}
    {#if activity.issues.length && kind !== "worlds"}
      <div class="warning">
        {activity.issues.join(" ")} <button onclick={refresh} disabled={loading}>Retry</button>
      </div>
    {/if}
    {#if catalogue.error && (!kind || kind === "worlds")}
      <div class="warning">
        Published worlds unavailable. <button onclick={catalogue.loadMore}>Retry</button>
      </div>
    {/if}
    {#if search}<p class="hint" aria-live="polite">
        {area === "accounts" ? directory.length : visible.length} found in this selection
      </p>{/if}
    {#if area === "accounts"}
      <div class="directory">
        <p class="hint">
          Publishers, owners and deploying addresses in this selection. Follows stay in this
          browser.
        </p>
        {#each directory as a (a.id)}{@render accountRow(a)}{:else}{#if !loading}<p>
              No matching accounts.
            </p>{/if}{/each}
      </div>
    {:else}
      <section
        class="posts"
        class:gridMode={gallery}
        aria-label={kind === "worlds" ? "Worlds" : "Network works"}
      >
        {#each visible as work (work.id)}
          {@render post(work)}
        {:else}
          {#if !loading && !catalogue.loading}
            <div class="empty">
              <Icon name={view[2]} size={28} />
              {#if !hasPT && kind === "pt"}
                <h2>PT Studio is outside this network</h2>
                {#if localPT}<a data-sveltekit-reload href="http://127.0.0.1:5197/?kind=pt"
                    >Browse local PTs <Icon name="external" size={15} /></a
                  >{/if}
              {:else if area === "following" && !following.length}
                <h2>Follow your first account</h2>
                <a href={route("accounts")} onclick={() => (query = "")}
                  >Browse accounts <Icon name="arrow" size={16} /></a
                >
              {:else if area === "saved" && !search && !kind}
                <h2>No saved works in this selection</h2>
                <p>Use the bookmark on a work to save it here.</p>
              {:else}
                <h2>No matches in this selection</h2>
                <a href={home} onclick={() => (query = "")}>Show all works</a>
              {/if}
            </div>
          {/if}
        {/each}
      </section>
      {#if catalogue.hasMore && !catalogue.loading && (!kind || kind === "worlds")}
        <button class="loadNext" onclick={catalogue.loadMore}
          >Load more worlds <Icon name="chevron" /></button
        >
      {/if}
    {/if}
    {#if loading || catalogue.loading}<p class="hint" role="status">Reading {network}…</p>
    {:else if area !== "accounts" && visible.length}
      <div class="end">
        <p>
          {live
            ? "This selection follows Afterimage II and its related contracts on Sepolia."
            : "Showing a selection of worlds and indexed works."}
        </p>
        <a data-sveltekit-reload href={graph}
          >Explore the contract graph <Icon name="external" size={15} /></a
        >
      </div>
    {/if}
    <div class="mobileTools">
      <span>{network}</span>
      <a data-sveltekit-reload href={resolve("/api-reference")}>API reference</a>
      <a data-sveltekit-reload href={graph}>Contract graph</a>
      {#if !localOnly}<a data-sveltekit-reload href={resolve("/worlds/upload")}>Publish a world</a
        >{/if}
      {#if other}<a data-sveltekit-reload href="http://127.0.0.1:5198/">Sepolia</a>{/if}
      {#if localPT}<a data-sveltekit-reload href="http://127.0.0.1:5197/">Local demo</a>{/if}
    </div>
  </div>

  <aside class="sideRail">
    {#if accounts.length && area !== "accounts"}
      <section>
        <div class="railTitle">
          <h2>Accounts</h2>
          <a href={route("accounts")} onclick={() => (query = "")}
            >View all <Icon name="arrow" size={15} /></a
          >
        </div>
        {#each accounts.slice(0, 4) as a (a.id)}
          {@render accountRow(a, true)}
        {/each}
      </section>
    {/if}
    {#if connections.length}
      <section class="thread">
        <div class="railTitle">
          <h2>Connections</h2>
          <a href={graph} data-sveltekit-reload>Graph <Icon name="external" size={15} /></a>
        </div>
        {#each connections.slice(0, 2) as w (w.id)}
          <div class="tree">
            {#if w.world}
              {@const world = w.world}
              <button onclick={() => catalogue.open(world)}><Icon name="world" />{w.name}</button>
            {:else}
              <a data-sveltekit-reload href={w.href}
                ><Mark value={w.item?.address || w.name} size={17} />{w.name}</a
              >
            {/if}
            {#each w.links.slice(0, 3) as l (l.href)}
              <a data-sveltekit-reload class="leaf" href={l.href} title={l.role}
                ><Mark value={l.address || l.name} size={14} /><span>{l.name}</span><small
                  >{l.role}</small
                ></a
              >
            {/each}
          </div>
        {/each}
      </section>
    {/if}
    <p class="privacy">Follows and saves stay in this browser.</p>
  </aside>
  <div class="notice" role="status">{notice}</div>
</main>
