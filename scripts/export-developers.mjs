// Extract the protected, client-rendered Studio panel for a same-origin gateway.
// The output directory must be new. No sockets, backend requests or session data.
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Server } from "../build/server/index.js";
import { manifest } from "../build/server/manifest.js";

const target = process.argv[2];
if (!target) throw new Error("Specify a new output directory.");
const server = new Server(manifest);
await server.init({ env: {} });
const response = await server.respond(new Request("http://127.0.0.1/developers"), {
  getClientAddress: () => "127.0.0.1",
});
const csp = response.headers
  .get("content-security-policy")
  ?.replace("frame-ancestors 'none'; ", "");
if (!response.ok || !csp?.includes("connect-src 'self'") || csp.split("'sha256-").length !== 3)
  throw new Error("Expected Studio's protected page and script hashes.");
const shell = (await response.text())
  .replace('<html lang="en">', '<html lang="en" data-private-developers>')
  .replace(
    /<meta\s+http-equiv="Content-Security-Policy"[^>]+\/>/,
    `<meta http-equiv="Content-Security-Policy" content="${csp}"/><meta name="referrer" content="no-referrer"/>`,
  )
  .replace(/<meta [^>]+data-seo-fallback \/>/g, "")
  .replace(/<link rel="icon"[^>]+\/>/, '<link rel="icon" href="data:,"/>');
if (
  !shell.includes("data-private-developers") ||
  !shell.includes(csp) ||
  /https?:\/\//i.test(shell)
)
  throw new Error("Unexpected developer shell.");
await mkdir(target);
await cp(new URL("../build/client/_app", import.meta.url), join(target, "_app"), {
  recursive: true,
  filter: (src) => !/\.(br|gz)$/.test(src),
});
await writeFile(join(target, "developers.html"), shell);
