// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { handle } from "../src/hooks.server";
import { explorerScriptHashes, hardenExplorerResponse } from "../src/lib/server/explorerHeaders";

const template = readFileSync("src/app.html", "utf8");
const bootstrap =
  "\n { __sveltekit_local = {base: ''}; const element = document.currentScript.parentElement; }\n";
const html = template.replace("%sveltekit.body%", "<script>" + bootstrap + "</script>");
const origin = "http://127.0.0.1:5198";
const hash = (script: string) =>
  "'sha256-" + createHash("sha256").update(script).digest("base64") + "'";
type RequestEvent = Parameters<typeof handle>[0]["event"];

async function render(route: string) {
  const event = {
    url: new URL(origin + "/studio-base" + route),
    route: { id: route },
  } as RequestEvent;
  return handle({
    event,
    resolve: async (_event, options) => {
      if (route.startsWith("/dcn/"))
        return Response.json({ message: "Not available" }, { status: 404 });
      const output = await options?.transformPageChunk?.({ html, done: true });
      return new Response(output, { headers: { "content-type": "text/html" } });
    },
  });
}

describe("Explorer response policy", () => {
  it.each(["/", "/explore", "/dcn/[...path]"])(
    "isolates %s including error responses",
    async (route) => {
      const { headers } = await render(route);
      expect(headers.get("x-frame-options")).toBe("DENY");
      expect(headers.get("referrer-policy")).toBe("no-referrer");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("cache-control")).toBe("no-store");
      expect(headers.get("cross-origin-resource-policy")).toBe("same-origin");
      expect(headers.get("permissions-policy")).toContain("microphone=()");
      expect(headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    },
  );

  it("allows the two CSR bootstrap scripts and retains the SEO markup", async () => {
    const response = await render("/explore");
    const csp = response.headers.get("content-security-policy");
    const theme = template.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    if (!theme) throw Error("Missing theme script");
    expect(csp).toContain("script-src 'self' " + hash(theme) + " " + hash(bootstrap) + ";");
    expect(csp).toContain("script-src-attr 'none'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(await response.text()).toContain("data-seo-fallback");
    expect(explorerScriptHashes("<script>unused()</script>")).toEqual([]);
  });

  it("recognizes mixed-case script tags without allowing unrelated inline code", () => {
    const scripts = `<SCRIPT>unused()</SCRIPT><ScRiPt>${bootstrap}</sCrIpT>`;
    expect(explorerScriptHashes(scripts)).toEqual([hash(bootstrap)]);
  });

  it("keeps live connections on the same origin and permits local HMR in development", () => {
    for (const dev of [true, false]) {
      const url = new URL(origin);
      const response = hardenExplorerResponse(new Response("html"), { url, dev, hashes: [] });
      expect(response.headers.get("content-security-policy")?.split("; ")).toContain(
        dev ? "connect-src 'self' ws://127.0.0.1:5198" : "connect-src 'self'",
      );
    }
  });

  it("retains the API's status and body without document privileges", async () => {
    const response = await render("/dcn/[...path]");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ message: "Not available" });
    const csp = response.headers.get("content-security-policy");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain("script-src");
  });

  it("reserves the frame permission for the World viewer", async () => {
    const home = await render("/");
    expect(home.headers.get("content-security-policy")).toContain("frame-src 'self' blob:");
    const graph = await render("/explore");
    expect(graph.headers.get("content-security-policy")).not.toContain("frame-src");
  });
  it.each(["/studio", "/documentation"])("leaves %s untouched", async (route) => {
    const { headers } = await render(route);
    expect(headers.has("content-security-policy")).toBe(false);
    expect(headers.has("cache-control")).toBe(false);
  });
});
