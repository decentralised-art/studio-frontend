<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- route() extends resolve('/'), and the activity adapter constructs base-prefixed first-party URLs. */
  import { SvelteURLSearchParams } from "svelte/reactivity";
  import { onMount } from "svelte";
  import { getToken, setToken } from "$lib/auth/session";
  import { logout } from "$lib/auth/api";
  import {
    loadProfiles,
    emptyProfiles,
    bindProfiles,
    profileFor,
    setFollowing,
    type Profile,
  } from "./profiles";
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
    demoLogin,
    publisher,
    live,
    demo,
    hasPT,
    localOnly,
  }: {
    catalogue: WorldCatalogue;
    demoLogin: boolean;
    publisher: string;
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
    ["contract", "Smart contracts"],
  ];
  const home = $derived(resolve("/"));
  const graph = $derived(
    live ? contractHref(11155111, SEPOLIA_CANON) : resolve("/explore") + "?view=graph",
  );
  const area = $derived(page.url.searchParams.get("feed") || "");
  const view = $derived(views.find(([key]) => key === area) || views[0]);
  const by = $derived(page.url.searchParams.get("by") || "");
  // Old shared PT filters now open the smart contracts collection.
  const kind = $derived(
    page.url.searchParams.get("kind") === "pt"
      ? "contract"
      : kinds.find(([key]) => key === page.url.searchParams.get("kind"))?.[0] || "",
  );
  const socialEnabled = $derived(!localOnly || demoLogin);
  let query = $state("");
  let field: HTMLInputElement;
  let activity = $state.raw<ActivityFeed>({ items: [], issues: [], demo: false, live: false });
  let loading = $state(true);
  let pulling: AbortController | undefined;
  let profiles = $state.raw(emptyProfiles());
  let loadingProfiles = $state(false);
  let profileJob: AbortController | undefined;
  let mutation: AbortController | undefined;
  let signingIn = $state(false);
  let writing = $state("");
  let loginPrompt: HTMLDialogElement;
  let intent = $state("");
  let loginError = $state("");
  const profileKey = (identity: string) => "user:" + identity;
  const fullProfile = (p: Profile) => resolve("/u/[id]", { id: p.id });
  const isPublisher = (a: Account) =>
    a.id === "dcn" || Boolean(publisher && a.identity === publisher);
  const follows = (a?: Account) => {
    const p = profileFor(a, profiles);
    return p && profiles.following.includes(p.id);
  };
  let favorites = $state<string[]>([]);
  let stars = $state<string[]>([]);
  let layout = $state<string | null>(null);
  const gallery = $derived(layout ? layout === "gallery" : kind === "worlds");
  let notice = $state("");
  let clear: ReturnType<typeof setTimeout>;
  const raw = $derived(discover(catalogue.worlds, activity.items, hasPT, demo));
  const items = $derived(
    bindProfiles(
      raw.map((w) =>
        demoLogin && publisher && w.world?.source === "first-party" && w.account
          ? { ...w, account: { ...w.account, identity: publisher } }
          : w,
      ),
      profiles,
    ),
  );
  const accounts = $derived.by(() => {
    const rows = accountsFor(items);
    const known = new Set(rows.map((a) => a.id));
    for (const p of profiles.users) {
      if (!known.has(profileKey(p.id)))
        rows.push({
          id: profileKey(p.id),
          label: p.label,
          identity: p.id,
          role: "Services profile",
          roles: new Set(["Services profile"]),
          total: 0,
        });
    }
    return rows;
  });
  const selected = $derived(
    accounts.find((a) => a.id === by) ||
      accounts.find(
        (a) =>
          (by === "dcn" && isPublisher(a)) ||
          (a.identity &&
            raw.some((w) => w.account?.id === by && w.account?.identity === a.identity)),
      ),
  );
  const search = $derived(query.trim().toLowerCase());
  const scope = $derived(
    items.filter((w) => {
      if (by && w.account?.id !== (selected?.id || by)) return false;
      if (area === "following" && !follows(w.account)) return false;
      if (area === "saved" && !saved(w)) return false;
      return !search || matches(w, search);
    }),
  );
  const visible = $derived(scope.filter((w) => !kind || w.kind === kind));
  const directory = $derived(
    accounts.filter(
      (a) =>
        !search ||
        [a.label, a.identity, a.role].join(" ").toLowerCase().includes(search) ||
        scope.some((w) => w.account?.id === a.id),
    ),
  );
  const suggestions = $derived(
    accounts
      .filter((a) => !profiles.viewer || profileFor(a, profiles)?.id !== profiles.viewer.id)
      .slice(0, 4),
  );
  const connections = $derived(items.filter((w) => w.links.length > 0));
  const starKey = $derived("dcn.explorer.saved." + activity.chainId);
  const localPT = $derived(live && page.url.origin === "http://127.0.0.1:5198");
  const other = $derived(demo && page.url.origin === "http://127.0.0.1:5197");
  const network = $derived(live ? "Sepolia" : demo ? "Local demo" : "DCN");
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
    return w.item?.kind === "contract"
      ? stars.includes(w.item?.address || "") || Boolean(w.pt && favorites.includes(w.pt.id))
      : favorites.includes(w.id);
  }
  function save(work: Work) {
    try {
      if (work.item?.kind === "contract" && work.item.address) {
        const legacySaved = work.pt && favorites.includes(work.pt.id);
        if (legacySaved && work.pt) favorites = toggleList(saveKey, work.pt.id);
        if (!legacySaved || stars.includes(work.item.address))
          stars = toggleList(starKey, work.item.address);
      } else favorites = toggleList(saveKey, work.id);
      flash(saved(work) ? "Saved in this browser" : "Removed from saved");
    } catch {
      flash("Could not save this work in your browser.");
    }
  }
  async function readProfiles() {
    if (!socialEnabled || writing) return;
    profileJob?.abort();
    const job = (profileJob = new AbortController());
    loadingProfiles = true;
    try {
      const hints = raw.map((w) => w.account?.identity || "");
      const data = await loadProfiles(job.signal, [publisher, ...hints]);
      if (!job.signal.aborted) profiles = data;
    } catch {
      if (!job.signal.aborted)
        profiles = { ...emptyProfiles(), issues: ["Unable to load profiles."] };
    } finally {
      if (!job.signal.aborted) loadingProfiles = false;
    }
  }
  function authChanged() {
    mutation?.abort();
    writing = "";
    profiles = emptyProfiles();
    void readProfiles();
  }
  function changedTab(e: StorageEvent) {
    if (e.key === null || e.key === "hypermusic_token") authChanged();
    sync();
  }
  function returning(e: PageTransitionEvent) {
    sync();
    if (e.persisted) authChanged();
  }
  async function demoSignIn() {
    if (!demoLogin || signingIn || getToken()) return;
    loginError = "";
    signingIn = true;
    try {
      const response = await fetch("/services/auth/demo-login", {
        method: "POST",
        mode: "same-origin",
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
        headers: { "X-DCN-Demo": "reader", "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw Error();
      const session = await response.json();
      if (typeof session.token !== "string" || !session.token || getToken()) throw Error();
      setToken(session.token);
      loginPrompt?.close();
      flash("Signed in to local Services");
    } catch {
      loginError = "Demo sign-in failed. Check local Services and retry.";
      flash(loginError);
    } finally {
      signingIn = false;
    }
  }
  async function follow(p: Profile) {
    if (writing || loadingProfiles) return;
    if (!profiles.viewer) {
      intent = p.label;
      loginError = "";
      loginPrompt.showModal();
      return;
    }
    if (!profiles.canFollow || p.id === profiles.viewer.id) return;
    const job = (mutation = new AbortController());
    writing = p.id;
    const next = !profiles.following.includes(p.id);
    try {
      const data = await setFollowing(profiles, p.id, next, job.signal);
      if (job.signal.aborted) return;
      profiles = data;
      flash((next ? "Following " : "Unfollowed ") + p.label);
    } catch (e) {
      if (!job.signal.aborted)
        flash(e instanceof Error ? e.message : "Could not change your follows.");
    } finally {
      if (!job.signal.aborted) writing = "";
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
      void readProfiles();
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
    window.addEventListener("auth:change", authChanged);
    window.addEventListener("storage", changedTab);
    window.addEventListener("pageshow", returning);
    window.addEventListener("keydown", shortcuts);
    return () => {
      pulling?.abort();
      clearTimeout(clear);
      profileJob?.abort();
      mutation?.abort();
      window.removeEventListener("auth:change", authChanged);
      window.removeEventListener("storage", changedTab);
      window.removeEventListener("pageshow", returning);
      window.removeEventListener("keydown", shortcuts);
    };
  });
</script>

{#snippet avatar(a: Account, size = 36)}
  {@const avatarUrl = profileFor(a, profiles)?.avatar}
  <span
    class="avatar"
    class:house={isPublisher(a)}
    style:width={size + "px"}
    style:height={size + "px"}
    aria-hidden="true"
  >
    {#if avatarUrl}<img src={avatarUrl} alt="" />{:else if isPublisher(a)}<b
        style:font-size={size * 0.55 + "px"}>d.</b
      >{:else}<Mark value={a.identity || a.id} size={Math.round(size * 0.54)} />{/if}
  </span>
{/snippet}
{#snippet followButton(a: Account, small = false)}
  {@const p = profileFor(a, profiles)}
  {#if p && p.id !== profiles.viewer?.id && socialEnabled}
    {@const on = profiles.following.includes(p.id)}
    {@const text = (on ? "Unfollow " : "Follow ") + p.label}
    <button
      class="follow"
      class:small
      class:on
      aria-label={text}
      aria-pressed={on}
      disabled={loadingProfiles ||
        Boolean(writing) ||
        (Boolean(profiles.viewer) && !profiles.canFollow)}
      title={profiles.viewer ? text : "Sign in to follow " + p.label}
      onclick={() => follow(p)}
    >
      <Icon name={writing === p.id ? "refresh" : on ? "check" : "plus"} size={small ? 16 : 14} />
      {#if !small}{writing === p.id ? "Saving…" : on ? "Following" : "Follow"}{/if}
    </button>
  {:else if p && p.id === profiles.viewer?.id}<small>You</small>{/if}
{/snippet}
{#snippet accountRow(a: (typeof accounts)[number], small = false)}
  <div class="accountRow">
    <a href={route("", "", a.id)} title={a.identity || a.label} onclick={() => (query = "")}>
      {@render avatar(a, small ? 36 : 44)}
      <span class="accountInfo"
        ><b>{a.label}</b><small
          >{Array.from(a.roles).join(" · ")}{#if !small}{" · " + a.total}
            {a.total === 1 ? "work" : "works"}{/if}</small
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
      ><Icon name={work.world ? "world" : "code"} size={15} />
      {work.world ? "World" : "Smart contract"}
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
    {:else if w.item?.kind === "contract"}
      <a data-sveltekit-reload href={w.href.replace("tab=overview", "tab=connections")}
        ><Icon name="branch" size={16} /> Connections</a
      >
      <a data-sveltekit-reload href={w.href + "&compose=1"}
        ><Icon name="compose" size={16} /> Compose<span class="qualifier"> with this</span></a
      >
    {/if}
    {#if w.pt}
      <a data-sveltekit-reload href={w.pt.href}
        ><Icon name="external" size={16} /> Open in PT Studio</a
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
        <span class={"stampBox " + (w.pt ? "pt" : w.kind)}
          >{#if w.pt}<Icon name="compose" size={28} />{:else}<Mark
              value={item.address || w.id}
              size={27}
            />{/if}</span
        >
        <span>
          <strong>{w.name}</strong>
          <small
            >{#if w.pt}PT · {w.pt.type}{#if w.pt.address}{" · " +
                  short(w.pt.address)}{/if}{:else}{short(item.address)}{#if live && item.verified}
                · Exact match{/if}{/if}</small
          >
        </span>
        <Icon name="external" size={20} />
      </a>
      {#if w.detail}<p class="description">{w.detail}</p>{/if}
    {/if}
    {#if w.links.length}
      <div class="relations">
        <span>{w.world ? "Accepts" : w.pt ? "Uses" : "Linked to"}</span>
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
    {#if demoLogin}
      <div class="sessionStrip">
        {#if profiles.viewer}
          <a data-sveltekit-reload href={fullProfile(profiles.viewer)} title="My profile">
            <Mark value={profiles.viewer.id} size={19} /><b>{profiles.viewer.label}</b>
          </a>
          <button onclick={() => logout()}>Sign out</button>
        {:else}
          <button
            class="demoLogin"
            disabled={signingIn || loadingProfiles || loading}
            onclick={demoSignIn}
          >
            <Icon name="people" size={17} />{signingIn ? "Signing in…" : "Use demo profile"}
          </button>
        {/if}
      </div>
    {/if}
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
        disabled={loading || loadingProfiles || Boolean(writing)}
        onclick={refresh}><Icon name="refresh" size={18} /></button
      >
    </div>
    {#if by}
      <div class="profile">
        {#if selected}
          {@const person = profileFor(selected, profiles)}
          {@render accountRow(selected)}
          {#if selected.identity}<code>{selected.identity}</code>{/if}
          {#if person}
            <a data-sveltekit-reload href={fullProfile(person)}
              >View full profile <Icon name="external" size={16} /></a
            >
          {:else if !loadingProfiles && selected.identity}
            <p class="hint">No active Services profile linked to this address.</p>
          {/if}
        {:else if !loading && !loadingProfiles && !catalogue.loading}This account is outside the
          current selection.{/if}
        <a onclick={() => (query = "")} href={home}
          ><Icon name="left" size={15} /> Back to Discover</a
        >
      </div>
    {:else if area === "saved"}
      <p class="hint">Bookmarks from this browser in the current selection.</p>
    {:else if area === "following" && profiles.viewer}
      <p class="hint">
        Works by accounts you follow on Services
        {#if profiles.canFollow}
          · {profiles.following.length} following{/if}
        {#if !profiles.issues.includes("Followers unavailable.")}
          · {profiles.followers.length} followers{/if}
      </p>
      <div class="peopleLinks">
        {#each profiles.users.filter((p) => profiles.following.includes(p.id)) as p (p.id)}
          <a href={route("", "", profileKey(p.id))}><Mark value={p.id} size={15} />{p.label}</a>
        {/each}
      </div>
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
              {title}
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
    {#if profiles.issues.length && !loadingProfiles}
      <div class="warning">
        {profiles.issues.join(" ")} <button onclick={readProfiles}>Retry profiles</button>
      </div>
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
          {socialEnabled
            ? "Services profiles and addresses in this selection. Only registered accounts can be followed."
            : "Publishers and deploying addresses in this read-only selection."}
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
          {#if !loading && !loadingProfiles && !catalogue.loading}
            <div class="empty">
              <Icon name={view[2]} size={28} />
              {#if area === "following" && !socialEnabled}
                <h2>Read-only network</h2>
                {#if localPT}<a data-sveltekit-reload href="http://127.0.0.1:5197/?feed=following"
                    >Open local Services <Icon name="external" size={15} /></a
                  >{/if}
              {:else if area === "following" && !profiles.viewer}
                <h2>Sign in to see who you follow</h2>
                <p>
                  {demoLogin
                    ? "Use the demo profile to try following across browser sessions."
                    : "Sign in to your Services account to follow creators."}
                </p>
              {:else if area === "following" && profiles.canFollow && !profiles.following.length}
                <h2>Follow your first account</h2>
                <a href={route("accounts")} onclick={() => (query = "")}
                  >Browse accounts <Icon name="arrow" size={16} /></a
                >
              {:else if area === "following" && !profiles.canFollow}
                <h2>Following is temporarily unavailable</h2>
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
        {#each suggestions as a (a.id)}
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
    <p class="privacy">
      {live
        ? "Sepolia · read only"
        : socialEnabled
          ? "Follows sync with Services. Bookmarks stay in this browser."
          : "Local profiles unavailable."}
    </p>
  </aside>
  <dialog class="signIn" bind:this={loginPrompt} aria-labelledby="signInTitle">
    <h2 id="signInTitle">Sign in to follow {intent}</h2>
    <p>
      {demoLogin
        ? "Use a test account on this computer. Following is saved by local Services."
        : "Sign in with your wallet in the main menu, then follow this account."}
    </p>
    {#if loginError}<p role="alert">{loginError}</p>{/if}
    <div>
      <button onclick={() => loginPrompt.close()}>Close</button>
      {#if demoLogin}<button class="demoLogin" disabled={signingIn} onclick={demoSignIn}
          >{signingIn ? "Signing in…" : "Use demo profile"}</button
        >{/if}
    </div>
  </dialog>
  <div class="notice" role="status">{notice}</div>
</main>
