// Start the isolated demo with PT, or run with DCN_UI_PORT=5198 against the read-only Sepolia server.
import { chromium, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
const origin = "http://127.0.0.1:" + Number(process.env.DCN_UI_PORT || 5197);
const checkProfile = process.env.DCN_CHECK_PROFILE === "1";
if (checkProfile)
  assert.equal(origin, "http://127.0.0.1:5207", "Only use the isolated test instance for writes");
const writes = [];
const output = process.env.DCN_SHOTS;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.DCN_CHROME_CHANNEL || undefined,
  args: ["--disable-sync", "--disable-background-networking", "--disable-webgl"],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 1010 },
  permissions: ["clipboard-read", "clipboard-write"],
});
page.setDefaultTimeout(10000);
const errors = [],
  forbidden = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (m) => {
  if (/content security policy/i.test(m.text()) && m.type() === "error")
    errors.push(m.text().slice(0, 200));
});
await page.route("**/*", (route) => {
  const req = route.request(),
    url = new URL(req.url());
  if (url.origin === origin && req.method() === "GET") return route.continue();
  if (
    checkProfile &&
    url.origin === origin &&
    req.method() === "POST" &&
    !url.search &&
    /^\/services\/(auth\/(demo-login|logout)|social\/(un)?follow)$/.test(url.pathname)
  ) {
    writes.push(url.pathname);
    return route.continue();
  }
  if (["data:", "blob:"].includes(url.protocol)) return route.continue();
  forbidden.push([req.method(), url.origin, url.pathname]);
  return route.abort();
});
const shot = async (label) => {
  if (output) await page.screenshot({ path: join(output, label + ".png") });
};
const button = (name) => page.getByRole("button", { name, exact: true });
async function nav(name) {
  const link = page.getByRole("link", { name, exact: true }).first();
  const url = new URL(await link.getAttribute("href"), page.url());
  await link.click();
  await expect(page).toHaveURL(url.href);
  await expect(link).toHaveAttribute("aria-current", "page");
}
const post = (name) => page.getByRole("article", { name, exact: true });
const width = async () =>
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
try {
  const c = await (await page.request.get(origin + "/dcn/config")).json();
  assert(c.live || c.demo);
  const live = !!c.live;
  if (checkProfile) assert(c.demo && !live);
  const name = live ? "Canon" : "Afterimage";
  const first = await page.goto(origin + "/");
  assert.match(first.headers()["content-security-policy"], /frame-src 'self'/);
  await expect(post(name)).toBeVisible({ timeout: 36000 });
  await expect(post(name)).toContainText(live ? "Melody" : "Prism");
  await expect(post("Tone World")).toBeVisible();
  if (!live) {
    await expect(post("local_line")).toContainText("local_add");
    await expect(post("local_line")).toContainText("Smart contract");
    await expect(post("local_line")).toContainText("PT Workshop");
    await expect(post(name)).toContainText("Afterimage Lab");
    await expect(post("Tone World")).toContainText("DCN worlds");
    await expect(
      post("local_line").getByRole("link", { name: "Open in PT Studio" }),
    ).toHaveAttribute("href", /network_kind=connector&network_id=local_line/);
  }
  await expect(
    page.getByRole("link", { name: "Performative transactions", exact: true }),
  ).toHaveCount(0);
  await page.waitForTimeout(300);
  await shot("social");
  for (const w of [1200, 1032, 845, 740, 390, 320]) {
    await page.setViewportSize({ width: w, height: 850 });
    await width();
    if (w === 390) await shot("phone");
    if (w < 650) assert((await page.locator(".navRail").boundingBox()).height < 125);
  }
  await page.setViewportSize({ width: 1350, height: 935 });
  await button("Copy link to Tone World").click();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    origin + "/?world=world.tone-world",
  );
  await button("Save Tone World").click();
  await button("Save " + name).click();
  if (!live) await button("Save local_line").click();
  await post("Tone World").locator(".author a").click();
  if (live) {
    await expect(page).toHaveURL(origin + "/?by=dcn");
    await expect(page.locator(".profile .follow")).toHaveCount(0);
  } else {
    await expect(page).toHaveURL(/by=user%3A0x[a-f0-9]{40}$/);
    await page.locator(".profile .follow").click();
    await expect(page.getByRole("dialog")).toContainText("Sign in to follow DCN worlds");
    assert.deepEqual(writes, []);
    if (checkProfile) {
      await page.locator("dialog[open] .demoLogin").click();
      await button("Sign out").waitFor();
      const follow = page.locator(".profile .follow");
      await expect(follow).toBeEnabled();
      // A repeated local test may have stopped before its cleanup.
      if ((await follow.getAttribute("aria-pressed")) === "true") {
        await follow.click();
        await expect(follow).toHaveAttribute("aria-pressed", "false");
      }
      await follow.click();
      await expect(follow).toHaveAttribute("aria-pressed", "true");
      assert(writes.includes("/services/social/follow"));
      await nav("Following");
      await expect(page.locator("article")).toHaveCount(3);
      await shot("following");
    } else await page.keyboard.press("Escape");
  }
  await nav("Saved");
  await expect(page.locator("article")).toHaveCount(live ? 2 : 3);
  await page.reload();
  await expect(post(name)).toBeVisible({ timeout: 36000 });
  await expect(page.locator("article")).toHaveCount(live ? 2 : 3);
  await nav("Following");
  expect(await page.evaluate(() => localStorage.getItem("dcn.social.following.1"))).toBeNull();
  if (checkProfile) {
    await expect(post("Tone World")).toBeVisible();
    await button("Sign out").click();
    await expect(page.locator(".sessionStrip .demoLogin")).toBeEnabled();
    await expect(page.locator("article")).toHaveCount(0);
    await page.evaluate(() => localStorage.clear());
    await page.context().clearCookies();
    await page.reload();
    await page.locator(".sessionStrip .demoLogin").click();
    await expect(page.locator("article")).toHaveCount(3);
    await post("Tone World").locator(".author a").click();
    await page.getByText("View full profile").click();
    await expect(page).toHaveURL(/\/u\/0x[a-f0-9]{40}$/);
    await expect(button("Unfollow")).toBeVisible();
    await shot("profile");
    await button("Unfollow").click();
    await expect(button("Follow")).toBeVisible();
    assert(writes.includes("/services/social/unfollow"));
    await page.getByText("View works in Explorer").click();
    await expect(page.locator(".profile .follow")).toHaveAttribute("aria-pressed", "false");
    await nav("Following");
    await expect(page.getByText("Follow your first account")).toBeVisible();
    await button("Sign out").click();
    await expect(page.locator(".sessionStrip .demoLogin")).toBeEnabled();
  } else {
    await expect(page.locator("article")).toHaveCount(0);
    if (!live) await expect(page.getByText("Sign in to see who you follow")).toBeVisible();
  }
  await nav("Accounts");
  await expect(page.locator(".directory")).toContainText("Deployer");
  if (!live) await expect(page.locator(".directory")).toContainText("Local reader");
  await nav("Discover");
  await page.keyboard.press("/");
  const search = page.getByRole("searchbox");
  await expect(search).toBeFocused();
  await search.fill(live ? "Melody" : "Prism");
  await expect(post(name)).toBeVisible();
  await expect(post("Tone World")).toHaveCount(0);
  await search.fill("0xf9ab4ca399a1e904ed18bb4e4005dc92021c9eb6");
  await expect(page.locator(".lookup")).toHaveAttribute("href", /address=0xf9ab4/);
  await search.fill("");
  await nav("Smart contracts");
  await expect(post(name)).toBeVisible();
  await expect(post("Tone World")).toHaveCount(0);
  if (!live) {
    await expect(post("local_line")).toBeVisible();
    await page.goto(origin + "/?kind=pt");
    await expect(post("local_line")).toBeVisible();
    await expect(post(name)).toBeVisible();
  }
  await nav("Worlds");
  await expect(page).toHaveURL(origin + "/?kind=worlds");
  await expect(page.locator(".gridMode article")).toHaveCount(3);
  await button("Switch to light theme").click();
  await page.waitForTimeout(320);
  await shot("worlds-light");
  await button("One by one").click();
  await expect(page.locator(".gridMode")).toHaveCount(0);
  const frame = page.frameLocator(".world-dialog iframe");
  await button("Open Tone World").click();
  await expect(frame.locator("#nowPlaying")).toContainText("Duration");
  await expect(frame.locator("#loadingStatus")).toBeHidden();
  await frame.locator("main").click();
  await expect(frame.locator("#nowPlaying")).toContainText("Time Remaining");
  await frame.locator("main").click();
  await expect(frame.locator("#nowPlaying")).toContainText("Duration");
  await button("Close World").click();
  await expect(page).toHaveURL(origin + "/?kind=worlds");
  await button("Open MIDI World").click();
  await expect(frame.locator(".roll-note")).toHaveCount(16);
  await button("Play sample").click();
  await button("Stop").click();
  await button("Close World").click();
  await expect(page).toHaveURL(origin + "/?kind=worlds");
  await button("Open MusicXML Score World").click();
  await expect(frame.locator(".score-osmd svg").first()).toBeVisible({ timeout: 12500 });
  await shot("score");
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  if (!live) {
    await nav("Smart contracts");
    await post("local_line").getByRole("link", { name: "Open in PT Studio" }).click();
    await expect(page.locator(".studio").first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator("body")).toContainText("local_line", { timeout: 15000 });
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(forbidden, []);
  console.log(
    "OK",
    live ? "Sepolia" : "local PT + EVM",
    "social feed, roles, save, links, search, responsive layouts, themes, three local worlds. No external browser requests.",
    checkProfile
      ? "Services sign-in, follow after clearing browser storage, profile unfollow, logout."
      : "Read-only check.",
  );
} catch (e) {
  await shot("error");
  console.log(
    errors,
    forbidden,
    page.url(),
    (await page.locator("body").innerText()).slice(0, 490),
  );
  throw e;
} finally {
  await browser.close();
}
