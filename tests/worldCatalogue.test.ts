import { describe, expect, it, vi } from "vitest";

import { groupMidiStreams } from "../src/lib/studio/plugins/runtime";
import {
  compileToneAddressFromStreams,
  composeToneWorld,
  getToneWorldLayerCompatibilityFromStreams,
} from "../src/lib/toneWorld";
import {
  cataloguePreview,
  catalogueWorlds,
  isPublicWorld,
  resolveCatalogueLink,
} from "../src/lib/worlds/catalogue";
import { catalogueSample } from "../src/lib/worlds/catalogueSamples";
import type { BackendWorldDescriptor } from "../src/lib/worlds/contract";
import { MIDI_CLIP_WORLD, MUSICXML_SCORE_WORLD, TONE_WORLD } from "../src/lib/worlds/registry";

const pageUrl = "http://localhost:5173/?world=study";
const published: BackendWorldDescriptor = {
  id: "study",
  slug: "study",
  name: "Study",
  version: "1.0.0",
  entryUrn: "/world-assets/study/index.html",
  previewUrn: "/world-assets/study/cover.png",
  runtime: "iframe",
  surfaces: ["world-page", "studio-plugin"],
  permissions: [],
  description: "Test fixture",
  acceptedFormatHashes: [],
  acceptedConnectorSets: [],
  ownerId: "owner",
  bundleHash: "v1",
  manifestHash: "manifest",
  entryPath: "index.html",
  status: "active",
  createdAt: "2026-06-17T12:00:00Z",
  updatedAt: "2026-06-17T12:00:00Z",
};

describe("social catalogue", () => {
  it("resolves only bundled entries with no service source", async () => {
    const worlds = catalogueWorlds([], true);
    expect(worlds).toEqual([TONE_WORLD, MUSICXML_SCORE_WORLD, MIDI_CLIP_WORLD]);
    expect(await resolveCatalogueLink(TONE_WORLD.id, worlds, null, pageUrl)).toBe(TONE_WORLD);
    expect(await resolveCatalogueLink(published.id, worlds, null, pageUrl)).toBeUndefined();
  });

  it("opens a published world beyond the first page without assigning first-party privileges", async () => {
    const source = { list: vi.fn(), get: vi.fn().mockResolvedValue(published) };
    const world = await resolveCatalogueLink(published.id, [], source, pageUrl);
    expect(source.get).toHaveBeenCalledWith(published.id);
    expect(world).toMatchObject({ source: "backend", backend: { ownerId: "owner" } });
    expect(cataloguePreview(world!, pageUrl)).toBe(
      "http://localhost:5173/services/world-assets/study/cover.png?v=v1",
    );
    expect(await resolveCatalogueLink("wrong-id", [], source, pageUrl)).toBeUndefined();
    expect(await resolveCatalogueLink(published.id, [world!], source, pageUrl)).toBe(world);
    expect(source.get).toHaveBeenCalledTimes(2);
  });

  it("keeps a published replacement in the SDK sandbox and never injects local sample state", async () => {
    const worlds = catalogueWorlds(
      [{ ...published, slug: TONE_WORLD.slug, id: TONE_WORLD.id }],
      true,
    );
    expect(worlds).toHaveLength(3);
    expect(worlds[0].source).toBe("backend");
    expect(await catalogueSample(worlds[0])).toBeNull();
  });

  it("requires a public World page and configured asset paths for the frame and preview", () => {
    expect(isPublicWorld(published, pageUrl)).toBe(true);
    expect(isPublicWorld({ ...published, status: "deleted" }, pageUrl)).toBe(false);
    expect(isPublicWorld({ ...published, surfaces: ["studio-plugin"] }, pageUrl)).toBe(false);
    for (const entryUrn of [
      "https://outside.test/services/world-assets/a",
      "/world-assets/../users",
      "data:text/html,hi",
    ]) {
      expect(isPublicWorld({ ...published, entryUrn }, pageUrl)).toBe(false);
      const [world] = catalogueWorlds([{ ...published, previewUrn: entryUrn }], false);
      expect(cataloguePreview(world, pageUrl)).toBe("");
    }
  });

  it("supplies audio and visual material to the Tone compiler", async () => {
    const input = await catalogueSample(TONE_WORLD);
    const streams = input?.executeOutput ?? [];
    expect(getToneWorldLayerCompatibilityFromStreams(streams)).toMatchObject({
      hasAudioLayer: true,
      hasVisualLayer: true,
    });
    const music = composeToneWorld(compileToneAddressFromStreams(streams, 16));
    expect(music.notes.length).toBeGreaterThan(0);
    expect(music.notes.every((n) => n.frequency > 0 && n.duration > 0)).toBe(true);
  });

  it("renders the same 16-note local study as MIDI streams and MusicXML", async () => {
    const midi = await catalogueSample(MIDI_CLIP_WORLD);
    const groups = groupMidiStreams(
      (midi?.executeOutput ?? []).map(({ path, data }) => ({ feature_path: path, data })),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].pitch?.data).toHaveLength(16);
    expect(groups[0].time?.data.at(-1)).toBe(14);
    const score = await catalogueSample(MUSICXML_SCORE_WORLD);
    expect(score?.artifacts?.musicXml).toContain("<score-partwise");
    expect(score?.artifacts?.scoreStatsText).toMatch(/^16 notes \| 4 measures/);
    expect(score?.executionMode).toBeUndefined();
    expect(midi?.executionMode).toBeUndefined();
  });
});
