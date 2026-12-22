<script lang="ts">
  import Button from "$lib/components/ui/Button.svelte";
  import { amount, units, utcMonth, type Report, type Key, type Amount } from "./api";

  let {
    report,
    keys,
    busy,
    change,
    download,
  }: {
    report: Report;
    keys: Key[];
    busy: boolean;
    change: (month: string) => void;
    download: (month: string) => void;
  } = $props();
  const byKey = $derived(
    report.keys.map((item) => ({
      ...item,
      label: keys.find((k) => k.id === item.key_id)?.name ?? item.key_id,
      id: item.key_id,
    })),
  );
  const byPlan = $derived(report.tariffs.map((item) => ({ ...item, label: item.plan_id })));
  const byDay = $derived(report.days.map((item) => ({ ...item, label: item.day })));
</script>

{#snippet breakdown(caption: string, items: (Amount & { label: string; id?: string })[])}
  <div class="scroll">
    <table>
      <caption>{caption}</caption>
      <thead
        ><tr
          ><th scope="col"
            >{caption === "Daily usage"
              ? "UTC date"
              : caption === "Usage by plan"
                ? "Plan"
                : "API key"}</th
          ><th scope="col">Calls</th><th scope="col">CU</th><th scope="col">Simulated USD</th></tr
        ></thead
      >
      <tbody>
        {#each items as item (item.id ?? item.label)}
          <tr
            ><th scope="row"
              >{item.label}{#if item.id}<br /><code>{item.id}</code>{/if}</th
            ><td>{units(item.calls)}</td><td>{units(item.cu)}</td><td>{amount(item.micro_usd)}</td
            ></tr
          >
        {/each}
      </tbody>
    </table>
  </div>
{/snippet}
<div class="row spread">
  <div class="row bottom">
    <label
      >Report month · UTC
      {#key report}
        <input
          type="month"
          value={report.month}
          max={utcMonth()}
          disabled={busy}
          onchange={(e) => {
            const month = e.currentTarget.value;
            e.currentTarget.value = report.month;
            if (month) change(month);
          }}
        />
      {/key}
    </label>
    <Button variant="subtle" disabled={busy} onclick={() => download(report.month)}
      >Download CSV</Button
    >
  </div>
  <div>
    <strong>{units(report.calls)} calls · {units(report.cu)} CU · {amount(report.micro_usd)}</strong
    >
    <p>
      Simulated usage for {report.month} ({report.closed ? "closed" : "in progress"}). No payment
      will be taken.
    </p>
  </div>
</div>
{#if report.calls}
  {@render breakdown("Usage by key", byKey)}
  {@render breakdown("Usage by plan", byPlan)}
  {@render breakdown("Daily usage", byDay)}
{:else}
  <p>No metered calls this month.</p>
{/if}

<style>
  .scroll {
    overflow-x: auto;
    margin-top: 1.75rem;
  }
  caption {
    font-size: 1.2rem;
    text-align: left;
    font-weight: 600;
  }
  table {
    width: 100%;
    font-size: 0.92rem;
    font-variant-numeric: tabular-nums;
  }
  td,
  th {
    padding: 0.72rem 0.5rem;
    border-bottom: 1px solid var(--border-subtle);
    text-align: right;
    white-space: nowrap;
  }
  th:first-child {
    text-align: left;
    padding-left: 0;
    white-space: normal;
  }
  thead th {
    color: var(--text-muted);
    font-weight: 500;
  }
  code {
    font-size: 0.75rem;
    font-weight: 400;
  }
</style>
