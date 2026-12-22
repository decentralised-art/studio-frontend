<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { Snapshot } from "./model";
  import SourceLines from "./SourceLines.svelte";
  import { mainFile, sourceFocus } from "./sourceText";

  let {
    s,
    focusTerm = "",
    openFile,
    collapse,
  }: { s: Snapshot; focusTerm?: string; openFile: () => void; collapse: () => void } = $props();
  const file = $derived(mainFile(s.source));
  const lines = $derived(file?.content.split(/\r?\n/) || []);
  const active = $derived(sourceFocus(lines, s.source?.contractName, focusTerm, s));
  const indices = $derived.by(() => {
    const start = Math.max(0, active - 60);
    return Array.from({ length: Math.min(140, lines.length - start) }, (_, i) => start + i);
  });
</script>

<section class="peek" aria-label="Source preview">
  <div class="bar">
    <button
      class="file"
      onclick={openFile}
      title={file?.path || "Open source"}
      aria-label="Open full source"
    >
      <Icon name="code" size={15} />
      <span>{file?.path.split("/").pop() || "Source"}</span>
      {#if active >= 0}<small>Ln {active + 1}</small>{/if}
    </button>
    <button class="action" onclick={openFile} title="Open source" aria-label="Expand source"
      ><Icon name="expand" size={14} /></button
    >
    <button class="action" onclick={collapse} title="Hide source" aria-label="Hide source preview"
      ><Icon name="chevron" size={16} /></button
    >
  </div>
  {#if file}
    <SourceLines {lines} {indices} {active} compact wrap />
  {:else}
    <span class="absent">{s.source?.message || "No source available."}</span>
  {/if}
</section>

<style>
  .peek {
    display: grid;
    grid-template-rows: 36px minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
    height: 100%;
    overflow: hidden;
    border-top: 1px solid var(--rule);
    background: var(--bg);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border-subtle);
  }
  .bar button {
    display: inline-flex;
    align-items: center;
    height: 29px;
    min-width: 29px;
    justify-content: center;
    color: var(--muted);
    border-radius: 4px;
  }
  .bar .file {
    font: 12px var(--mono);
    gap: 10px;
    justify-content: flex-start;
    min-width: 0;
    padding: 0 5px;
    margin-right: auto;
  }
  .file span {
    color: var(--fg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bar .file small {
    font-size: 11px;
    white-space: nowrap;
  }
  .bar button:hover {
    background: var(--surface-panel-soft);
    color: var(--fg);
  }
  .absent {
    font-size: 12px;
    padding: 14px;
    color: var(--muted);
  }
</style>
