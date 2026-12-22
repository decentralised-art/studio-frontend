<script lang="ts">
  // A small address identicon stays the same in search results and on the canvas.
  let {
    value,
    size = 21,
    focus = false,
  }: { value: string; size?: number; focus?: boolean } = $props();
  const seed = $derived(
    Array.from(value.toLowerCase()).reduce(
      (v, c) => Math.imul(v ^ c.charCodeAt(0), 16777619) >>> 0,
      2166136261,
    ),
  );
  const shades = ["var(--mint)", "var(--blue)", "var(--orchid)", "var(--honey)"];
  const cells = $derived.by(() => {
    const rects = [];
    for (let i = 0; i < 25; i++) {
      const x = i % 5,
        y = Math.floor(i / 5);
      const n = y * 3 + Math.min(x, 4 - x);
      if ((seed >>> n) & 1 || i === 12)
        rects.push({ x: x * 4, y: y * 4, intensity: (seed >>> (n + 15)) & 1 ? 1 : 0.64 });
    }
    return rects;
  });
</script>

<svg
  class="stamp"
  width={size}
  height={size}
  viewBox="0 0 19 19"
  fill="currentColor"
  style:color={focus ? "var(--mint)" : shades[(seed >>> 26) % 4]}
  aria-hidden="true"
>
  {#each cells as cell (cell.x + cell.y * 100)}<rect
      x={cell.x}
      y={cell.y}
      width="3.3"
      height="3.3"
      opacity={cell.intensity}
    ></rect>{/each}
</svg>
