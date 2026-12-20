<script lang="ts">
  let {
    value,
    size = 32,
    focus = false,
  }: { value: string; size?: number; focus?: boolean } = $props();
  const n = $derived(Array.from(value).reduce((a, c) => ((a * 33) ^ c.charCodeAt(0)) >>> 0, 5381));
  const c = $derived(
    focus
      ? "#79efbf"
      : ["#a9a0ff", "#75dcc7", "#ffb483", "#a4c6ff", "#ef93b8", "#d2de8a", "#86c9ee"][n % 7],
  );
</script>

<svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true" color={c} style="flex:none">
  <rect
    x=".5"
    y=".5"
    width="35"
    height="35"
    rx="9"
    stroke={c}
    stroke-opacity=".23"
    fill={c}
    fill-opacity=".09"
  ></rect>
  {#each Array(9) as _, i (i)}
    {@const height =
      2.2 + Math.abs(Math.sin((i + 1) * ((n % 17) + 1) * 0.39)) * 7.6 * (1 - Math.abs(4 - i) / 8)}
    <path
      d={"M" + (6.8 + 2.8 * i) + " " + (18 - height) + "v" + 2 * height}
      stroke="currentColor"
      stroke-width="1.65"
      stroke-linecap="round"
    ></path>
  {/each}
</svg>
