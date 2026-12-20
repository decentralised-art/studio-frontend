import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildWorldAssetUrl } from "$lib/worlds/api";
import {
  isTrustedScoreFrame,
  listScoreDrafts,
  matchesDraftSimulation,
  readScoreViewerRequest,
  resolveScoreDraftOwner,
  simulateOwnedScoreDraft,
  verifyScorePublicRecipe,
} from "$lib/worlds/scoreGalleryHost";
import { SCORE_WORLD_ID, type ScoreRecipe } from "$lib/worlds/scoreRecipe";
import type { WorldDescriptor } from "$lib/worlds/types";

const api = vi.hoisted(() => ({
  accountInfo: vi.fn(),
  connectorGet: vi.fn(),
  formatInfo: vi.fn(),
  simulate: vi.fn(),
}));
vi.mock("$lib/chain/dcnClient", () => ({ createDcnClient: () => api }));

const owner = `0x${"aa".repeat(20)}`;
const other = `0x${"bb".repeat(20)}`;
const existingFormat = "a".repeat(64);
const newFormat = "b".repeat(64);
const unsupportedFormat = "c".repeat(64);
const world = {
  id: SCORE_WORLD_ID,
  source: "backend",
  slug: "score",
  surfaces: ["world-page", "studio-plugin"],
  acceptedFormatHashes: [existingFormat],
  backend: { entryPath: "index.html", valueLimits: { particlesCount: { min: 1, max: 128 } } },
} as WorldDescriptor;
const recipe: ScoreRecipe = {
  version: 1,
  connector: "phrase",
  particlesCount: 12,
  dynamicRi: { "0": { start_point: 60, transformation_shift: 0 } },
  mode: "simulate",
};
const draft = {
  name: "phrase",
  address: "0x0",
  owner,
  format_hash: existingFormat,
  dimensions: [{ composite: "pitch" }],
};
const signal = () => new AbortController().signal;

beforeEach(() => vi.resetAllMocks());

describe("Trusted Score gallery channel", () => {
  it("binds privileges to the registered Score world and its asset route", () => {
    const location = { href: "https://decentralised.art", hostname: "decentralised.art" };
    const asset = buildWorldAssetUrl(`/world-assets/${SCORE_WORLD_ID}/index.html`);
    expect(isTrustedScoreFrame(world, asset, location)).toBe(true);
    expect(isTrustedScoreFrame({ ...world, id: "another-world" }, asset, location)).toBe(false);
    expect(isTrustedScoreFrame({ ...world, slug: "another" }, asset, location)).toBe(false);
    expect(isTrustedScoreFrame(world, "https://another.site/index.html", location)).toBe(false);
    expect(isTrustedScoreFrame(world, asset.replace("index", "replacement"), location)).toBe(false);
    const localId = "2d907f0e-28ac-4b12-9d9d-c722f842a730";
    const localAsset = buildWorldAssetUrl(`/world-assets/${localId}/index.html`);
    expect(isTrustedScoreFrame({ ...world, id: localId }, localAsset, location)).toBe(false);
    expect(
      isTrustedScoreFrame({ ...world, id: localId }, localAsset, {
        href: "http://127.0.0.1:5173",
        hostname: "127.0.0.1",
      }),
    ).toBe(true);
  });

  it("requires the current sandbox source, channel, world and revision", () => {
    const expected = { source: window, worldId: world.id, channelToken: "channel", revision: "2" };
    const query = {
      type: "decentralised.art:score-viewer-request",
      version: 1,
      kind: "simulate-draft",
      worldId: world.id,
      channelToken: "channel",
      revision: "2",
      requestId: "run-7",
      recipe,
    };
    const event = (data: unknown, origin = "null") =>
      new MessageEvent("message", { source: window, origin, data });
    expect(readScoreViewerRequest(event(query), expected)).toMatchObject({
      kind: "simulate-draft",
      recipe,
    });
    expect(readScoreViewerRequest(event(query, "https://decentralised.art"), expected)).toBeNull();
    expect(readScoreViewerRequest(event({ ...query, revision: "1" }), expected)).toBeNull();
    expect(readScoreViewerRequest(event({ ...query, channelToken: "other" }), expected)).toBeNull();
    expect(
      readScoreViewerRequest(event({ ...query, worldId: "another-world" }), expected),
    ).toBeNull();
    expect(readScoreViewerRequest(event(query), { ...expected, source: null })).toBeNull();
    expect(
      readScoreViewerRequest(event({ ...query, recipe: { ...recipe, mode: "execute" } }), expected),
    ).toBeNull();
  });

  it("uses the account's wallet identity and ignores editable profile fields", () => {
    expect(
      resolveScoreDraftOwner({ userId: "service-id", me: { user: { ethereum_address: owner } } }),
    ).toBe(owner);
    expect(
      resolveScoreDraftOwner({
        userId: "service-id",
        me: { user: { profile_json: { address: other } } },
      }),
    ).toBeNull();
    expect(resolveScoreDraftOwner({ userId: null, me: { ethereum_address: owner } })).toBeNull();
  });
});

describe("Score gallery state validation", () => {
  it("paginates the active account and limits list entries to its compatible unpublished connectors", async () => {
    api.accountInfo
      .mockResolvedValueOnce({
        address: owner,
        owned_connectors: ["phrase", "outdated_owner", "already_published"],
        cursor_connectors: { has_more: true, next_after: "next" },
      })
      .mockResolvedValueOnce({
        address: owner,
        owned_connectors: ["discoverable", "unsupported", "phrase"],
        cursor_connectors: { has_more: false, next_after: null },
      });
    api.connectorGet.mockImplementation(async (name: string) => ({
      ...draft,
      name,
      ...(name === "outdated_owner" ? { owner: other } : {}),
      ...(name === "already_published" ? { address: other } : {}),
      ...(name === "discoverable" ? { format_hash: newFormat } : {}),
      ...(name === "unsupported" ? { format_hash: unsupportedFormat } : {}),
    }));
    api.formatInfo.mockImplementation(async (hash: string) => ({
      scalars: hash === newFormat ? ["pitch_midi:0", "ornaments:0"] : ["velocity:0"],
    }));
    expect(await listScoreDrafts(world, owner, signal())).toEqual([
      { name: "discoverable", formatHash: newFormat },
      { name: "phrase", formatHash: existingFormat },
    ]);
    expect(api.accountInfo).toHaveBeenLastCalledWith(owner, {
      limit: 100,
      afterConnectors: "next",
    });
    expect(api.connectorGet).toHaveBeenCalledTimes(5);
    expect(api.formatInfo).toHaveBeenCalledTimes(2);
  });

  it("checks ownership immediately before simulation and drops a reply after invalidation", async () => {
    api.connectorGet.mockResolvedValue({ ...draft, owner: other });
    await expect(simulateOwnedScoreDraft(world, owner, recipe, signal())).rejects.toThrow(
      "current account",
    );
    expect(api.simulate).not.toHaveBeenCalled();

    const lifetime = new AbortController();
    api.connectorGet.mockResolvedValue(draft);
    api.simulate.mockImplementation(async () => {
      lifetime.abort();
      return [{ path: "/phrase:0/pitch:0", data: [60] }];
    });
    await expect(
      simulateOwnedScoreDraft(world, owner, recipe, lifetime.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("verifies the isolated part and never accepts a draft as a share target", async () => {
    const isolated = { ...recipe, part: { root: "phrase", dimension: 0, connector: "pitch" } };
    api.connectorGet.mockResolvedValue(draft);
    await expect(verifyScorePublicRecipe(world, isolated, signal())).rejects.toThrow(
      "Only published connectors",
    );
    api.connectorGet
      .mockResolvedValueOnce({ ...draft, address: other })
      .mockResolvedValueOnce({ ...draft, name: "pitch", address: other });
    expect(await verifyScorePublicRecipe(world, isolated, signal())).toEqual(isolated);
    expect(matchesDraftSimulation(isolated, { recipe, definition: draft })).toBe(true);
    expect(
      matchesDraftSimulation({ ...isolated, particlesCount: 11 }, { recipe, definition: draft }),
    ).toBe(false);
    expect(
      matchesDraftSimulation(
        {
          ...isolated,
          part: { ...isolated.part, dimension: 1 },
        },
        { recipe, definition: draft },
      ),
    ).toBe(false);
  });
});
