import { createHash } from "node:crypto";

// Hash the template's theme initializer and
// SvelteKit bootstrap before SEO insertion. No fetched contract data enters
// either Explorer document. Keep arbitrary inline scripts and event handlers disabled.
export function explorerScriptHashes(html: string): string[] {
  const sources = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map((match) => match[1]);
  const theme = sources.find((source) =>
    source.includes('localStorage.getItem("hypermusic-theme")'),
  );
  const boot = sources.find(
    (source) =>
      /^\s*\{\s*__sveltekit_\w+\s*=\s*\{/.test(source) &&
      source.includes("document.currentScript.parentElement"),
  );
  return [theme, boot].flatMap((source) =>
    source
      ? [
          "'sha256-" +
            createHash("sha256").update(source.replace(/\r\n?/g, "\n")).digest("base64") +
            "'",
        ]
      : [],
  );
}

export function hardenExplorerResponse(
  response: Response,
  page: { url: URL; dev: boolean; hashes: string[]; worlds?: boolean } | null,
) {
  const directives = [
    "default-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ];
  if (page) {
    // All reads are same-origin. Permit Vite's WebSocket only in local dev.
    const { url, dev, hashes } = page;
    const hmr =
      dev && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
        ? " " + (url.protocol === "https:" ? "wss://" : "ws://") + url.host
        : "";
    directives.push(
      ["script-src 'self'", ...hashes].join(" "),
      "script-src-attr 'none'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'" + hmr,
      "worker-src 'none'",
      ...(page.worlds ? ["frame-src 'self' blob:", "media-src 'self' blob: data:"] : []),
    );
  }
  // Creating a fresh response also handles immutable redirect headers.
  const secured = new Response(response.body, response);
  const headers = secured.headers;
  headers.append("Content-Security-Policy", directives.join("; "));
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Cache-Control", "no-store");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=()",
  );
  return secured;
}
