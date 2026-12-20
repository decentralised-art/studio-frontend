// Manual integration test. Start explorer:sepolia first. Only the local server
// performs the public reads. The browser has no wallet or external access.
import { chromium, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
const base = "http://127.0.0.1:" + Number(process.env.DCN_UI_PORT || 5198);
const address = "0xf9Ab4cA399A1e904Ed18bb4E4005dc92021C9eB6";
const expected = "0x6d3b353dc071c2d7c20a795b74056ee9189168e3";
const output = process.env.DCN_SHOTS;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.DCN_CHROME_CHANNEL || undefined,
  headless: true,
  args: ["--disable-background-networking", "--disable-sync"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1010 } });
  page.setDefaultTimeout(30000);
  const errors = [];
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === base) return route.continue();
    errors.push("external request");
    return route.abort();
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()]);
  });
  const shot = async (label) => {
    if (output) await page.screenshot({ path: join(output, label + ".png") });
  };
  const click = (name) => page.getByRole("button", { name, exact: true }).first().click();
  const tab = (name) => page.locator(".tabrow button").filter({ hasText: name }).click();
  const contains = (s, t) => expect(page.locator(s).first()).toContainText(t, { timeout: 25000 });
  const nextInspection = () =>
    page.waitForResponse((r) => r.url().startsWith(base + "/dcn/sepolia/"));
  const response = nextInspection();
  page.on("console", (m) => {
    if (m.type() === "error" && /content security policy/i.test(m.text()))
      errors.push("CSP prevented loading");
  });
  const doc = await page.goto(
    base + "/explore?chain=11155111&address=" + address + "&tab=overview",
  );
  const inspection = await response;
  for (const resource of [doc, inspection]) {
    const headers = resource.headers();
    assert.equal(headers["x-frame-options"], "DENY");
    assert.equal(headers["referrer-policy"], "no-referrer");
    assert.equal(headers["x-content-type-options"], "nosniff");
    assert.match(headers["cache-control"], /no-store/);
    assert.match(headers["content-security-policy"], /frame-ancestors 'none'/);
  }
  assert.match(doc.headers()["content-security-policy"], /connect-src 'self'/);
  const snap = await inspection.json();
  assert(snap.live && snap.address === address.toLowerCase(), snap.message);
  assert.equal(snap.source.provider, "Sourcify");
  assert.equal(snap.source.match, "exact_match");
  assert.equal(snap.source.contractName, "Canon");
  assert(snap.source.files.some((x) => x.path === "Afterimage.sol"));
  assert(
    snap.discovery.findings.some(
      (f) => f.address === expected && f.evidence === "source()" && f.contract,
    ),
  );
  assert(snap.related.some((x) => x.name === "Melody" && x.address === expected));
  assert(snap.execution, "Expected deployment evidence. Got " + JSON.stringify(snap.issues));
  const archived = snap.execution.archived_at_block;
  if (archived) {
    assert.equal(
      process.env.DCN_CHECK_ARCHIVE,
      "1",
      "Live trace required unless explicitly testing the archive",
    );
    assert.match(snap.execution.evidence_source, /Archived PublicNode/);
    await contains(".strip", "Archived deployment");
    await contains(".inscontent", "Archived calls");
  }
  if (!archived) {
    assert(["PublicNode", "dRPC"].includes(snap.execution.trace_provider));
    await contains(".strip", snap.execution.trace_provider);
  }
  assert.equal(snap.execution.block_number, 12368761);
  assert.deepEqual(
    snap.execution.frames
      .filter((x) => x.op === "STATICCALL" && x.to === expected)
      .map((f) => f.method),
    ["phrase(uint8)", "publisher()"],
  );
  await contains("h1", "Canon");
  await contains(".mapinner", "Melody");
  await contains(".peek .active", "source.phrase");
  await expect(page.locator(".peek .active")).toBeInViewport();
  await shot("afterimage");
  await click("Switch to light theme");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.waitForTimeout(250);
  await shot("light");
  await click("Switch to dark theme");
  await click("Hide contracts");
  await click("Hide inspector");
  await click("Show contracts");
  await click("Show inspector");
  await click("Expand map");
  await expect(page.locator(".rmap.large")).toBeVisible();
  assert.deepEqual(await page.locator(".rmap").boundingBox(), {
    x: 0,
    y: 0,
    width: 1440,
    height: 1010,
  });
  await page.keyboard.press("Escape");
  await expect(page.locator(".rmap.large")).toHaveCount(0);
  await page.locator(".portrow").filter({ hasText: "publisher()" }).click();
  await contains(".peek .active", "source.publisher()");
  await page.locator(".portrow").filter({ hasText: "phrase(uint8)" }).click();
  await contains(".peek .active", "source.phrase");
  await click("Candidates");
  await contains(".mapinner", "source()");
  await shot("candidates");
  await tab("Source");
  await contains(".listing", "contract Canon");
  await shot("source");
  await page.getByLabel("Filter source lines").fill("publisher");
  await page.locator(".method").filter({ hasText: "score(uint8)" }).click();
  await expect(page.getByLabel("Filter source lines")).toHaveValue("");
  await contains(".listing .active", "function score");
  await tab("Connections");
  await contains(".trace", "phrase(uint8)");
  await contains(".trace", "publisher()");
  if (!archived) await contains("#contract-details", snap.execution.trace_provider);
  await shot("evidence");
  await tab("Call");
  await click("Try score(uint8)");
  await page.locator("#dcn-function").selectOption("perform(uint8)");
  await click("Try score(uint8)");
  await expect(page.locator("#dcn-function")).toHaveValue("score(uint8)");
  await click("Call only");
  await contains(".trace", "Return value");
  const score = JSON.parse(await page.locator(".trace pre").first().textContent());
  const [a, b] = score.map((x) => Buffer.from(x.slice(2), "hex"));
  assert.equal(a.length, 36);
  assert.equal(b.length, 36);
  assert.equal(a[0], 62);
  assert.deepEqual([...a.slice(-4)], [0, 0, 0, 0]);
  assert.deepEqual([...b.slice(0, 4)], [0, 0, 0, 0]);
  assert.deepEqual(
    [...b.slice(4)],
    [...a.slice(0, 32)].map((x) => x - 12),
  );
  await click("Decimal bytes");
  await expect(page.locator(".output code.decimal")).toHaveText([
    [...a].join(" "),
    [...b].join(" "),
  ]);
  await shot("score");
  await click("Compose with this");
  const prompt = await page.getByLabel("Composition context").inputValue();
  assert(
    prompt.includes("source()") && prompt.includes("11155111") && prompt.includes("phrase(uint8)"),
  );
  if (archived) assert(prompt.includes("Archived PublicNode"));
  else assert(prompt.includes(snap.execution.trace_provider + " trace_transaction"));
  await shot("compose");
  await click("Close composer");
  await tab("Overview");
  const related = nextInspection();
  await page.locator(".vertex").filter({ hasText: "Melody" }).click();
  const melody = await (await related).json();
  assert.equal(melody.source.match, "exact_match");
  assert(
    melody.discovery.findings.some((f) => f.evidence === "publisher()" && f.contract === false),
  );
  await contains("h1", "Melody");
  await contains(".mapinner", "Canon");
  await shot("melody");
  await click("Candidates");
  await expect(page.locator(".vertex")).toHaveCount(1);
  await tab("Connections");
  await contains("body", "no code");
  await page.goBack();
  await page.goBack();
  await contains("h1", "Canon");
  await page.setViewportSize({ width: 390, height: 854 });
  await page.waitForTimeout(300);
  await expect(page.locator(".peek .active")).toBeInViewport();
  await shot("mobile");
  await click("Show inspector");
  await expect(page.locator("dialog.floating")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog.floating")).not.toBeVisible();
  await page.setViewportSize({ width: 320, height: 690 });
  await page.waitForTimeout(250);
  await expect(page.locator(".peek .active")).toBeInViewport();
  assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  assert.deepEqual(errors, []);
  console.log(
    "OK. Sepolia",
    snap.discovery.block_number,
    snap.entry.name,
    snap.source.match,
    "→",
    melody.entry.name,
    melody.source.match,
    "·",
    snap.execution.tx_hash,
    archived ? "archive #" + archived : "live trace from " + snap.execution.trace_provider,
    "· score(62), 2 x 36 beats.",
  );
  if (output)
    await writeFile(
      join(output, "explorer.json"),
      JSON.stringify({ input: address, snap, melody, score }, null, 2) + "\n",
    );
} finally {
  await browser.close();
}
