<script lang="ts">
  import { onMount } from "svelte";
  let { id, preview = "" }: { id: string; preview?: string } = $props();
  let paper: HTMLCanvasElement;
  let failed = $state(false);

  // Local cover prints. No animation loop, external images or untrusted SVG.
  function print() {
    const c = paper.getContext("2d");
    if (!c) return;
    const W = 1200,
      H = 500;
    paper.width = W;
    paper.height = H;
    let seed = 391;
    for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    function noise() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const midi = id === "world.midi-clip",
      score = id === "world.musicxml-score";
    const glow = c.createRadialGradient(745, 172, 40, 640, 174, 790);
    glow.addColorStop(0, score ? "#4a4256" : midi ? "#0c4247" : "#3e1737");
    glow.addColorStop(1, score ? "#12162c" : midi ? "#001720" : "#0c0920");
    c.fillStyle = glow;
    c.fillRect(0, 0, W, H);
    c.globalCompositeOperation = "lighter";
    const hue = c.createLinearGradient(0, 0, W, -60);
    const colors = score
      ? ["#4968b2", "#9984cd", "#b1b8ca", "#afa693", "#77484f"]
      : midi
        ? ["#105985", "#048f9c", "#29cda8", "#bbd65d", "#75b779"]
        : ["#462ade", "#943ff2", "#fa3857", "#ff7b32", "#ffce72"];
    colors.forEach((v, i) => hue.addColorStop(i / 4, v));
    if (midi) {
      for (let j = 0; j < 20; j++) {
        c.fillStyle = "#a7e6ff0b";
        c.fillRect(0, j * 26, W, 1);
        for (let i = 0; i < 36; i++) {
          const x = i * 36 - 12,
            y = 26 * j;
          if (noise() > 0.23) continue;
          c.globalAlpha = noise() * 0.7 + 0.16;
          c.fillStyle = hue;
          c.fillRect(x, y + 3, 34 * Math.ceil(noise() * 3), 18);
          c.fillStyle = "#f9ffa8";
          c.fillRect(x, y + 3, 3, 18);
        }
      }
    } else if (score) {
      c.strokeStyle = hue;
      c.fillStyle = hue;
      c.lineWidth = 2;
      for (let j = -1; j < 5; j++) {
        const rise = (x: number) => 100 + j * 149 + Math.sin(x * 0.006 + j * 0.4) * 58 - x * 0.18;
        for (let i = 0; i < 5; i++) {
          c.globalAlpha = 0.73;
          c.beginPath();
          for (let x = 0; x < W; x += 3) c.lineTo(x, rise(x) + i * 17);
          c.stroke();
        }
        for (let x = 30; x < W; x += 46 + Math.floor(noise() * 42)) {
          const y = rise(x) + Math.floor(noise() * 10) * 8.5;
          c.globalAlpha = 1;
          c.beginPath();
          c.ellipse(x, y, 12, 8, -0.4, 0, Math.PI * 2);
          c.fill();
          c.fillRect(x + 10, y - 56, 2, 56);
        }
      }
    } else {
      const phase = id === "world.tone-world" ? 0 : noise() * 5;
      const wave = (x: number, v: number) => {
        const t = x / W;
        const a = t * Math.PI;
        return (
          226 +
          Math.sin(a * 3.1 + v * 1.9 + phase) * 95 +
          Math.cos(a * 4.4 - v * 3.2) * 45 +
          Math.sin(v * 5.2 + a * 3.1) * (90 + 52 * Math.cos((8 * a) / 3)) +
          v * 63 * Math.cos(a * 5.75 - v * 2.7) -
          t * 30
        );
      };
      c.strokeStyle = hue;
      for (let n = 0; n < 200; n++) {
        const v = n / 199;
        c.lineWidth = n % 15 === 0 ? 1.7 : 1;
        c.globalAlpha = 0.22 + 0.17 * Math.sin(v * 13) ** 2;
        c.beginPath();
        for (let x = -4; x < W + 4; x += 3) c.lineTo(x, wave(x, v));
        c.stroke();
      }
      c.fillStyle = hue;
      for (let i = 0; i < 52000; i++) {
        const x = noise() * W,
          v = noise();
        const y = wave(x, v) + (noise() - 0.5) * Math.pow(noise(), 3) * 142;
        const d = noise() * 1.8;
        c.globalAlpha = noise() * 0.66;
        c.fillRect(x, y, d, d);
      }
    }
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = 1;
    const pixels = c.getImageData(0, 0, W, H);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const grain = (noise() - 0.5) * 20;
      for (let j = 0; j < 3; j++) pixels.data[i + j] += grain;
    }
    c.putImageData(pixels, 0, 0);
  }
  onMount(() => {
    if (!("IntersectionObserver" in window)) {
      print();
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        print();
      },
      { rootMargin: "140px" },
    );
    observer.observe(paper);
    return () => observer.disconnect();
  });
</script>

<canvas aria-hidden="true" bind:this={paper}></canvas>
{#if preview && !failed}
  <img loading="lazy" decoding="async" alt="" src={preview} onerror={() => (failed = true)} />
{/if}

<style>
  canvas,
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
  }
</style>
