import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { afterEach, expect, it, vi } from "vitest";

import WorldBrowser from "../src/lib/components/worlds/WorldBrowser.svelte";
import type { WorldCatalogue } from "../src/lib/worlds/catalogue";

vi.mock("$app/environment", () => ({ browser: true, building: false, dev: false }));
vi.mock("$app/state", () => ({ page: { state: {} } }));
vi.mock("$app/paths", () => ({
  base: "",
  asset: (url: string) => url,
  resolve: (url: string) => url,
}));
vi.mock("$app/navigation", () => ({ pushState: vi.fn(), replaceState: vi.fn() }));

const missingDialog = !HTMLDialogElement.prototype.showModal;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (missingDialog) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  }
  history.replaceState({}, "", "/");
});

it("opens a local study from a shared link without consulting Services, the SDK or a wallet", async () => {
  const request = vi.fn();
  const wallet = vi.fn();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("ethereum", { request: wallet });
  if (missingDialog)
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.open = true;
      },
      close(this: HTMLDialogElement) {
        this.open = false;
      },
    });
  const source = { list: vi.fn(), get: vi.fn() };
  const children = createRawSnippet<[WorldCatalogue]>((read) => ({
    render: () => "<main></main>",
    setup: () => {
      const catalogue = read();
      expect(catalogue.worlds).toHaveLength(3);
      expect(catalogue.hasMore).toBe(false);
      catalogue.loadMore();
    },
  }));
  history.replaceState({}, "", "/?kind=worlds&world=world.midi-clip");
  render(WorldBrowser, { localOnly: true, children, source });
  const dialog = await screen.findByRole("dialog", { name: "MIDI World" });
  const frame = await screen.findByTitle("MIDI World");
  expect(dialog.contains(frame)).toBe(true);
  expect(frame.getAttribute("src")).toBe("/world-runtimes/midi-clip");
  expect(screen.queryByRole("link", { name: "Open in Studio" })).toBeNull();

  history.replaceState({}, "", "/?kind=worlds");
  window.dispatchEvent(new PopStateEvent("popstate"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  history.replaceState({}, "", "/?world=not-in-local-registry");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(source.list).not.toHaveBeenCalled();
  expect(source.get).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(wallet).not.toHaveBeenCalled();
});
