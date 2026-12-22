import { expect, test, type Page } from "@playwright/test";

import type { BackendWorldDescriptor } from "../src/lib/worlds/contract";
import { encodeScoreRecipe, type ScoreRecipe } from "../src/lib/worlds/scoreRecipe";

const world: BackendWorldDescriptor = {
  id: "cb881a1e-e385-48d7-b8ad-06d2ae3c05f6",
  slug: "score",
  name: "Score",
  version: "0.2.2",
  entryUrn: "/world-assets/cb881a1e-e385-48d7-b8ad-06d2ae3c05f6/index.html",
  runtime: "iframe",
  surfaces: ["world-page", "studio-plugin"],
  permissions: ["browser.audio"],
  description: "Musical notation",
  acceptedFormatHashes: ["ab".repeat(32)],
  acceptedConnectorSets: [],
  preview: "assets/preview.png",
  previewUrn: "/world-assets/cb881a1e-e385-48d7-b8ad-06d2ae3c05f6/assets/preview.png",
  ownerId: `0x${"12".repeat(20)}`,
  bundleHash: "score-bundle",
  manifestHash: "score-manifest",
  entryPath: "index.html",
  status: "active",
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
};

async function setup(
  page: Page,
  authenticated = false,
  starterConnector: string | null = null,
  fixture: BackendWorldDescriptor = world,
  formatConnectors: string[] = [],
) {
  const writes: string[] = [],
    errors: string[] = [];
  const collectErrors = (opened: Page) =>
    opened.on("pageerror", (error) => errors.push(error.message));
  collectErrors(page);
  page.context().on("page", collectErrors);
  await page.context().addInitScript(
    ({ authenticated }) => {
      if (window.top !== window) return;
      Object.assign(window, { ethereum: undefined });
      if (authenticated) localStorage.setItem("hypermusic_token", "test-services-session");
    },
    { authenticated },
  );
  await page.route("**/dcn/config", (route) =>
    route.fulfill({ status: 503, json: { message: "Index unavailable" } }),
  );
  await page.context().route(/.*\/(?:services|chain)\/.*/, async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path.endsWith("/js/sdk/world-host.js"))
      return route.fulfill({
        contentType: "text/javascript",
        body: `
      export class DecentralisedArtClient { constructor() {} }
      export function createWorldHost(options) {
        queueMicrotask(() => options.onReady?.());
        return { worldUrl(url) { const u = new URL(url, location.href); u.searchParams.set('worldChannel', 'test'); return u.href; }, pushState(state) { options.iframe.contentWindow.postMessage({type: "test-state", payload: state.payload}, "*"); }, dispose() {} };
      }`,
      });
    if (path.endsWith("/world-launch.json"))
      return route.fulfill({ json: { schemaVersion: 1, defaultView: "studio" } });
    if (path.endsWith("/studio-starter.json"))
      return route.fulfill(
        starterConnector
          ? {
              json: {
                schemaVersion: 1,
                connector: starterConnector,
                particlesCount: 12,
                dynamicRi: { "0": { start_point: 60, transformation_shift: 0 } },
                simulate: true,
              },
            }
          : { status: 404, body: "No starter" },
      );
    if (path.includes("/chain/format/"))
      return route.fulfill({
        json: {
          format_hash: path.split("/").at(-1),
          scalars: formatConnectors.map((connector) => `${connector}:0`),
          connectors: formatConnectors,
          total_connectors: formatConnectors.length,
          cursor: { has_more: false, next_after: null },
        },
      });
    if (/\/chain\/connector\//.test(path))
      return route.fulfill({
        json: {
          name: decodeURIComponent(path.split("/").at(-1)!),
          owner: fixture.ownerId,
          address: `0x${"ab".repeat(20)}`,
          format_hash: fixture.acceptedFormatHashes[0] ?? "cd".repeat(32),
          dimensions: [{ transformations: [{ name: "add", args: [1] }] }],
          static_ri: {},
        },
      });
    if (path.endsWith("/chain/simulate")) {
      const input = request.postDataJSON();
      const ri = input.dynamic_ri?.["0"];
      return route.fulfill({
        json: [
          {
            path: `/${input.connector_name}:0`,
            data: Array.from(
              { length: Number(input.particles_count) },
              (_, i) => Number(ri?.start_point ?? 0) + i + Number(ri?.transformation_shift ?? 0),
            ),
          },
        ],
      });
    }
    if (path.includes("/world-assets/"))
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><main>Connect musical material.</main><script>addEventListener('message', e => { if (e.data.type === 'test-state') document.querySelector('main').textContent = JSON.stringify(e.data.payload); });</script>`,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    if (request.method() === "POST" || path.includes("/nonce/")) {
      writes.push(path);
      return route.fulfill({ status: 403, body: "No writes in launch tests" });
    }
    if (path.endsWith(`/worlds/${fixture.id}`)) return route.fulfill({ json: fixture });
    if (path.endsWith("/worlds/missing"))
      return route.fulfill({ status: 404, body: "World not found" });
    if (path.endsWith("/worlds")) return route.fulfill({ json: [fixture] });
    const user = {
      id: fixture.ownerId,
      ethereum_address: fixture.ownerId,
      display_name: "Test owner",
      profile_json: { public: { ethereum_address: fixture.ownerId } },
    };
    if (path.endsWith("/auth/me"))
      return route.fulfill(
        authenticated ? { json: { user } } : { status: 401, body: "Unauthorized" },
      );
    if (path.includes("/services/users/")) return route.fulfill({ json: { user } });
    if (path.endsWith("/services/users"))
      return route.fulfill({ json: authenticated ? [user] : [] });
    if (path.includes("/chain/account/"))
      return route.fulfill({
        json: { owned_connectors: [], owned_transformations: [], owned_conditions: [] },
      });
    if (path.endsWith("/feed"))
      return route.fulfill({ json: { items: [], cursor: { has_more: false }, limit: 100 } });
    return route.fulfill({ json: [] });
  });
  return { writes, errors };
}

async function openRunPanel(page: Page) {
  if (!(await page.locator("#run-samples-panel").isVisible()))
    await page.getByRole("button", { name: /^(Toggle run panel|Run panel)$/ }).click();
  await expect(page.getByRole("button", { name: "Simulate", exact: true })).toBeVisible();
}

const worldNodes = (page: Page) => page.locator('.svelte-flow__node[data-id^="plugin-world:"]');
async function expectWorldInStudio(
  page: Page,
  fixture: BackendWorldDescriptor = world,
  url = new RegExp(`/studio(?:\\?world=${fixture.id})?$`),
) {
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("application", { name: "Flow canvas" })).toBeVisible();
  await expect(worldNodes(page)).toHaveCount(1);
  await expect(worldNodes(page)).toContainText(fixture.name);
  await expect(worldNodes(page).locator("iframe")).toHaveAttribute(
    "src",
    new RegExp(`world-assets/${fixture.id}/index\\.html`),
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".world-renderer-panel")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: fixture.name })).toBeVisible();
  await expect(page.getByText("View-only tab")).toHaveCount(0);
}

async function openWorldPopup(page: Page, fixture: BackendWorldDescriptor = world) {
  const pageCount = page.context().pages().length;
  await page.getByRole("button", { name: `Open ${fixture.name}`, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: fixture.name });
  await expect(dialog).toBeVisible();
  expect(page.context().pages()).toHaveLength(pageCount);
  await expect(dialog.getByRole("button", { name: "Enter fullscreen" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close World" })).toBeVisible();
  return dialog;
}

async function openPopupInStudio(page: Page, fixture: BackendWorldDescriptor = world) {
  const dialog = await openWorldPopup(page, fixture);
  const action = dialog.getByRole("link", { name: "Open in Studio" });
  await expect(action).toHaveAttribute("href", `/studio?world=${fixture.id}`);
  const opened = page.context().waitForEvent("page");
  await action.click();
  const studio = await opened;
  await expectWorldInStudio(studio, fixture);
  await expect(dialog).toBeVisible();
  return studio;
}

for (const path of ["/", "/worlds"]) {
  for (const mode of ["Gallery", "One by one"]) {
    test(`opens Score from ${path} ${mode} in the popup before launching Studio`, async ({
      page,
    }) => {
      const { writes, errors } = await setup(page, false, "pitch");
      await page.goto(path);
      await page.getByRole("button", { name: mode, exact: true }).click();
      const studio = await openPopupInStudio(page);
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === "/" &&
          url.searchParams.get("world") === world.id &&
          url.searchParams.get("kind") === (path === "/worlds" ? "worlds" : null),
      );
      await expect(studio.locator('.svelte-flow__node[data-id^="connector-pitch-"]')).toHaveCount(
        1,
      );
      await expect(studio.locator(".svelte-flow__edge")).toHaveCount(1);
      const preview = worldNodes(studio).frameLocator("iframe").locator("main");
      await expect(preview).toContainText('"executionMode":"simulate"');
      await expect(preview).toContainText("60,61,62");
      await studio.close();
      expect(writes).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

const worldWith = (slug: string, name: string): BackendWorldDescriptor => ({
  ...world,
  id: slug,
  slug,
  name,
  entryUrn: `/world-assets/${slug}/index.html`,
  previewUrn: `/world-assets/${slug}/assets/preview.png`,
  bundleHash: `${slug}-bundle`,
  manifestHash: `${slug}-manifest`,
});

test("uses the declared connector when an uploaded World has no starter file", async ({ page }) => {
  const fixture = {
    ...worldWith("blue-line", "Blue Line"),
    acceptedConnectorSets: [{ connectors: ["plain_hunt_major"], optionalConnectors: [] }],
  };
  const { writes, errors } = await setup(page, false, null, fixture);
  await page.goto("/");
  const studio = await openPopupInStudio(page, fixture);
  await expect(
    studio.locator('.svelte-flow__node[data-id^="connector-plain_hunt_major-"]'),
  ).toHaveCount(1);
  await expect(studio.locator(".svelte-flow__edge")).toHaveCount(1);
  await expect(worldNodes(studio).frameLocator("iframe").locator("main")).toContainText(
    '"executionMode":"simulate"',
  );
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("finds a published member of an accepted format when only a format is declared", async ({
  page,
}) => {
  const fixture = worldWith("format-world", "Format World");
  const { writes, errors } = await setup(page, false, null, fixture, ["compatible_example"]);
  await page.goto("/");
  const studio = await openPopupInStudio(page, fixture);
  await expect(
    studio.locator('.svelte-flow__node[data-id^="connector-compatible_example-"]'),
  ).toHaveCount(1);
  await expect(studio.locator(".svelte-flow__edge")).toHaveCount(1);
  await expect(worldNodes(studio).frameLocator("iframe").locator("main")).toContainText(
    '"executionMode":"simulate"',
  );
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("embeds a viewer-only World in Studio using its declared surface", async ({ page }) => {
  const fixture: BackendWorldDescriptor = {
    ...worldWith("viewer-only", "Viewer Only"),
    surfaces: ["world-page"],
    acceptedFormatHashes: [],
  };
  const { writes, errors } = await setup(page, false, null, fixture);
  await page.goto("/");
  const studio = await openPopupInStudio(page, fixture);
  await expect(worldNodes(studio).frameLocator("iframe").locator("main")).toContainText(
    '"surface":"world-page"',
  );
  await expect(studio.locator(".svelte-flow__edge")).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("direct World links redirect to Studio without loading the legacy renderer", async ({
  page,
}) => {
  const { writes, errors } = await setup(page);
  await page.goto("/worlds/score");
  await expectWorldInStudio(page);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("preserves existing tabs and reuses the World after reload and reopening", async ({
  page,
}) => {
  const { errors } = await setup(page, true);
  await page.goto("/studio");
  await expect(page.getByRole("tab", { name: /Untitled Connector/ })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(sessionStorage).some((key) => key.startsWith("dcn_studio_tabs_session_v1:")),
      ),
    )
    .toBe(true);
  await page.goto("/studio?world=cb881a1e-e385-48d7-b8ad-06d2ae3c05f6");
  await expectWorldInStudio(page);
  await expect(page.getByRole("tab", { name: /Untitled Connector/ })).toBeVisible();
  const tabs = await page.getByRole("tab").count();
  await page.reload();
  await expectWorldInStudio(page);
  await expect(page.getByRole("tab")).toHaveCount(tabs);
  await page.goto(`/studio?world=${world.id}`);
  await expectWorldInStudio(page);
  await expect(page.getByRole("tab")).toHaveCount(tabs);
  expect(errors).toEqual([]);
});

test("a shared gallery URL opens the World popup even with the Studio preference", async ({
  page,
}) => {
  const { errors } = await setup(page);
  await page.goto(`/?world=${world.id}`);
  const dialog = page.getByRole("dialog", { name: "Score" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open in Studio" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close World" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  expect(errors).toEqual([]);
});

test("a missing World leaves the existing Studio work available", async ({ page }) => {
  const { writes, errors } = await setup(page);
  await page.goto("/studio?world=missing");
  await expect(page.getByRole("alert")).toContainText("World not found");
  await expect(page.getByRole("tab", { name: /Untitled Connector/ })).toBeVisible();
  await expect(worldNodes(page)).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("anonymous refresh keeps the World launch without adding another World node", async ({
  page,
}) => {
  const { errors } = await setup(page);
  await page.goto("/studio?world=cb881a1e-e385-48d7-b8ad-06d2ae3c05f6");
  await expectWorldInStudio(page);
  await page.reload();
  await expectWorldInStudio(page);
  expect(errors).toEqual([]);
});

for (const connector of ["pitch", "other_world_material"]) {
  test(`loads and simulates bundle-owned ${connector} without sign-in, and allows removing the root`, async ({
    page,
  }) => {
    const { writes, errors } = await setup(page, false, connector);
    await page.goto("/studio?world=cb881a1e-e385-48d7-b8ad-06d2ae3c05f6");
    await expectWorldInStudio(page);
    const root = page.locator(`.svelte-flow__node[data-id^="connector-${connector}"]`);
    await expect(root).toHaveCount(1);
    await expect(page.locator(".svelte-flow__edge")).toHaveCount(1);
    const frame = worldNodes(page).frameLocator("iframe");
    await expect(frame.locator("main")).toContainText('"executionMode":"simulate"');
    await expect(frame.locator("main")).toContainText("60,61,62");
    await openRunPanel(page);
    await page.locator("#run-samples-panel").fill("4");
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await expect(frame.locator("main")).toContainText('"data":[60,61,62,63]');
    // Normal RI controls and the existing runner still drive the World.
    const numberInputs = root.locator('input[type="number"]');
    await numberInputs.first().fill("72");
    await numberInputs.first().press("Tab");
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await expect(frame.locator("main")).toContainText('"data":[72,73,74,75]');
    await root.locator(".connector-title").click();
    await root.focus();
    await root.press("Enter");
    await expect(root).toHaveClass(/selected/);
    await root.press("Backspace");
    await expect(root).toHaveCount(0);
    await expect(page.locator(".svelte-flow__edge")).toHaveCount(0);
    await expect(page.locator('.svelte-flow__node[data-id^="draft-root-"]')).toHaveCount(0);
    await expect(worldNodes(page)).toHaveCount(1);
    if (connector === "pitch") {
      const item = page
        .getByRole("listitem")
        .filter({ has: page.getByRole("link", { name: connector, exact: true }) });
      await item.getByRole("button", { name: "Add to flow", exact: true }).click();
      await expect(root).toHaveCount(1);
      await page.getByRole("button", { name: "Zoom to fit", exact: true }).click();
      await worldNodes(page).locator('[data-handleid="out"]').click();
      await root.locator('[data-handleid="plugin-in"]').click();
      await expect(page.locator(".svelte-flow__edge")).toHaveCount(1);
      await root.locator('input[type="number"]').first().fill("60");
      await openRunPanel(page);
      await page.getByRole("button", { name: "Simulate", exact: true }).click();
      await expect(frame.locator("main")).toContainText('"data":[60,61,62,63]');
    }
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("restores a World draft's edited values and preserves removal after reload", async ({
  page,
}) => {
  const { writes, errors } = await setup(page, true, "pitch");
  await page.goto("/studio?world=cb881a1e-e385-48d7-b8ad-06d2ae3c05f6");
  const root = page.locator('.svelte-flow__node[data-id^="connector-pitch-"]');
  const start = root.locator('input[type="number"]').first();
  const preview = worldNodes(page).frameLocator("iframe").locator("main");
  await expectWorldInStudio(page);
  await expect(root).toHaveCount(1);
  // The initial 12 values already contain 67,68,69. Check the beginning of each result.
  await expect(preview).toContainText('"data":[60,61,62,');
  await expect(start).toHaveValue("60");
  await start.fill("67");
  await start.press("Tab");
  await expect(start).toHaveValue("67");
  await openRunPanel(page);
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  await expect(preview).toContainText('"data":[67,68,69,');
  await page.reload();
  await expectWorldInStudio(page);
  await expect(start).toHaveValue("67");
  await expect(preview).toContainText('"data":[67,68,69,');
  await root.locator(".connector-title").click();
  await root.focus();
  await root.press("Enter");
  await expect(root).toHaveClass(/selected/);
  await root.press("Backspace");
  await expect(root).toHaveCount(0);
  await page.reload();
  await expectWorldInStudio(page);
  await expect(root).toHaveCount(0);
  await expect(page.locator('.svelte-flow__node[data-id^="draft-root-"]')).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("a new bundle starter preserves older World tabs and opens a fresh configured draft", async ({
  page,
}) => {
  const { writes, errors } = await setup(page, true);
  await page.goto("/studio?world=cb881a1e-e385-48d7-b8ad-06d2ae3c05f6");
  await expectWorldInStudio(page);
  await expect(page).toHaveURL(/\/studio$/);
  await page.context().route("**/studio-starter.json", (route) =>
    route.fulfill({
      json: {
        schemaVersion: 1,
        connector: "pitch",
        particlesCount: 12,
        dynamicRi: { "0": { start_point: 60, transformation_shift: 0 } },
        simulate: true,
      },
    }),
  );
  await page.goto("/studio?world=cb881a1e-e385-48d7-b8ad-06d2ae3c05f6");
  await expect(page.locator('.svelte-flow__node[data-id^="connector-pitch-"]')).toHaveCount(1);
  await expect(worldNodes(page)).toHaveCount(1);
  await expect(
    page.getByRole("tablist", { name: "Connector tabs" }).getByRole("tab", { name: /Score/ }),
  ).toHaveCount(2);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("enlarges and restores a World and evaluates it in full screen without restarting its iframe", async ({
  page,
}) => {
  const { writes, errors } = await setup(page, false, "pitch");
  await page.goto("/studio?world=cb881a1e-e385-48d7-b8ad-06d2ae3c05f6");
  await expectWorldInStudio(page);
  const node = worldNodes(page);
  const iframe = node.locator("iframe");
  const frame = iframe.contentFrame();
  await expect(frame.locator("main")).toContainText("60");
  await frame.locator("main").evaluate((main) => {
    Object.assign(window, { retainedWorldDocument: main });
  });
  const state = await frame.locator("main").innerText();
  const original = await node.evaluate((element) => ({
    width: element.offsetWidth,
    height: element.offsetHeight,
  }));
  const edges = await page.locator(".svelte-flow__edge").count();
  await node.getByRole("button", { name: "Enlarge World", exact: true }).click();
  await expect
    .poll(() => node.evaluate((element) => element.offsetWidth))
    .toBeGreaterThanOrEqual(960);
  await expect
    .poll(() => node.evaluate((element) => element.offsetHeight))
    .toBeGreaterThanOrEqual(720);
  await expect(frame.locator("main")).toHaveText(state);
  expect(
    await frame
      .locator("main")
      .evaluate((main) => main === Reflect.get(window, "retainedWorldDocument")),
  ).toBe(true);
  expect(await page.locator(".svelte-flow__edge").count()).toBe(edges);
  await node.getByRole("button", { name: "Restore World size", exact: true }).click();
  await expect
    .poll(() =>
      node.evaluate((element) => ({ width: element.offsetWidth, height: element.offsetHeight })),
    )
    .toEqual(original);
  await node.getByRole("button", { name: "Full screen World", exact: true }).click();
  await expect
    .poll(() =>
      node
        .locator(".backend-world-shell")
        .evaluate(
          (shell) =>
            document.fullscreenElement === shell ||
            (shell.hasAttribute("popover") && shell.matches(":popover-open")),
        ),
    )
    .toBe(true);
  const fullscreenBounds = await node.locator(".backend-world-shell").boundingBox();
  expect(Math.abs(fullscreenBounds!.width - page.viewportSize()!.width)).toBeLessThan(2);
  expect(Math.abs(fullscreenBounds!.height - page.viewportSize()!.height)).toBeLessThan(2);
  await expect(frame.locator("main")).toHaveText(state);
  await node.getByRole("button", { name: "Exit full screen World", exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(node.locator(".backend-world-shell[popover]")).toHaveCount(0);
  expect(
    await frame
      .locator("main")
      .evaluate((main) => main === Reflect.get(window, "retainedWorldDocument")),
  ).toBe(true);
  await expect
    .poll(() =>
      node.evaluate((element) => ({ width: element.offsetWidth, height: element.offsetHeight })),
    )
    .toEqual(original);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("opens a public Score recipe as an editable flow with its structural format and selected occurrence", async ({
  page,
}) => {
  const fixture = { ...world, acceptedFormatHashes: ["ff".repeat(32)], version: "0.6.0" };
  const { writes, errors } = await setup(page, false, "pitch", fixture);
  const frames: Record<string, unknown>[] = [];
  const specialFormat = "ab".repeat(32);
  await page
    .context()
    .route(/.*\/chain\/(connector\/double_ritual|format\/.*|simulate)$/, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/connector/double_ritual"))
        return route.fulfill({
          json: {
            name: "double_ritual",
            address: `0x${"ab".repeat(20)}`,
            owner: fixture.ownerId,
            format_hash: specialFormat,
            static_ri: {},
            dimensions: [0, 1].map(() => ({
              composite: "pitch",
              transformations: [{ name: "add", args: [1] }],
            })),
          },
        });
      if (path.includes("/format/"))
        return route.fulfill({ json: { scalars: ["pitch:0"], connectors: [] } });
      const input = route.request().postDataJSON();
      frames.push(input);
      return route.fulfill({
        json: [0, 1].map((dimension) => ({
          path: `/double_ritual:${dimension}/pitch:0`,
          data: [61, 62, 63, 64, 65, 66],
        })),
      });
    });
  const recipe: ScoreRecipe = {
    version: 1,
    connector: "double_ritual",
    mode: "execute",
    particlesCount: 6,
    dynamicRi: { "0": { start_point: 61, transformation_shift: 1 } },
    part: { root: "double_ritual", dimension: 1, connector: "pitch" },
  };
  await page.goto(`/studio?world=${fixture.id}&score=${encodeScoreRecipe(recipe)}`);
  await expectWorldInStudio(page, fixture, /\/studio\?world=.*&score=/);
  const worldPreview = worldNodes(page).frameLocator("iframe").locator("main");
  await expect(worldPreview).toContainText('"executionMode":"simulate"');
  const payload = JSON.parse((await worldPreview.textContent())!);
  const selected = payload.interaction.sources.find(
    (source: { pathPrefix: string }) => source.pathPrefix === "/double_ritual:1/pitch:*",
  );
  expect(payload.interaction.selectedOccurrenceIds).toContain(selected.occurrenceId);
  expect(frames).toHaveLength(1);
  expect(frames[0]).toMatchObject({
    connector_name: recipe.connector,
    dynamic_ri: recipe.dynamicRi,
  });
  expect(Number(frames[0].particles_count)).toBe(6);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("opens the current wallet's Score draft through a one-use ticket", async ({ page }) => {
  const { writes, errors } = await setup(page, true);
  const draft = "recorded_test_draft";
  const key = "65ab3974-72eb-4023-9f90-60063e8408a3";
  const recipe: ScoreRecipe = {
    version: 1,
    mode: "simulate",
    connector: draft,
    particlesCount: 5,
    dynamicRi: { "0": { start_point: 70, transformation_shift: 0 } },
  };
  await page.context().addInitScript(
    ({ key, recipe, world }) => {
      if (window.top !== window) return;
      localStorage.setItem(
        "dcn_score_handoff_v1:" + key,
        JSON.stringify({
          worldId: world.id,
          owner: world.ownerId,
          expires: Date.now() + 10000,
          recipe,
        }),
      );
    },
    { key, recipe, world },
  );
  await page.context().route(`**/chain/connector/${draft}`, (route) =>
    route.fulfill({
      json: {
        name: draft,
        owner: world.ownerId,
        address: "0x0",
        format_hash: world.acceptedFormatHashes[0],
        static_ri: {},
        dimensions: [{ transformations: [{ name: "add", args: [1] }] }],
      },
    }),
  );
  await page.goto(`/studio?world=${world.id}&score_draft=${key}`);
  await expectWorldInStudio(page);
  await expect(worldNodes(page).frameLocator("iframe").locator("main")).toContainText(
    "70,71,72,73,74",
  );
  await expect(page.locator(`.svelte-flow__node[data-id^="connector-${draft}-"]`)).toHaveCount(1);
  expect(
    await page.evaluate((key) => localStorage.getItem("dcn_score_handoff_v1:" + key), key),
  ).toBeNull();
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
