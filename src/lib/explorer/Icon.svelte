<script lang="ts">
  let { name, size = 17 }: { name: string; size?: number } = $props();
  const shapes: Record<string, string> = {
    compass: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M16.5 7.5l-3 6-6 3 3-6Z",
    world: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2C6 7 6 17 12 22C18 17 18 7 12 2",
    people:
      "M15 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1 M12.5 7.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4a3.7 3.7 0 0 1 0 7 M17 14q5 1 5 6",
    bookmark: "M5.5 3h13v18L12 16l-6.5 5z",
    grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    stream: "M3 3h18v7H3z M3 14h18v7H3z",
    network:
      "M4 16l6-10m4 0 6 10m-13 2h10 M14.5 4.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M7 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M22 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
    panelLeft: "M3 4h18v16H3z M9 4v16",
    panelRight: "M3 4h18v16H3z M15 4v16",
    link: "M10 13.8a4.5 4.5 0 0 0 6.4 0l4-4a4.5 4.5 0 0 0-6.4-6.4l-2.2 2.2M14 10.2a4.5 4.5 0 0 0-6.4 0l-4 4A4.5 4.5 0 0 0 10 20.6l2.2-2.2",
    file: "M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6 M9 16h6",
    focus: "M3 9V3h6 M21 9V3h-6 M3 15v6h6 M21 15v6h-6 M9 9h6v6H9z",
    layers: "m2 8 10-5 10 5-10 5z M2 12l10 5 10-5 M2 16l10 5 10-5",
    func: "M5 10h10 M3 20h1q3 0 4-6l1-6q1-5 4-5h2 M14 14l6 6M20 14l-6 6",
    up: "m6 15 6-6 6 6",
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
