<script lang="ts">
  import { saveText, type Source } from "./model";
  import { mainFile, sourceFocus } from "./sourceText";
  import SourceLines from "./SourceLines.svelte";
  import Icon from "./Icon.svelte";
  let {
    source,
    demo,
    copy,
    focusTerm = "",
  }: {
    source?: Source;
    demo: boolean;
    copy: (s: string) => void;
    focusTerm?: string;
  } = $props();
  const limit = 400;
  const first = $derived(mainFile(source));
  let selection = $state(""),
    search = $state(""),
    offset = $state<number>(),
    wrap = $state(true);
  let finder = $state<HTMLInputElement>();
  const file = $derived(source?.files.find((f) => f.path === selection) || first);
  const lines = $derived(file?.content.split(/\r?\n/) || []);
  const initial = $derived(
    file === first ? sourceFocus(lines, source?.contractName, focusTerm) : -1,
  );
  const indices = $derived.by(() => {
    const list: number[] = [];
    const query = search.toLowerCase();
    for (let i = 0; i < lines.length; i++)
      if (!query || lines[i].toLowerCase().includes(query)) list.push(i);
    return list;
  });
  const start = $derived(offset ?? (search ? 0 : Math.max(0, Math.floor(initial / limit) * limit)));
  const visible = $derived(indices.slice(start, start + limit));
  const status = $derived(
    !source
      ? "Unavailable"
      : source.status !== "verified"
        ? source.status
        : demo
          ? "Local sample"
          : source.match === "exact_match"
            ? "Exact match"
            : "Registry verified",
  );
  const hint = $derived(
    demo
      ? "The private demo uses a local source mirror. No public verification was requested."
      : source?.message || "Source could not be resolved.",
  );
  let cursor = $state(0);
  const active = $derived(search ? (indices[cursor] ?? -1) : initial);
  function reset() {
    offset = undefined;
    cursor = 0;
  }
  function page(start: number) {
    cursor = start;
    offset = start;
  }
  function handleShortcut(e: KeyboardEvent) {
    if (!finder || e.defaultPrevented || document.querySelector("dialog[open]")) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      finder.focus();
      finder.select();
    }
  }
  function navigate(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      search = "";
      reset();
      finder?.blur();
    } else if (search && indices.length && ["Enter", "ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const direction = e.key === "ArrowUp" || e.shiftKey ? -1 : 1;
      cursor = (cursor + direction + indices.length) % indices.length;
      offset = Math.floor(cursor / limit) * limit;
    }
  }
</script>

<svelte:window onkeydown={handleShortcut} />
<section class="editor" aria-label="Source code">
  {#if file && source}
    <div class="toolbar">
      <div class="pick">
        <Icon name="code" size={16} />
        <select
          aria-label="Source file"
          value={file.path}
          title={file.path}
          onchange={(e) => {
            selection = e.currentTarget.value;
            search = "";
            reset();
          }}
        >
          {#each source.files as item (item.path)}<option value={item.path}>{item.path}</option
            >{/each}
        </select>
      </div>
      <div class="find">
        <Icon name="search" size={14} />
        <input
          type="search"
          placeholder="Find lines"
          aria-label="Filter source lines"
          bind:this={finder}
          bind:value={search}
          oninput={reset}
          onkeydown={navigate}
          spellcheck={false}
          aria-keyshortcuts="Control+F Meta+F"
          title="Find · Enter for next match · Esc to clear"
        />
        {#if search}<small aria-live="polite"
            >{indices.length ? cursor + 1 : 0}/{indices.length}</small
          >{/if}
      </div>
      <div class="actions">
        <button
          title="Wrap lines"
          aria-label="Wrap lines"
          aria-pressed={wrap}
          onclick={() => (wrap = !wrap)}
        >
          <svg
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            width="17"
            height="17"
            aria-hidden="true"
          >
            <path d="M2 4h16M2 9h12a3 3 0 0 1 0 6h-4m2-2-2 2 2 2M2 15h4"></path>
          </svg>
        </button>
        <button title="Copy file" aria-label="Copy file" onclick={() => copy(file!.content)}
          ><Icon name="copy" size={15} /></button
        >
        <button
          title="Download source"
          aria-label="Download source"
          onclick={() => {
            const name = (file!.path.split("/").pop() || "Source.sol").replace(/[^\w.-]/g, "_");
            saveText(name.endsWith(".sol") ? name : name + ".txt", file!.content);
          }}><Icon name="download" size={15} /></button
        >
      </div>
    </div>
    <SourceLines {lines} indices={visible} {active} {wrap} />
    <div class="status">
      <span class="verified" class:good={source.status === "verified" && !demo} title={hint}>
        {#if source.status === "verified" && !demo}<Icon name="check" size={13} />{/if}
        {status}
      </span>
      {#if source.url}
        <button
          class="link"
          title="Copy registry link"
          aria-label="Copy registry link"
          onclick={() => copy(source!.url)}>{source.provider} <Icon name="copy" size={12} /></button
        >
      {:else if !demo && source.provider}<span>{source.provider}</span>{/if}
      {#if source.compiler}<span class="compiler" title={source.compiler}>{source.compiler}</span
        >{/if}
      <span class="spacer"></span>
      {#if start > 0}<button
          aria-label="Previous lines"
          title="Previous lines"
          onclick={() => page(start - limit)}><Icon name="left" size={14} /></button
        >{/if}
      <span
        >{indices.length > limit
          ? start + 1 + "–" + Math.min(start + limit, indices.length) + " / "
          : ""}{indices.length}
        {search ? "matching " : ""}{indices.length === 1 ? "line" : "lines"}</span
      >
      {#if start + limit < indices.length}<button
          aria-label="Next lines"
          title="Next lines"
          onclick={() => page(start + limit)}><Icon name="arrow" size={14} /></button
        >{/if}
    </div>
    {#if source.status !== "verified"}<div class="notice">{hint}</div>{/if}
  {:else}
    <div class="missing">
      <strong>{source?.provider || "Source"} · {status}</strong>
      <p>{hint}</p>
      <p>Use the Interface tab to inspect a catalogue ABI or supply your own.</p>
    </div>
  {/if}
</section>

<style>
  .editor {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    height: 100%;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
    background: var(--bg);
    color: var(--muted);
    container-type: inline-size;
  }
  .toolbar,
  .status,
  .actions,
  .pick,
  .find,
  .editor button,
  .verified {
    display: flex;
    align-items: center;
  }
  .toolbar {
    flex-wrap: wrap;
    gap: 7px;
    padding: 7px 12px;
    border-bottom: 1px solid var(--rule);
  }
  .pick {
    gap: 7px;
    min-width: 0;
    flex: 1 1 150px;
    color: var(--muted);
  }
  .editor .pick select,
  .editor .find input {
    font: 12px var(--mono);
    color: var(--fg);
    min-width: 0;
    height: 30px;
    border: 0;
    padding: 2px 6px;
    border-radius: 3px;
    background: transparent;
  }
  .editor .pick select {
    max-width: calc(100% - 25px);
    text-overflow: ellipsis;
  }
  .editor .pick select:hover {
    background: var(--surface-panel-soft);
  }
  .pick option {
    background: var(--bg);
  }
  .find {
    flex: 0 1 224px;
    min-width: 120px;
    padding: 0 8px;
    gap: 2px;
    background: var(--surface-input);
    border: 1px solid var(--border-strong);
    border-radius: 5px;
  }
  .find small {
    font: 11px var(--mono);
  }
  .editor .find input {
    width: 100%;
    height: 28px;
  }
  .editor .find input:focus {
    outline: none;
    box-shadow: none;
  }
  .find:focus-within {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .actions {
    gap: 3px;
  }
  .editor button {
    height: 30px;
    min-width: 30px;
    color: var(--muted);
    gap: 6px;
    padding: 4px;
    justify-content: center;
    border-radius: 4px;
  }
  .editor button:hover {
    background: var(--surface-panel-soft);
    color: var(--fg);
  }
  .editor button[aria-pressed="true"],
  .verified.good {
    color: var(--mint);
  }
  .status {
    min-height: 34px;
    font-size: 11.5px;
    flex-wrap: wrap;
    padding: 2px 12px;
    gap: 3px 12px;
    border-top: 1px solid var(--rule);
  }
  .status .compiler {
    overflow: hidden;
    white-space: nowrap;
    max-width: 32%;
    text-overflow: ellipsis;
  }
  .status .link {
    font-size: inherit;
  }
  .status button {
    height: 26px;
    min-width: 26px;
  }
  .verified {
    gap: 4px;
  }
  .spacer {
    flex: 1;
  }
  .missing,
  .notice {
    padding: 10px 15px;
    font-size: 13px;
    color: var(--text-secondary);
  }
  .notice {
    border-top: 1px solid var(--rule);
  }
  .missing strong {
    color: var(--fg);
  }
  @container (max-width:540px) {
    .toolbar {
      padding: 6px 9px;
    }
    .pick {
      flex-basis: 100%;
    }
    .find {
      flex: 1;
    }
    .status {
      gap: 1px 5px;
    }
    .compiler {
      display: none;
    }
  }
</style>
