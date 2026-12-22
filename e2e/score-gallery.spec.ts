import { expect, test, type Page } from "@playwright/test";

import { decodeScoreRecipe, SCORE_WORLD_ID, type ScoreRecipe } from "../src/lib/worlds/scoreRecipe";

const owner = `0x${"aa".repeat(20)}`;
const other = `0x${"bb".repeat(20)}`;
const formatHash = "c".repeat(64);
const world = {
  id: SCORE_WORLD_ID,
  slug: "score",
  name: "Score",
  version: "0.6.0",
  entryUrn: `/world-assets/${SCORE_WORLD_ID}/index.html`,
  runtime: "iframe",
  surfaces: ["world-page", "studio-plugin"],
  permissions: [],
  description: "Musical notation",
  acceptedFormatHashes: [formatHash],
  acceptedConnectorSets: [],
  ownerId: owner,
  bundleHash: "bundle",
  manifestHash: "manifest",
  entryPath: "index.html",
  status: "active",
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
};

const publicRecipe: ScoreRecipe = {
  version: 1,
  connector: "published_phrase",
  particlesCount: 16,
  dynamicRi: { "0": { start_point: 61, transformation_shift: 1 } },
  mode: "simulate",
  part: { root: "published_phrase", dimension: 2, connector: "pitch" },
  worldVersion: world.version,
};

async function setupGallery(page: Page, authenticated: boolean) {
  const simulation = { hold: false, count: 0, release: () => {} };
  const simulationResponse = new Promise<void>((resolve) => (simulation.release = resolve));
  const leakedCredentials: string[] = [];

  await page.addInitScript(
    ({ owner, authenticated }) => {
      if (window.top !== window) return;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          async writeText(text: string) {
            Object.assign(window, { copiedScoreLink: text });
          },
        },
      });
      if (!authenticated) return;
      localStorage.setItem("hypermusic_token", "gallery-services-session");
      localStorage.setItem("hypermusic_chain_token", "gallery-chain-session");
      let accounts = [owner];
      const listeners = new Set<(next: string[]) => void>();
      Object.assign(window, {
        ethereum: {
          async request({ method }: { method: string }) {
            return method === "eth_accounts" ? accounts : null;
          },
          on(_event: string, listener: (next: string[]) => void) {
            listeners.add(listener);
          },
          removeListener(_event: string, listener: (next: string[]) => void) {
            listeners.delete(listener);
          },
        },
        selectScoreTestWallet(address: string) {
          accounts = [address];
          listeners.forEach((listener) => listener(accounts));
        },
      });
    },
    { owner, authenticated },
  );

  await page.route(/\/services\/worlds(?:\?|$)/, (route) => route.fulfill({ json: [world] }));
  await page.route("**/services/auth/me", (route) =>
    route.fulfill({ json: { user: { id: "score-gallery-account", ethereum_address: owner } } }),
  );
  await page.route("**/services/js/sdk/world-host.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `
        export class DecentralisedArtClient {
          constructor(options) { window.scoreSdkToken = options.accessToken; }
        }
        export function createWorldHost({ iframe, worldId, onReady }) {
          const channelToken = 'score-test-channel';
          const listener = (event) => {
            if (event.source === iframe.contentWindow && event.origin === 'null' &&
                event.data === 'score-test-ready') onReady();
          };
          window.addEventListener('message', listener);
          return {
            worldId, channelToken,
            worldUrl(url) {
              const entry = new URL(url);
              entry.searchParams.set('worldChannel', channelToken);
              return entry.href;
            },
            pushState(state) {
              iframe.contentWindow.postMessage({ type: 'test-state', payload: state.payload }, '*');
            },
            dispose() { window.removeEventListener('message', listener); },
          };
        }`,
    }),
  );
  await page.route("**/services/world-assets/**/index.html?**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Score test frame</title>
        <p id="auth">Waiting</p><p id="reply"></p><p id="shared-recipe"></p>
        <button id="list">Load my drafts</button><button id="simulate">Simulate draft</button>
        <button id="public">Render public part</button>
        <script>
          const query = new URL(location.href).searchParams;
          let context;
          let next = 0;
          const recipe = {version: 1, connector: 'owner_phrase', particlesCount: 12, dynamicRi: {}, mode: 'simulate'};
          const requests = new Map();
          const request = (kind, options = {}) => {
            const requestId = 'request-' + ++next;
            requests.set(requestId, kind);
            parent.postMessage({
              type: 'decentralised.art:score-viewer-request',
              version: 1,
              worldId: query.get('worldId'),
              channelToken: query.get('worldChannel'),
              revision: context.revision,
              requestId, kind, ...options
            }, '*');
          };
          window.addEventListener('message', (event) => {
            if (event.data.type === 'test-state') {
              const incoming = event.data.payload.scoreViewer;
              const changed = context?.revision !== incoming.revision;
              context = incoming;
              document.querySelector('#auth').textContent = context.authenticated ? 'Draft access' : 'Sign in';
              document.querySelector('#shared-recipe').textContent = context.recipe?.connector ?? '';
              if (changed) {
                document.querySelector('#reply').textContent = '';
                requests.clear();
              }
              return;
            }
            if (event.data.type !== 'decentralised.art:score-viewer-response') return;
            const kind = requests.get(event.data.requestId);
            requests.delete(event.data.requestId);
            document.querySelector('#reply').textContent = JSON.stringify(event.data.data) || event.data.message;
            if (kind === 'simulate-draft' && event.data.ok) request('result', { scope: 'draft', recipe });
          });
          document.querySelector('#list').onclick = () => request('list-drafts');
          document.querySelector('#simulate').onclick = () => request('simulate-draft', { recipe });
          document.querySelector('#public').onclick = () => request('result', { scope: 'public', recipe: ${JSON.stringify(publicRecipe)} });
          parent.postMessage('score-test-ready', '*');
        </script>`,
    }),
  );
  await page.route(/\/chain\/(?:account\/|connector\/|simulate$)/, async (route) => {
    const request = route.request();
    const credential = request.headers().authorization;
    if (credential) leakedCredentials.push(credential);
    const path = new URL(request.url()).pathname;
    const name = path.split("/").at(-1);
    if (path.includes("/account/")) {
      return route.fulfill({
        json: {
          address: owner,
          owned_connectors: ["owner_phrase", "foreign_phrase", "published_phrase"],
          cursor_connectors: { has_more: false, next_after: null },
        },
      });
    }
    if (path.includes("/connector/")) {
      return route.fulfill({
        json: {
          name,
          address: name === "published_phrase" || name === "pitch" ? owner : "0x0",
          owner: name === "foreign_phrase" ? other : owner,
          format_hash: formatHash,
          dimensions: name === "published_phrase" ? [{}, {}, { composite: "pitch" }] : [],
        },
      });
    }
    simulation.count += 1;
    if (simulation.hold) await simulationResponse;
    await route
      .fulfill({ json: [{ path: "/owner_phrase:0/pitch:0", data: [60, 63, 66] }] })
      .catch(() => {});
  });

  return { simulation, leakedCredentials };
}

test("Score gallery shows only the verified wallet's drafts and discards private replies on auth changes", async ({
  page,
}) => {
  const { simulation, leakedCredentials } = await setupGallery(page, true);
  await page.goto("/");
  await page.getByRole("button", { name: "Open Score" }).click();
  const frame = page.frameLocator(".world-dialog iframe");
  await expect(frame.getByText("Draft access")).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "scoreSdkToken"))).toBeNull();

  await frame.getByRole("button", { name: "Load my drafts" }).click();
  await expect(frame.locator("#reply")).toHaveText(
    JSON.stringify([{ name: "owner_phrase", formatHash }]),
  );
  await frame.getByRole("button", { name: "Simulate draft" }).click();
  await expect(page.getByRole("button", { name: "Open in Studio" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy link", exact: true })).toHaveCount(0);

  simulation.hold = true;
  await frame.getByRole("button", { name: "Simulate draft" }).click();
  await expect.poll(() => simulation.count).toEqual(2);
  await page.evaluate((address) => Reflect.get(window, "selectScoreTestWallet")(address), other);
  await expect(frame.getByText("Sign in")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open in Studio" })).toHaveAttribute(
    "href",
    `/studio?world=${SCORE_WORLD_ID}`,
  );
  simulation.release();
  await frame.getByRole("button", { name: "Load my drafts" }).click();
  await expect(frame.locator("#reply")).toHaveText(
    "Sign in with the current wallet to view your drafts.",
  );
  await page.evaluate((address) => Reflect.get(window, "selectScoreTestWallet")(address), owner);
  await expect(frame.getByText("Draft access")).toBeVisible();
  await frame.getByRole("button", { name: "Load my drafts" }).click();
  await expect(frame.locator("#reply")).toContainText("owner_phrase");
  await page.evaluate(() => {
    localStorage.removeItem("hypermusic_token");
    window.dispatchEvent(new CustomEvent("auth:change"));
  });
  await expect(frame.getByText("Sign in")).toBeVisible();
  await expect(frame.locator("#reply")).toBeEmpty();
  expect(leakedCredentials).toEqual([]);
});

test("Score gallery shares a verified public part and reopens it without an account", async ({
  page,
}) => {
  await setupGallery(page, false);
  await page.goto("/?unrelated=1#top");
  await page.getByRole("button", { name: "Open Score" }).click();
  const frame = page.frameLocator(".world-dialog iframe");
  await expect(frame.getByText("Sign in")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy link", exact: true })).toHaveCount(0);
  await frame.getByRole("button", { name: "Render public part" }).click();
  await page.getByRole("button", { name: "Copy link", exact: true }).click();

  const copied = new URL(await page.evaluate(() => Reflect.get(window, "copiedScoreLink")));
  expect(Array.from(copied.searchParams.keys())).toEqual(["world", "score"]);
  expect(copied.searchParams.get("world")).toBe(SCORE_WORLD_ID);
  expect(decodeScoreRecipe(copied.searchParams.get("score"))).toEqual(publicRecipe);
  expect(copied.hash).toBe("");

  await page.goto(copied.href);
  await expect(page.getByRole("dialog", { name: "Score" })).toBeVisible();
  await expect(frame.locator("#shared-recipe")).toHaveText(publicRecipe.connector);
  await expect(frame.getByText("Sign in")).toBeVisible();

  await page.getByRole("button", { name: "Close World" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("score")).toBe(false);
});
