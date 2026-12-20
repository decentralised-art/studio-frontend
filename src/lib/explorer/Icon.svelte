<script lang="ts">
  let { name, size = 17 }: { name: string; size?: number } = $props();
  const shapes: Record<string, string> = {
    search: "M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
    copy: "M9 8h11v13H9z M5 16H3V3h11v2",
    star: "M12 2l3 6.2 7 1-5 5 1.2 7L12 18l-6.2 3.2L7 14 2 9.2l7-1Z",
    close: "M5 5l14 14M5 19L19 5",
    arrow: "M5 12h14m-6-6 6 6-6 6",
    left: "M19 12H5m6-6-6 6 6 6",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
    refresh: "M20 11a8 8 0 1 0-2 7M20 4v7h-7",
    plus: "M12 4v16M4 12h16",
    minus: "M4 12h16",
    play: "M6 4v16l13-8Z",
    branch:
      "M6 10v4m3-6c8 0 9 2 9 6 M6 4a3 3 0 1 0 .1 0 M6 14a3 3 0 1 0 .1 0 M18 14a3 3 0 1 0 .1 0",
    expand: "M3 9V3h6M15 3h6v6M3 15v6h6M15 21h6v-6",
    code: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18",
    compose: "M2 12h4l4-9 4 18 4-9h4",
    filter: "M2 7h10m4 0h6M2 17h4m4 0h12M12 5h4v4h-4zM6 15h4v4H6z",
    menu: "M3 5H21M3 12H21M3 19H21",
    external: "M6 18 18 6M7 6h11v11",
    chevron: "m7 10 5 5 5-5",
    clock: "M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0 M12 7v5l3 2",
    check: "M4 12l5 5L20 6",
    eye: "M2 12Q12 -3 22 12Q12 27 2 12 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  };
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.75"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"><path d={shapes[name]}></path></svg
>
