<script lang="ts">
  import { onMount, tick } from "svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import {
    amount,
    developerApi,
    units,
    utcDay,
    utcMonth,
    type Details,
    type Project,
    type Plan,
    type Report,
    type Key,
    type Event,
  } from "./api";
  import UsageReport from "./UsageReport.svelte";

  const lifetime = new AbortController();
  const api = developerApi(lifetime.signal);
  const tabs = ["API keys", "Members", "Plan & limits", "Usage & billing"] as const;
  type Tab = (typeof tabs)[number];
  let tab = $state<Tab>("API keys");
  let busy = $state(false);
  let error = $state("");
  let status = $state("");
  let account = $state("");
  let projects = $state<Project[]>([]);
  let plans = $state<Plan[]>([]);
  let details = $state<Details>();
  let current = $state<Report>();
  let report = $state<Report>();
  let newName = $state("");
  let creating = $state(false);
  let issuing = $state(false);
  let keyName = $state("");
  let keyDaily = $state(0);
  let keyMonthly = $state(0);
  let follow = $state(false);
  let member = $state("");
  let role = $state<"viewer" | "editor">("viewer");
  let projectName = $state("");
  let planId = $state("");
  let accountDay = $state(0);
  let accountMonth = $state(0);
  let events = $state<Event[]>();
  let daily = $state(0);
  let monthly = $state(0);
  let dialog: HTMLDialogElement;
  let secret = $state("");
  let keyLabel = $state("");
  let copied = $state(false);
  const plan = $derived(plans.find((p) => p.id === planId));
  const project = $derived(details?.project);
  const owner = $derived(project?.role === "owner");
  const canIssue = $derived(owner || project?.role === "editor");
  const canManage = (key: Key) =>
    owner || (canIssue && key.created_by.toLowerCase() === account.toLowerCase());
  const resetForms = () => {
    creating = false;
    issuing = false;
    keyName = "";
    member = "";
    role = "viewer";
    newName = "";
    follow = false;
  };

  onMount(() => {
    void run(() => load());
    const clear = () => {
      dialog?.close();
      secret = "";
    };
    window.addEventListener("pagehide", clear);
    return () => {
      lifetime.abort();
      window.removeEventListener("pagehide", clear);
      clear();
    };
  });

  async function run(task: () => Promise<void>, message = "") {
    if (busy) return;
    busy = true;
    status = error = "";
    try {
      await task();
      status = message;
    } catch (e) {
      if (!lifetime.signal.aborted)
        error = e instanceof Error ? e.message : "Unable to contact Services.";
    } finally {
      busy = false;
    }
  }

  async function load(selected?: string) {
    const [me, list, catalog] = await Promise.all([api.me(), api.projects(), api.plans()]);
    account = me.id;
    projects = list.projects;
    plans = catalog.plans;
    const pid = selected ?? projects[0]?.id;
    if (pid) await openProject(pid);
    else {
      details = current = report = undefined;
      creating = true;
    }
  }

  async function openProject(pid: string) {
    const change = pid !== project?.id;
    const month = change ? utcMonth() : (report?.month ?? utcMonth());
    details = current = report = undefined;
    resetForms();
    if (change) tab = "API keys";
    const [data, usage] = await Promise.all([api.details(pid), api.report(pid, utcMonth())]);
    events = undefined;
    accountDay = data.account?.daily_cu ?? 0;
    accountMonth = data.account?.monthly_cu ?? 0;
    details = data;
    current = usage;
    report = month === usage.month ? usage : await api.report(pid, month);
    const p = data.project;
    projectName = p.name;
    planId = p.plan_id;
    daily = keyDaily = p.daily_cu;
    monthly = keyMonthly = p.monthly_cu;
  }

  async function create() {
    const created = await api.create(newName.trim());
    newName = "";
    await load(created.project.id);
  }

  async function save(p: Project) {
    await api.update(p.id, {
      plan_id: planId,
      name: projectName.trim(),
      daily_cu: daily,
      monthly_cu: monthly,
    });
    await load(p.id);
  }

  async function reveal(pid: string, result: { secret: string; key: Key }) {
    secret = result.secret;
    keyLabel = result.key.name;
    copied = false;
    await tick();
    if (lifetime.signal.aborted) return;
    dialog.showModal();
    await openProject(pid);
  }

  async function issue(pid: string) {
    const result = await api.issue(pid, {
      name: keyName.trim(),
      scopes: follow ? ["read", "follow"] : ["read"],
      daily_cu: keyDaily,
      monthly_cu: keyMonthly,
    });
    await reveal(pid, result);
  }

  function rotate(pid: string, key: Key) {
    if (confirm(`Rotate “${key.name}”? The old secret stops working immediately.`))
      void run(async () => reveal(pid, await api.rotate(pid, key.id)));
  }

  function revoke(pid: string, key: Key) {
    if (confirm(`Permanently revoke “${key.name}”?`))
      void run(async () => {
        await api.revoke(pid, key.id);
        await openProject(pid);
      }, "Key revoked.");
  }

  function remove(pid: string, uid: string) {
    if (confirm(`Remove ${uid} and revoke their keys?`))
      void run(async () => {
        await api.remove(pid, uid);
        await openProject(pid);
      }, "Member removed.");
  }

  function add(pid: string, address = member.trim(), nextRole = role) {
    const currentMember = details?.members.find(
      (u) => u.user_id.toLowerCase() === address.toLowerCase(),
    );
    if (currentMember) {
      if (currentMember.role === "owner" || currentMember.role === nextRole) {
        error = "This address is already a member.";
        return;
      }
      const effect =
        nextRole === "viewer"
          ? " This revokes all their keys."
          : " They will be able to issue keys.";
      if (!confirm(`Change ${address} to ${nextRole}?${effect}`)) return;
    }
    void run(async () => {
      await api.add(pid, address, nextRole);
      await openProject(pid);
    }, "Membership saved.");
  }

  async function download(pid: string, month: string) {
    const blob = await api.csv(pid, month);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `dcn-${pid}-${month}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function copy(text: string, isSecret = false) {
    if (!navigator.clipboard) {
      status = "Select the text and copy it manually.";
      return;
    }
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        if (isSecret) copied = true;
        else status = "Project ID copied.";
      })
      .catch(() => {
        status = "Select the text and copy it manually.";
      });
  }
</script>

{#snippet meter(title: string, used: number, cap: number)}
  <div class="meter">
    <span>{title}</span>
    <div><strong>{units(used)}</strong> / {units(cap)} CU</div>
    <progress aria-label={title} value={used} max={Math.max(1, cap)}></progress>
  </div>
{/snippet}

<section aria-label="Developer panel" class="developer" aria-busy={busy}>
  <header class="row spread">
    <h1>Developer panel</h1>
    <div class="row">
      {#if projects.length}
        <select
          aria-label="Project"
          disabled={busy}
          value={project?.id ?? ""}
          onchange={(e) => {
            const pid = e.currentTarget.value;
            void run(() => openProject(pid));
          }}
        >
          {#if !project}<option value="" disabled>Choose a project</option>{/if}
          {#each projects as item (item.id)}<option value={item.id}>{item.name}</option>{/each}
        </select>
        <Button variant="subtle" disabled={busy} onclick={() => (creating = !creating)}
          >{creating ? "Cancel" : "New project"}</Button
        >
      {/if}
      <Button variant="ghost" disabled={busy} onclick={() => run(() => load(project?.id))}
        >Refresh</Button
      >
    </div>
  </header>

  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  <p class="status" role="status">{busy ? "Updating…" : status}</p>

  {#if creating}
    <form
      class="editor"
      onsubmit={(e) => {
        e.preventDefault();
        void run(create, "Project created.");
      }}
    >
      <h2>{projects.length ? "New project" : "Create your first project"}</h2>
      <p>Start with the free Sandbox plan. You can adjust limits and invite collaborators later.</p>
      <div class="row bottom">
        <label
          >Project name<input
            disabled={busy}
            required
            maxlength="80"
            bind:value={newName}
            placeholder="My project"
          /></label
        >
        <Button type="submit" disabled={busy || !newName.trim()}>Create project</Button>
      </div>
    </form>
  {:else if project && details && current}
    {@const p = project}
    {@const today = current.days.find((day) => day.day === utcDay())?.cu ?? 0}
    <div class="row spread">
      <div>
        <h2>{p.name}</h2>
        <div class="row compact">
          <code>{p.id}</code>
          <Button variant="ghost" onclick={() => copy(p.id)}>Copy ID</Button>
        </div>
      </div>
      <p class="meta">{plans.find((item) => item.id === p.plan_id)?.name} · {p.role}</p>
    </div>

    <div class="metrics">
      {@render meter("Today · UTC", today, p.daily_cu)}
      {@render meter("This month · UTC", current.cu, p.monthly_cu)}
      <div class="meter">
        <span>Simulated cost this month</span>
        <strong>{amount(current.micro_usd)}</strong>
        <small>No payment will be taken.</small>
      </div>
    </div>

    <nav aria-label="Project settings">
      {#each tabs as item (item)}
        <button
          type="button"
          class:active={tab === item}
          aria-pressed={tab === item}
          disabled={busy}
          onclick={() => {
            tab = item;
            issuing = false;
            error = status = "";
          }}>{item}</button
        >
      {/each}
    </nav>

    {#if tab === "API keys"}
      <div class="row spread">
        <p>
          Send your project ID in <code>X-DCN-Project</code> and the key in
          <code>X-DCN-Contracts-Key</code>.
        </p>
        {#if canIssue}
          <Button disabled={busy} onclick={() => (issuing = !issuing)}
            >{issuing ? "Cancel" : "New key"}</Button
          >
        {/if}
      </div>
      {#if issuing && canIssue}
        <form
          class="editor"
          onsubmit={(e) => {
            e.preventDefault();
            void run(() => issue(p.id));
          }}
        >
          <h2>Create a key</h2>
          <div class="row bottom">
            <label
              >Key name<input
                disabled={busy}
                required
                maxlength="80"
                bind:value={keyName}
                placeholder="Research agent"
              /></label
            >
            <label
              >Daily CU<input
                disabled={busy}
                required
                type="number"
                step="1"
                min="1"
                max={p.daily_cu}
                bind:value={keyDaily}
              /></label
            >
            <label
              >Monthly CU<input
                disabled={busy}
                required
                type="number"
                step="1"
                min={keyDaily || 1}
                max={p.monthly_cu}
                bind:value={keyMonthly}
              /></label
            >
          </div>
          <label class="inline"
            ><input disabled={busy} type="checkbox" bind:checked={follow} />Allow follow requests in
            addition to read access</label
          >
          <Button type="submit" disabled={busy || !keyName.trim()}>Create key</Button>
        </form>
      {/if}
      <ul>
        {#each details.keys as key (key.id)}
          <li class="row spread">
            <div class="item">
              <strong>{key.name}</strong> · {key.revoked_at !== null
                ? "Revoked"
                : key.scopes.join(" + ")} · v{key.version}
              <p>{units(key.daily_cu)} CU/day · {units(key.monthly_cu)} CU/month</p>
              <code>{key.id}</code>
            </div>
            {#if key.revoked_at === null && canManage(key)}
              <div class="row compact">
                <Button variant="subtle" disabled={busy} onclick={() => rotate(p.id, key)}
                  >Rotate</Button
                >
                <Button variant="ghost" disabled={busy} onclick={() => revoke(p.id, key)}
                  >Revoke</Button
                >
              </div>
            {/if}
          </li>
        {:else}
          <li>No API keys yet.</li>
        {/each}
      </ul>
    {:else if tab === "Members"}
      <p>Viewers can inspect usage. Editors can also create and manage their own keys.</p>
      {#if owner}
        <form
          class="editor"
          onsubmit={(e) => {
            e.preventDefault();
            add(p.id);
          }}
        >
          <div class="row bottom">
            <label class="grow"
              >Services wallet address<input
                disabled={busy}
                required
                pattern={"0x[0-9a-fA-F]{40}"}
                bind:value={member}
                placeholder="0x…"
              /></label
            >
            <label
              >Role<select disabled={busy} bind:value={role}
                ><option value="viewer">Viewer</option><option value="editor">Editor</option
                ></select
              ></label
            >
            <Button type="submit" disabled={busy}>Add member</Button>
          </div>
        </form>
      {/if}
      <ul>
        {#each details.members as user (user.user_id)}
          <li class="row spread">
            <code>{user.user_id}</code>
            <div class="row">
              <span class="meta">{user.role}</span>
              {#if owner && user.role !== "owner"}
                {@const nextRole = user.role === "viewer" ? "editor" : "viewer"}
                <Button
                  variant="subtle"
                  disabled={busy}
                  onclick={() => add(p.id, user.user_id, nextRole)}>Make {nextRole}</Button
                >
                <Button variant="ghost" disabled={busy} onclick={() => remove(p.id, user.user_id)}
                  >Remove</Button
                >
              {/if}
            </div>
          </li>
        {/each}
      </ul>
      {#if owner}
        <div class="row spread">
          <h2>Recent activity</h2>
          <Button
            variant="ghost"
            disabled={busy}
            onclick={() =>
              run(async () => {
                events = (await api.audit(p.id)).events;
              })}>{events ? "Reload" : "Show activity"}</Button
          >
        </div>
        {#if events}
          <ul>
            {#each events as event (event)}
              <li>
                <div class="row spread">
                  <strong>{event.action}</strong>
                  <span
                    >{new Date(event.created_at * 1000)
                      .toISOString()
                      .replace("T", " ")
                      .slice(0, 19)} UTC</span
                  >
                </div>
                <p>By <code>{event.actor}</code> · Target <code>{event.target}</code></p>
              </li>
            {:else}
              <li>No events yet.</li>
            {/each}
          </ul>
        {/if}
      {/if}
    {:else if tab === "Plan & limits"}
      <p>
        One CU is a compute unit. Every metered attempt must fit the account, project and key
        limits. Daily limits reset at midnight UTC and monthly limits on the first day of each UTC
        month.
      </p>
      {#if owner && details.account}
        {@const a = details.account}
        <div class="metrics">
          {@render meter("Account today", a.day_used, a.daily_cu)}
          {@render meter("Account this month", a.month_used, a.monthly_cu)}
        </div>
        <form
          class="editor"
          onsubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.adjust({ daily_cu: accountDay, monthly_cu: accountMonth });
              await openProject(p.id);
            }, "Account limits saved.");
          }}
        >
          <h2>Account limits</h2>
          <p>Shared by all projects you own. A lower cap can stop work in other projects.</p>
          <div class="row bottom">
            <label
              >Account daily CU<input
                disabled={busy}
                required
                type="number"
                min="1"
                max="100000"
                bind:value={accountDay}
              /></label
            >
            <label
              >Account monthly CU<input
                disabled={busy}
                required
                type="number"
                min={accountDay || 1}
                max="1000000"
                bind:value={accountMonth}
              /></label
            >
            <Button type="submit" variant="ghost" disabled={busy}>Save account limits</Button>
          </div>
        </form>
      {/if}
      <form
        class="editor"
        onsubmit={(e) => {
          e.preventDefault();
          void run(() => save(p), "Project settings saved.");
        }}
      >
        <h2>Project limits</h2>
        <div class="row bottom">
          <label
            >Project name<input
              required
              maxlength="80"
              disabled={!owner || busy}
              bind:value={projectName}
            /></label
          >
          <label
            >Plan<select disabled={!owner || busy} bind:value={planId}>
              {#each plans as option (option.id)}<option value={option.id}>{option.name}</option
                >{/each}
            </select></label
          >
          <label
            >Daily CU<input
              disabled={!owner || busy}
              required
              type="number"
              min="1"
              max={plan?.daily_cu}
              bind:value={daily}
            /></label
          >
          <label
            >Monthly CU<input
              disabled={!owner || busy}
              required
              type="number"
              min={daily || 1}
              max={plan?.monthly_cu}
              bind:value={monthly}
            /></label
          >
        </div>
        {#if plan}
          <p>
            Up to {units(plan.daily_cu)} CU/day · {units(plan.monthly_cu)} CU/month · {plan.max_keys}
            keys · {plan.max_members} members
          </p>
          <p>Simulated rate of {amount(plan.price_micro_usd)} per CU. No payment will be taken.</p>
        {/if}
        {#if owner}
          <Button type="submit" disabled={busy || !projectName.trim()}>Save settings</Button>
        {/if}
      </form>
    {:else if report}
      <UsageReport
        {report}
        {busy}
        keys={details.keys}
        change={(m) =>
          run(async () => {
            report = await api.report(p.id, m);
          })}
        download={(m) => run(() => download(p.id, m))}
      />
    {/if}
  {/if}
</section>

<dialog
  bind:this={dialog}
  onclose={() => {
    secret = "";
  }}
  aria-labelledby="issued-title"
>
  {#if secret}
    <h2 id="issued-title">Save the key for {keyLabel}</h2>
    <p>This secret appears only once. Store it in your secret manager.</p>
    <code class="secret">{secret}</code>
    <div class="row">
      <Button variant="subtle" onclick={() => copy(secret, true)}
        >{copied ? "Copied" : "Copy secret"}</Button
      >
      <Button onclick={() => dialog.close()}>Done</Button>
    </div>
  {/if}
</dialog>

<style>
  .developer,
  dialog {
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }
  .developer {
    width: min(100%, 72rem);
    margin-inline: auto;
    padding: clamp(2rem, 4vw, 4rem) 1rem 5rem;
  }
  .developer :global(.row),
  dialog .row {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
    align-items: center;
  }
  .developer :global(.spread) {
    justify-content: space-between;
  }
  .developer :global(.bottom) {
    align-items: end;
  }
  .developer .compact {
    gap: 0.6rem;
  }
  .grow {
    flex: 1;
    min-width: min(100%, 20rem);
  }
  h1 {
    font-size: clamp(1.9rem, 4vw, 2.65rem);
    font-weight: 550;
    letter-spacing: -0.04em;
  }
  h2 {
    font-size: 1.28rem;
    font-weight: 600;
  }
  .developer :global(p),
  dialog p,
  li,
  .meter {
    color: var(--text-secondary);
    font-size: 0.93rem;
  }
  .developer :global(code),
  dialog code {
    font-family: ui-monospace, monospace;
    font-size: 0.81rem;
    user-select: all;
    overflow-wrap: anywhere;
    color: var(--text-muted);
  }
  .developer :global(strong) {
    color: var(--text-primary);
    font-weight: 600;
  }
  .developer .meta {
    text-transform: capitalize;
  }
  .developer .status {
    min-height: 1.9rem;
    color: var(--color-accent);
  }
  .developer .notice {
    background: var(--surface-panel-soft);
    padding: 0.8rem;
    margin-block: 0.6rem;
    border-left: 3px solid #e8a63e;
  }
  .metrics {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
    gap: 1rem 2rem;
    padding-block: 1.65rem;
  }
  .meter {
    display: grid;
    gap: 0.32rem;
    font-variant-numeric: tabular-nums;
  }
  .meter span {
    font-size: 0.86rem;
  }
  .meter strong {
    font-size: 1.38rem;
    line-height: 1.25;
  }
  progress {
    width: 100%;
    height: 0.55rem;
    align-self: center;
    accent-color: var(--color-accent);
  }
  progress::-webkit-progress-bar {
    background: var(--surface-panel-soft);
    border-radius: 1rem;
  }
  progress::-webkit-progress-value {
    background: var(--color-accent);
    border-radius: 1rem;
  }
  nav {
    display: flex;
    gap: clamp(0.65rem, 3vw, 2rem);
    flex-wrap: wrap;
    border-bottom: 1px solid var(--border-subtle);
    margin-bottom: 1.8rem;
  }
  nav button {
    cursor: pointer;
    font-weight: 550;
    color: var(--text-muted);
    font-size: 0.95rem;
    padding: 0.65rem 0;
    border-bottom: 2px solid transparent;
  }
  nav button:hover,
  nav button.active {
    color: var(--text-primary);
  }
  nav button.active {
    border-color: var(--color-accent);
  }
  ul {
    margin-top: 1rem;
  }
  li {
    border-bottom: 1px solid var(--border-subtle);
    padding: 1.1rem 0;
  }
  .item strong {
    font-size: 1.03rem;
  }
  .editor {
    margin-block: 1.25rem;
    padding: clamp(1rem, 3vw, 1.5rem);
    border: 1px solid var(--border-subtle);
    background: var(--surface-card);
    border-radius: var(--radius-md);
  }
  .editor > * + *,
  dialog > * + * {
    margin-top: 1rem;
  }
  .developer :global(label) {
    display: grid;
    gap: 0.35rem;
    font-size: 0.87rem;
    color: var(--text-secondary);
    max-width: 100%;
  }
  .developer label.inline {
    display: flex;
    align-items: center;
    gap: 0.7rem;
  }
  input[type="checkbox"] {
    accent-color: var(--color-accent);
  }
  .developer :global(input:not([type="checkbox"])),
  select {
    color: var(--text-primary);
    background: var(--surface-input);
    font-size: 0.92rem;
    border-radius: 0.42rem;
    border: 1px solid var(--border-strong);
    padding: 0.54rem 0.72rem;
    max-width: 100%;
    min-width: 0;
  }
  select {
    cursor: pointer;
    max-width: min(100%, 20rem);
  }
  .developer :global(:focus-visible),
  dialog :focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 3px;
  }
  dialog {
    background: var(--surface-page);
    padding: 1.55rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    margin: auto;
    width: min(34rem, 92vw);
  }
  dialog::backdrop {
    background: rgba(0, 0, 0, 0.68);
  }
  dialog .secret {
    display: block;
    color: var(--text-primary);
    padding: 1rem;
    background: var(--surface-code);
  }
  @media (max-width: 31rem) {
    nav {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.15rem 0.65rem;
    }
    nav button {
      text-align: left;
    }
    .metrics {
      gap: 0.8rem;
    }
  }
</style>
