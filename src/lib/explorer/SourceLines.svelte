<script lang="ts">
  import { tick } from "svelte";
  import { renderRows } from "./sourceText";
  let {
    lines,
    indices,
    active = -1,
    compact = false,
    wrap = false,
  }: {
    lines: string[];
    indices: number[];
    active?: number;
    compact?: boolean;
    wrap?: boolean;
  } = $props();
  const rows = $derived(renderRows(lines, indices));
  let view: HTMLDivElement;
  let paneWidth = $state(0),
    paneHeight = $state(0);
  $effect(() => {
    const target = active;
    const visible = rows;
    if (!view || !visible.length || !paneWidth || !paneHeight) return;
    let valid = true;
    void tick().then(() => {
      if (!valid || !view) return;
      const row =
        target < 0 ? null : view.querySelector<HTMLElement>('[data-line="' + (target + 1) + '"]');
      const above = compact ? Math.min(view.clientHeight * 0.36, 62) : view.clientHeight * 0.3;
      view.scrollTop = row ? Math.max(0, row.offsetTop - above) : 0;
      view.scrollLeft = 0;
    });
    return () => {
      valid = false;
    };
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (Scrollable source must be reachable by keyboard.) -->
<div
  class="listing"
  class:compact
  class:wrap
  bind:this={view}
  bind:clientWidth={paneWidth}
  bind:clientHeight={paneHeight}
  tabindex="0"
  role="region"
  aria-label="Source lines"
>
  <div class="paper" style:--digits={String(lines.length).length}>
    {#each rows as row (row.number)}
      <div class="row" data-line={row.number} class:active={row.number === active + 1}>
        <span class="ln" aria-hidden="true">{row.number}</span><code
          >{#each row.parts as part, i (i)}<span class={part.kind}>{part.text}</span>{/each}</code
        >
      </div>
    {:else}
      <div class="empty">No matching lines.</div>
    {/each}
  </div>
</div>

<style>
  .listing {
    position: relative;
    isolation: isolate;
    overflow: auto;
    min-height: 0;
    min-width: 0;
    background: var(--studio-flow-bg);
    color: var(--text-primary);
    font: 13px/1.7 var(--mono);
    tab-size: 4;
    font-variant-ligatures: none;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
    overscroll-behavior: contain;
    --current: color-mix(in srgb, var(--mint) 9%, var(--studio-flow-bg));
    --kw: #c4b5fd;
    --type: #91caff;
    --fn: #79e6c0;
    --literal: #f6bf80;
    --str: #c2dd92;
    --comment: #8fa4bf;
  }
  :global([data-theme="light"]) .listing {
    --kw: #6b37ad;
    --type: #155495;
    --fn: #006558;
    --literal: #984507;
    --str: #446213;
    --comment: #485f72;
  }
  .listing.compact {
    font-size: 12px;
    line-height: 1.6;
  }
  .listing:focus-visible {
    outline-offset: -2px;
  }
  .paper {
    min-width: 100%;
    width: max-content;
    padding: 12px 0;
  }
  .compact .paper {
    padding: 7px 0;
  }
  .wrap .paper {
    width: 100%;
  }
  .row {
    display: grid;
    grid-template-columns: max(5.5ch, calc(3.2ch + var(--digits) * 1ch)) 1fr;
    align-items: start;
    white-space: pre;
    color: var(--text-primary);
    --paper-bg: var(--studio-flow-bg);
    background-color: var(--paper-bg);
  }
  .row:hover {
    --paper-bg: color-mix(in srgb, var(--text-primary) 5%, var(--studio-flow-bg));
  }
  .row.active {
    --paper-bg: var(--current);
  }
  .row .ln {
    position: sticky;
    left: 0;
    z-index: 1;
    color: var(--text-muted);
    font-size: 0.91em;
    line-height: 1.87;
    user-select: none;
    text-align: right;
    padding-right: 1.4ch;
    border-right: 1px solid var(--border-subtle);
    background: var(--paper-bg);
  }
  .compact .ln {
    line-height: 1.76;
  }
  .row.active .ln {
    box-shadow: inset 2px 0 var(--mint);
    color: var(--mint);
  }
  .row code {
    font: inherit;
    padding-inline: 1.8ch 2.2ch;
  }
  .wrap .row code {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .kw {
    color: var(--kw);
  }
  .type {
    color: var(--type);
  }
  .fn {
    color: var(--fn);
  }
  .str {
    color: var(--str);
  }
  .comment,
  .empty {
    color: var(--comment);
  }
  .value {
    color: var(--literal);
  }
  .empty {
    padding: 10px 24px;
    font: 13px var(--font-sans);
  }
  @media (max-width: 550px) {
    .listing {
      font-size: 12px;
    }
    .row {
      grid-template-columns: max(4.5ch, calc(2ch + var(--digits) * 1ch)) 1fr;
    }
    .row .ln {
      padding-right: 1ch;
    }
    .row code {
      padding-inline: 1ch;
    }
  }
</style>
