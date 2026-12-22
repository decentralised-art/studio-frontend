import { expect, test } from "@playwright/test";

const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lP8AAAAASUVORK5CYII=",
  "base64",
);

const worlds = ["Blue Line", "Another World"].map((name, index) => ({
  id: index === 0 ? "ab64c998-d4e7-4e92-9baf-98d8e693d796" : `world-${index + 1}`,
  slug: index === 0 ? "blue-line" : `world-${index + 1}`,
  name,
  version: "1.0.0",
  entryUrn: `/world-assets/world-${index + 1}/index.html`,
  runtime: "iframe",
  surfaces: ["world-page", "studio-plugin"],
  permissions: [],
  description: `${name} runs without connectors.`,
  preview: "assets/preview.png",
  previewUrn: `/world-assets/world-${index + 1}/assets/preview.png`,
  acceptedFormatHashes: [],
  acceptedConnectorSets: [],
  ownerId: "another-user",
  bundleHash: `bundle-${index + 1}`,
  manifestHash: `manifest-${index + 1}`,
  entryPath: "index.html",
  status: "active",
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
}));

test.beforeEach(async ({ page }) => {
  // Gallery tests need no contract backend. Exercise the independent Worlds fallback.
  await page.route("**/dcn/config", (route) =>
    route.fulfill({ status: 503, json: { message: "Index unavailable" } }),
  );
});

test("opens Worlds in a popup with Studio, fullscreen and close actions", async ({ page }) => {
  let connectorRequests = 0;
  let launchPreferenceRequests = 0;
  await page.route("**/services/worlds**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const world = worlds.find((item) => path.endsWith(`/worlds/${item.id}`));
    await route.fulfill({ json: world ?? worlds });
  });
  await page.route("**/services/world-assets/**", async (route) => {
    if (new URL(route.request().url()).pathname.endsWith("/world-launch.json")) {
      launchPreferenceRequests += 1;
      await route.fulfill({ json: { schemaVersion: 1, defaultView: "studio" } });
      return;
    }
    if (route.request().url().includes("preview.png")) {
      await route.fulfill({ status: 200, contentType: "image/png", body: image });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Independent World</title><main>World running without connectors</main>",
    });
  });
  if (!process.env.WORLD_USE_REAL_SDK) {
    await page.route("**/services/js/sdk/world-host.js", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/javascript",
        body: `export class DecentralisedArtClient { constructor() {} }
          export function createWorldHost() {
            return {
              worldUrl(url) { return url + '?worldChannel=test'; },
              pushState() {},
              dispose() {}
            };
          }`,
      });
    });
  }
  await page.route(/^https?:\/\/[^/]+\/chain\//, async (route) => {
    connectorRequests += 1;
    await route.abort();
  });

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Network works", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Blue Line" })).toBeVisible();
  await page.getByRole("button", { name: "Gallery" }).click();
  await expect(page.getByRole("button", { name: "Gallery" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Gallery launch must keep the same browsing page and its existing viewer.
  const pageCount = page.context().pages().length;
  await page.getByRole("button", { name: "Open Blue Line" }).click();
  await expect(page.getByRole("dialog", { name: "Blue Line" })).toBeVisible();
  expect(page.context().pages()).toHaveLength(pageCount);
  await page.getByRole("button", { name: "Close World" }).click();

  await page.getByRole("button", { name: "One by one" }).click();
  await expect(page.getByRole("button", { name: "One by one" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Open Blue Line" }).click();
  await expect(page.getByRole("dialog", { name: "Blue Line" })).toBeVisible();
  await expect(
    page.frameLocator(".world-dialog iframe").getByText("World running without connectors"),
  ).toBeVisible();
  const studioAction = page.getByRole("link", { name: "Open in Studio" });
  await expect(studioAction).toHaveAttribute("href", `/studio?world=${worlds[0].id}`);
  await page.getByRole("button", { name: "Enter fullscreen" }).click();
  await expect(page.getByRole("button", { name: "Exit fullscreen" })).toBeVisible();
  const stage = page.locator(".world-stage");
  const bounds = await stage.boundingBox();
  expect(bounds?.width).toBeCloseTo(page.viewportSize()!.width, 0);
  expect(bounds?.height).toBeCloseTo(page.viewportSize()!.height, 0);
  await expect(studioAction).toBeVisible();
  await expect(page.getByRole("button", { name: "Close World" })).toBeVisible();
  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  await page.getByRole("button", { name: "Close World" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  expect(connectorRequests).toBe(0);

  await page.reload();
  await expect(page.getByRole("button", { name: "One by one" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.goto("/worlds");
  await expect(page).toHaveURL(/\/\?kind=worlds$/);
  await expect(page.getByRole("button", { name: "Open Another World" })).toBeVisible();
  await page.getByRole("button", { name: "Gallery" }).click();
  await page.getByRole("button", { name: "Open Blue Line" }).click();
  await expect(page.getByRole("dialog", { name: "Blue Line" })).toBeVisible();
  await page.getByRole("button", { name: "Close World" }).click();
  await page.goto(`/worlds?world=${worlds[0].id}`);
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/" &&
      url.searchParams.get("kind") === "worlds" &&
      url.searchParams.get("world") === worlds[0].id,
  );
  await expect(page.getByRole("dialog", { name: "Blue Line" })).toBeVisible();
  await page.getByRole("button", { name: "Close World" }).click();
  await expect(page).toHaveURL(/\/\?kind=worlds$/);
  await page.goto("/?world=world-2");
  await expect(page.getByRole("dialog", { name: "Another World" })).toBeVisible();
  await page.getByRole("button", { name: "Enter fullscreen" }).click();
  await expect(page.getByRole("button", { name: "Exit fullscreen" })).toBeVisible();
  await page.getByRole("button", { name: "Close World" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(page).toHaveURL(/\/$/);
  expect(launchPreferenceRequests).toBe(0);
  expect(connectorRequests).toBe(0);
});

test("the social landing opens bundled samples even with both registries offline", async ({
  page,
}) => {
  const unexpected: string[] = [];
  await page.route("**/services/worlds**", (route) =>
    route.fulfill({ status: 503, json: { message: "Registry unavailable" } }),
  );
  await page.route(
    /^https?:\/\/[^/]+\/(?:chain\/|services\/(?:js\/sdk|world-assets)\/)/,
    async (route) => {
      unexpected.push(route.request().url());
      await route.abort();
    },
  );

  await page.goto("/explore?kind=worlds");
  await expect(page).toHaveURL(/\/\?kind=worlds$/);
  const worlds = page.getByRole("region", { name: "Worlds", exact: true });
  await expect(worlds.getByRole("button", { name: "Open Tone World", exact: true })).toBeVisible();
  await worlds.getByRole("button", { name: "Open MIDI World", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("link", { name: "Open in Studio" })).toHaveCount(0);
  const frame = page.frameLocator(".world-dialog iframe");
  await expect(frame.locator(".roll-note")).toHaveCount(16);
  await expect(frame.getByRole("button", { name: "Download MIDI" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Play sample" }).click();
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
  await dialog.getByRole("button", { name: "Close World" }).click();
  await expect(page).toHaveURL(/\/\?kind=worlds$/);

  await page.goto("/?world=world.musicxml-score");
  await expect(frame.locator(".score-osmd svg").first()).toBeVisible();
  await expect(frame.getByRole("button", { name: "Download MusicXML" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Close World" }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(unexpected).toEqual([]);
});
