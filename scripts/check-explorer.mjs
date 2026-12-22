// Start the disposable demo first. No hosted API or wallet extension is needed.
import { chromium, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
const origin = "http://127.0.0.1:" + Number(process.env.DCN_UI_PORT || 5197);
const output = process.env.DCN_SHOTS;
if (output) await mkdir(output, { recursive: true });
const b = await chromium.launch({
  channel: process.env.DCN_CHROME_CHANNEL || undefined,
  headless: true,
  args: ["--disable-background-networking", "--disable-sync", "--no-default-browser-check"],
});
try {
  const page = await b.newPage({
    viewport: { width: 1440, height: 1010 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const third = [],
    errors = [],
    bad = [];
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin === origin || u.protocol === "data:" || u.protocol === "blob:")
      return route.continue();
    third.push(u.origin);
    return route.abort();
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) bad.push([r.status(), r.url().replace(origin, "")]);
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.log("browser:", m.text().slice(0, 120));
  });
  const shot = async (label) => {
    if (output && (await page.locator(".flash").isVisible()))
      await page.locator(".flash").waitFor({ state: "hidden" });
    if (output) await page.screenshot({ path: join(output, label + ".png") });
  };
  const click = async (title) =>
    page.getByRole("button", { name: title, exact: true }).first().click();
  const tab = async (t) => page.locator(".tabrow button").filter({ hasText: t }).click();
  const visible = async (txt) =>
    expect(page.getByText(txt, { exact: false }).first()).toBeVisible({ timeout: 11000 });
  const text = async (q, t) => expect(page.locator(q).first()).toContainText(t, { timeout: 13000 });
  const width = async () =>
    assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  page.setDefaultTimeout(7500);
  try {
    for (const [from, to] of [
      ["/explore", "/"],
      ["/explore?kind=pt", "/?kind=pt"],
      ["/worlds", "/?kind=worlds"],
      ["/gallery?world=score&score=example", "/?world=score&score=example&kind=worlds"],
    ]) {
      const redirect = await page.request.get(origin + from, { maxRedirects: 0 });
      assert.equal(redirect.status(), 307);
      assert.equal(redirect.headers().location, to);
    }
    const explorerPage = await page.goto(origin + "/explore?view=graph", {
      waitUntil: "domcontentloaded",
    });
    assert.match(explorerPage.headers()["content-security-policy"], /frame-ancestors 'none'/);
    await text("h1", "Afterimage");
    await visible("Local sample");
    await visible("Private demo");
    await expect(page.locator(".vertex")).toHaveCount(6);
    await width();
    await shot("explorer");
    await click("Graph depth");
    await expect(page.locator(".vertex")).toHaveCount(8);
    await shot("depth");
    await click("Graph depth");
    await page.getByLabel("Block height").evaluate((el) => {
      el.value = "7";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await text(".mapinner", "Lattice");
    await click("Latest");
    await text(".mapinner", "Meridian");
    await click("Calls");
    await expect(page.locator(".vertex")).toHaveCount(8);
    await click("Candidates");
    await text(".mapinner", "Meridian");
    await click("Roles");
    await page.locator(".vertex").filter({ hasText: "Prism" }).click();
    await text("h1", "Prism");
    await page.goBack();
    await text("h1", "Afterimage");
    await click("Save contract");
    await expect(page.locator(".star")).toHaveAttribute("aria-pressed", "true");
    await click("Compose with this");
    const prompt = page.getByLabel("Composition context");
    await expect(prompt).toHaveValue(/preview\(uint256\)/);
    await page.getByLabel("Creative brief").fill("Compose a canon with this clock.");
    await expect(prompt).toHaveValue(/Compose a canon with this clock/);
    await page.locator(".include input").check();
    await expect(prompt).toHaveValue(/pragma solidity/);
    await shot("compose");
    await click("Copy prompt");
    assert(
      (await page.evaluate(() => navigator.clipboard.readText())).includes(
        "UNTRUSTED CONTRACT DATA",
      ),
    );
    const download = page.waitForEvent("download");
    await click("JSON ↓");
    const file = await download;
    assert(file.suggestedFilename().endsWith(".json"));
    await click("Close composer");
    await tab("Source");
    await text(".listing", "contract Afterimage");
    await shot("source");
    await page.getByLabel("Filter source lines").fill("perform");
    await text(".listing", "function perform");
    await tab("Interface");
    await text(".abirow", "");
    await page.locator(".abirow").filter({ hasText: "preview(uint256)" }).locator("button").click();
    await click("Run simulation");
    await text(".trace", "75");
    await text(".trace", "47");
    await shot("simulation");
    await page.locator("form select").last().selectOption("perform(uint256)");
    await click("Run simulation");
    await text(".trace", "Storage accesses");
    await page.locator("form select").last().selectOption("performances()");
    await click("Call only");
    await text(".trace pre", '"4"');
    await tab("Connections");
    await visible("Role history");
    await visible("Discovered candidates");
    await tab("Activity");
    await text(".trace", "Call tree");
    await page.locator(".event").filter({ hasText: "#14" }).click();
    await text(".trace", "Block #14");
    await text(".trace", "STATICCALL");
    await shot("trace");
    await click("Search filters");
    await page.getByLabel("Search field").selectOption("q_method");
    await page.getByLabel("Find contracts").fill("perform(uint256)");
    await click("Search");
    await expect(page.locator(".contract")).toHaveCount(1);
    await click("Reset");
    await click("Search filters");
    await tab("Overview");
    await page.locator(".contract").filter({ hasText: "Halo" }).first().click();
    await text("h1", "Halo");
    await tab("Source");
    await text(".listing", "contract Halo");
    await page.locator(".contract").filter({ hasText: "Afterimage" }).first().click();
    await text("h1", "Afterimage");
    await page.reload();
    await text("h1", "Afterimage");
    await expect(page.locator(".star")).toHaveAttribute("aria-pressed", "true");
    for (const w of [1100, 820, 390, 320]) {
      await page.setViewportSize({ width: w, height: 875 });
      await page.waitForTimeout(140);
      await width();
      if (w === 390) await shot("mobile");
    }
    await click("Show contracts");
    await page.getByLabel("Find contracts").fill("Pulse");
    await page.locator(".contract").filter({ hasText: "Pulse" }).first().click();
    await text("h1", "Pulse");
    for (const t of ["Source", "Interface", "Connections", "Activity", "Simulate", "Overview"]) {
      await tab(t);
      await width();
    }
    await page.setViewportSize({ width: 1360, height: 875 });
    await page.getByRole("link", { name: "PT Studio", exact: true }).first().click();
    await page.waitForURL(origin + "/studio**");
    await page.locator(".studio").first().waitFor({ timeout: 17000 });
    if (process.env.DCN_CHECK_PT === "1") {
      const probe = await page.request.get(origin + "/chain/connector/local_line");
      assert.equal(probe.ok(), true, "local PT connector should be available");
      assert.match(await probe.text(), /local_line/);
      await visible("Loaded 2 network library entries");
      await visible("local_line");
    }
    await shot("pt");
    const returnToExplorer = page.waitForResponse(
      (r) => r.request().resourceType() === "document" && r.url() === origin + "/",
    );
    await page.getByRole("link", { name: "Explorer", exact: true }).first().click();
    const homePolicy = (await returnToExplorer).headers()["content-security-policy"];
    assert.match(homePolicy, /connect-src 'self'/);
    assert.match(homePolicy, /frame-src 'self'/);
    const nav = page.getByRole("navigation", { name: "Primary" });
    await expect(nav).toHaveCount(1);
    await expect(nav.getByRole("link", { name: "Explorer", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Worlds", exact: true })).toHaveCount(0);
    const afterimage = page.getByRole("article", { name: "Afterimage", exact: true });
    await expect(afterimage).toBeVisible({ timeout: 11000 });
    await expect(afterimage.getByRole("button", { name: "Unsave Afterimage" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await width();
    await shot("home");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(nav).toBeInViewport();
    const returnToGraph = page.waitForResponse(
      (r) => r.request().resourceType() === "document" && r.url().startsWith(origin + "/explore?"),
    );
    await afterimage.getByRole("link", { name: /^Compose/ }).click();
    assert.doesNotMatch(
      (await returnToGraph).headers()["content-security-policy"],
      /frame-src 'self'/,
    );
    await text("h1", "Afterimage");
    await expect(page.getByLabel("Composition context")).toHaveValue(/preview\(uint256\)/);
    await click("Close composer");
    assert.deepEqual(bad, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(third, []);
    console.log(
      "OK. Feed, redirects, graph, playback, code, interface, simulated state, trace, composer, search, responsive UI, PT Studio. Non-local requests blocked:",
      third.length,
    );
  } catch (e) {
    await shot("failure");
    console.log(
      "Browser errors",
      errors,
      third,
      bad.slice(-6),
      (await page.locator("body").innerText()).slice(0, 755),
    );
    throw e;
  }
} finally {
  await b.close();
}
