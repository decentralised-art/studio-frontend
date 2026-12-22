// Offline end-to-end check of the built Studio adapter and the local DCN bridge.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const address = "0x" + "7".repeat(40);
const peer = "0x" + "8".repeat(40);
const implementation = "0x" + "9".repeat(40);
const project = "demo",
  token = randomBytes(32).toString("base64url");
const pending = { job_id: "j".repeat(24), state: "queued", retry_after_seconds: 1 };
const hash = (i) => "0x" + (i + 1).toString(16).padStart(64, "a");
const scope = {
  chain_id: 1,
  from_block: 10,
  to_block: 12,
  complete: false,
  evidence: "provider_reported",
  next_cursor: null,
};
const report = {
  ...scope,
  items: [],
  source: "trace_filter",
  cache_hit: true,
  anchor_hash: hash(92),
  recorded_at: 1778904050,
  checked: false,
};
function edge(i) {
  return {
    evidence_id: hash(i),
    trace_verification: checked ? "dual" : "single",
    block_number: 10,
    block_hash: hash(92),
    from: i === 0 ? peer : "0x" + (i + 1).toString(16).padStart(40, "b"),
    to: address,
    op: i === 2 ? "DELEGATECALL" : "CALL",
    trace_address: [i],
    trace_depth: 1,
    depth: 1,
    recorded_at: 1778904050,
    parent_evidence_id: null,
    source: "trace_filter",
    selector: "0xbeefface",
    success: i !== 1,
    reverted: i === 2 ? null : i === 1 || i === 3,
    tx_index: i,
    tx_hash: hash(40 + i),
  };
}

const out = process.env.DCN_SHOTS;
if (out) await mkdir(out, { recursive: true });
const state = await mkdtemp(join(tmpdir(), "studio-read-"));
const file = join(state, "client.json");
let checked = false,
  fetched = false,
  posts = 0,
  polls = 0;
const calls = [];
const api = createServer(async (req, res) => {
  const reply = (data, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  if (req.headers["x-dcn-contracts-key"] !== token || req.headers["x-dcn-project"] !== project)
    return reply({ code: "unauthorized" }, 401);
  const u = new URL(req.url, "http://127.0.0.1");
  const q = u.searchParams;
  calls.push([req.method, u.pathname]);
  if (u.pathname === "/chain/contracts/demand") {
    if (req.method === "POST") {
      let text = "";
      for await (const chunk of req) text += chunk;
      const body = JSON.parse(text);
      if (
        body.chain_id !== 1 ||
        body.address !== address ||
        body.from_block !== 10 ||
        body.to_block !== 12 ||
        body.direction !== "in" ||
        body.async !== true ||
        body.method !== "trace_filter"
      )
        return reply({ code: "invalid_request" }, 400);
      ++posts;
      if (posts === 1) {
        assert(!("verify_traces" in body || "proxy_address" in body));
        return reply(pending, 202);
      }
      assert.equal(body.verify_traces, true);
      if (posts === 2) {
        assert.equal(body.proxy_address, address);
        checked = true;
        return reply({ ...report, trace_verification: "dual", checked: true });
      }
      assert(!("proxy_address" in body));
      return reply({ code: "trace_disagreement" }, 409);
    }
    if (q.has("job_id")) {
      if (q.get("job_id") !== pending.job_id) return reply({ code: "job_not_found" }, 404);
      if (++polls === 1) return reply({ ...pending, state: "running" }, 202);
      fetched = true;
      return reply({ ...report, checked: true, cache_hit: false });
    }
    if (fetched && q.get("address") === address && q.get("direction") === "in" && !q.has("height"))
      return reply({ ...report, trace_verification: checked ? "dual" : "single" });
    return reply({ code: "not_indexed" }, 404);
  }
  if (
    u.pathname.startsWith("/chain/contracts/dependencies/") &&
    q.get("scope") === "demand" &&
    q.get("depth") === "1"
  ) {
    const root = u.pathname.split("/").at(-1),
      direction = q.get("direction");
    assert.equal(q.get("quality"), "true");
    const from = Number(q.get("from_block")),
      to = Number(q.get("to_block"));
    const covered = from === 11 || (fetched && root === address && direction === "in");
    const quality = {
      from_block: from,
      to_block: to,
      covered_blocks: covered ? to - from + 1 : 0,
      dual_blocks: 0,
      missing_ranges: covered ? [] : [{ from_block: from, to_block: to }],
      last_checked_at: covered ? report.recorded_at : null,
      proxy_history: [],
      static_edges: [],
      sources: [],
      truncated: false,
    };
    if (covered && checked && from === 10 && to === 12) {
      quality.dual_blocks = 3;
      quality.proxy_history = [10, 12].map((block_number, i) => ({
        address,
        block_number,
        block_hash: i ? report.anchor_hash : hash(91),
        kind: "eip1967",
        implementation: i ? implementation : peer,
        beacon: null,
        changed: i ? true : null,
        recorded_at: report.recorded_at,
      }));
      quality.static_edges.push({
        from: implementation,
        to: address,
        kind: "reference",
        source: "bytecode",
        block_number: 12,
      });
      quality.sources.push({
        address,
        origin: "solc_metadata",
        license: "MIT",
        source_hash: hash(7),
      });
    }
    if (from === 11) {
      quality.static_edges.push({
        from: peer,
        to: root,
        kind: "dependency",
        source: "catalogue:declared",
        block_number: 9,
        end_block: 13,
      });
      quality.sources.push({ address: root, origin: "unknown", source_hash: null, license: null });
    }
    const graph = {
      quality,
      ...scope,
      scope: "demand",
      direction,
      address: root,
      truncated: false,
      edges: [],
      cache_coverage: "none",
      from_block: Number(q.get("from_block")),
      to_block: Number(q.get("to_block")),
    };
    if (graph.from_block === 11) return reply({ ...graph, cache_coverage: "covered" });
    if (fetched && root === address && direction === "in")
      return reply({
        ...graph,
        cache_coverage: "covered",
        edges: q.has("cursor") ? [edge(8)] : Array.from({ length: 7 }, (_, i) => edge(i)),
        next_cursor: q.has("cursor") ? null : "opaque_c",
      });
    if (fetched && root === peer && direction === "out")
      return reply({ ...graph, edges: [edge(0)] });
    return reply(graph);
  }
  reply({ code: "unavailable" }, 404);
});
api.listen(0, "127.0.0.1");
await once(api, "listening");
await writeFile(file, JSON.stringify({ port: api.address().port, token, project }), {
  mode: 0o600,
});

const bind = createServer();
bind.listen(0, "127.0.0.1");
await once(bind, "listening");
const port = String(bind.address().port),
  origin = "http://127.0.0.1:" + port;
bind.close();
const studio = spawn(process.execPath, ["build/index.js"], {
  stdio: "ignore",
  env: {
    PATH: process.env.PATH,
    HOST: "127.0.0.1",
    PORT: port,
    ORIGIN: origin,
    DCN_LOCAL_DEMAND_CLIENT: file,
    SHUTDOWN_TIMEOUT: "1",
  },
});
async function adapterCheck() {
  const { DemandClient } = await import("decentralised-art/demand");
  const client = new DemandClient({
    baseUrl: origin + "/dcn",
    fetch: (url, options) => fetch(url, { ...options, headers: { ...options?.headers, origin } }),
  });
  const range = { chain_id: 1, from_block: 10, to_block: 12, direction: "in" };
  const graph = () => client.dependencies(address, { ...range, depth: 1, quality: true });
  const submit = (checks = {}) =>
    client.submit(
      { ...range, address, method: "trace_filter", ...checks },
      { async: true, allowRpc: true },
    );
  assert.equal((await graph()).quality.covered_blocks, 0);
  assert.equal(posts, 0);
  await client.wait(await submit());
  assert.equal((await graph()).quality.dual_blocks, 0);
  await client.wait(await submit({ verify_traces: true, proxy_address: address }), {
    requireDual: true,
  });
  const result = await graph();
  assert.equal(result.quality.dual_blocks, 3);
  assert.equal(result.quality.proxy_history[1].changed, true);
  assert.equal(result.quality.static_edges[0].from, implementation);
  assert.equal(result.quality.sources[0].license, "MIT");
  assert(!JSON.stringify(result).includes(token));
  await assert.rejects(submit({ verify_traces: true }), {
    status: 409,
    code: "trace_disagreement",
  });
  await assert.rejects(submit({ proxy_address: peer }), { status: 400, code: "invalid_request" });
  assert.equal(posts, 3);
  assert.equal(polls, 2);
  console.log(
    JSON.stringify({
      studio_adapter: "passed",
      reads: calls.length - posts,
      posts,
      polls,
      dual: result.quality.dual_blocks,
      proxy_samples: result.quality.proxy_history.length,
    }),
  );
}

let browser;
async function browserCheck() {
  const { chromium, expect } = await import("@playwright/test");
  browser = await chromium.launch({
    channel: process.env.DCN_CHROME_CHANNEL || undefined,
    args: [
      "--disable-background-networking",
      "--disable-sync",
      "--no-default-browser-check",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 1376, height: 890 },
    serviceWorkers: "block",
  });
  const errors = [];
  await context.routeWebSocket("**/*", (route) => route.close());
  await context.route("**/*", (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (u.origin !== origin && u.protocol !== "data:" && u.protocol !== "blob:") {
      errors.push("unexpected network");
      return route.abort();
    }
    if (JSON.stringify(req.headers()).includes(token)) errors.push("credential");
    return route.continue();
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = async (label) => {
    if (out) await page.screenshot({ path: join(out, label + ".png") });
  };
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const shown = async (text) =>
    expect(page.getByText(text, { exact: false }).first()).toBeVisible({ timeout: 10000 });
  const width = async () =>
    assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  await page.goto(
    origin + "/explore?chain=1&address=" + address + "&direction=in&from_block=10&to_block=12",
  );
  await shown("No cached matches");
  await shot("missing");
  assert.deepEqual(calls[0], ["GET", "/chain/contracts/demand"]);
  assert.equal(posts, 0);
  await click("Fetch missing traces");
  await shown("Waiting for traces");
  await shown("Range cached");
  await shown(hash(0));
  await width();
  await shot("graph");
  assert.equal(posts, 1);
  assert.equal(polls, 2);
  await click("Next peers");
  await shown(hash(5));
  await click("Previous peers");
  await page.locator("button.frame").nth(1).click();
  await shown("This attempt failed");
  await page.locator("button.frame").nth(2).click();
  await shown("Missing parent frames");
  await page.locator("button.frame").nth(3).click();
  await shown("An ancestor reverted");
  await click("Next page");
  await shown(hash(8));
  await click("Previous page");
  await shown(hash(0));
  await click("Open peer");
  await shown("Other cached traces");
  assert.equal(new URL(page.url()).searchParams.get("direction"), "out");
  await page.goBack();
  await shown(hash(0));
  await page.getByLabel("Compare two trace sources").check();
  await page.getByLabel("Sample proxy at #12").check();
  assert.equal(posts, 1);
  await click("Run checks");
  await shown("3 checked by two sources");
  await shown("Two sources agree");
  await shown("Static links · 1");
  await page.getByText("Proxy history · 2 samples").click();
  await shown("Changed since prior sample");
  await page.getByText("Sources and licenses · 1").click();
  await shown("Declared license · MIT");
  await width();
  await shot("proxy");
  await page.getByText("Sources and licenses · 1").click();
  await page.getByText("Proxy history · 2 samples").click();
  await page.locator("button.static").click();
  await shown("A reference can exist");
  await width();
  await shot("static");
  await page.locator("button.frame:not(.static)").first().click();
  await shown("Two sources agree");
  await page.getByLabel("Compare two trace sources").check();
  await click("Run checks");
  await shown("HTTP 409 · trace_disagreement");
  assert.equal(posts, 3);
  await click("Check cache");
  await shown("Two sources agree");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText("Proxy history · 2 samples").click();
  await page.getByText("Sources and licenses · 1").click();
  await width();
  await shot("mobile");
  await page.getByLabel("From block").fill("11");
  await page.getByLabel("To block").fill("");
  await click("Check cache");
  await shown("No matching frames");
  await shown("Start block");
  await shown("End block (exclusive)");
  await page.getByText("Sources and licenses · 0").click();
  await shown("License unknown");
  await page.getByLabel("To block").fill("79");
  await click("Check cache");
  await shown("ascending range");
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.getByRole("link", { name: "PT Studio", exact: true }).click();
  await page.waitForURL(origin + "/studio**");
  await page.locator(".studio").first().waitFor({ timeout: 17000 });
  await shot("pt");
  await page.getByRole("link", { name: "Explorer", exact: true }).first().click();
  await page.waitForURL(origin + "/explore**");
  await shown("Contract connections");
  await shown("No cached matches");
  await shot("home");
  const gap = await page.evaluate(() => {
    const heading = document.querySelector(".traceForm h2").getBoundingClientRect();
    const input = document.querySelector(".traceForm label").getBoundingClientRect();
    return input.top - heading.bottom;
  });
  assert(gap >= 0 && gap < 28, "Unexpected spacing above the address field");
  await page.goto(origin + "/api-reference#contracts-demand");
  await shown("Local contracts · Trace quality");
  await shown("verify_traces");
  await shown("proxy_address");
  await shown("X-DCN-Project");
  assert.deepEqual(errors, []);
  assert.equal(posts, 3);
  console.log("Studio offline UI passed", { reads: calls.length - posts, posts, polls, gap });
}

try {
  for (let n = 0; n < 300; n++) {
    if (studio.exitCode !== null) throw Error("Local Studio build did not start");
    if ((await fetch(origin + "/dcn/config").catch(() => null))?.ok) break;
    await wait(100);
  }
  if (process.argv.includes("--adapter-only")) await adapterCheck();
  else await browserCheck();
} finally {
  await browser?.close();
  if (studio.exitCode === null) {
    const exited = once(studio, "exit");
    studio.kill("SIGTERM");
    await exited;
  }
  api.closeAllConnections();
  api.close();
  await rm(state, { recursive: true, force: true });
}
