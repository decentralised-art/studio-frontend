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
  await page.goto(base + "/explore?chain=11155111&address=" + address + "&tab=overview");
  const snap = await (await response).json();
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
  assert.equal(snap.execution.block_number, 12368761);
  assert.deepEqual(
    snap.execution.frames
      .filter((x) => x.op === "STATICCALL" && x.to === expected)
      .map((f) => f.method),
    ["phrase(uint8)", "publisher()"],
  );
  await contains("h1", "Canon");
  await contains(".mapinner", "Melody");
  await shot("afterimage");
  await click("Candidates");
  await contains(".mapinner", "source()");
  await shot("candidates");
  await tab("Source");
  await contains(".listing", "contract Canon");
  await shot("source");
  await tab("Connections");
  await contains(".trace", "phrase(uint8)");
  await contains(".trace", "publisher()");
  await shot("evidence");
  await tab("Call");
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
  await shot("score");
  await click("Compose with this");
  const prompt = await page.getByLabel("Composition context").inputValue();
  assert(
    prompt.includes("source()") && prompt.includes("11155111") && prompt.includes("phrase(uint8)"),
  );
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
  await shot("mobile");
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
