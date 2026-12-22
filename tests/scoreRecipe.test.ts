import { afterEach, describe, expect, it } from "vitest";

import { isScoreNotationFormat } from "$lib/worlds/scoreCompatibility";
import {
  consumeScoreDraftHandoff,
  decodeScoreRecipe,
  encodeScoreRecipe,
  isScoreViewerWorld,
  parseScoreRecipe,
  SCORE_WORLD_ID,
  stageScoreDraftHandoff,
  type ScoreRecipe,
} from "$lib/worlds/scoreRecipe";
import { buildStudioWorldUrl } from "$lib/worlds/studioLaunch";

const owner = "0x" + "ab".repeat(20);
const other = "0x" + "cd".repeat(20);
const recipe: ScoreRecipe = {
  version: 1,
  mode: "simulate",
  connector: "double_ritual",
  particlesCount: 24,
  dynamicRi: { "12": { start_point: 60, transformation_shift: 2 } },
  part: { root: "double_ritual", dimension: 2, connector: "repeat" },
  worldVersion: "0.6.0",
};

afterEach(() => localStorage.clear());

describe("Score recipe", () => {
  it("round trips the selected occurrence and settings", () => {
    const encoded = encodeScoreRecipe(recipe);
    expect(decodeScoreRecipe(encoded)).toEqual(recipe);
    const url = new URL(
      buildStudioWorldUrl(SCORE_WORLD_ID, recipe.connector, { recipe }),
      location.href,
    );
    expect(decodeScoreRecipe(url.searchParams.get("score"))).toEqual(recipe);
  });

  it("rejects invalid counts, modes, coordinates, and occurrence roots", () => {
    for (const input of [
      { ...recipe, particlesCount: 129 },
      { ...recipe, mode: "publish" },
      { ...recipe, dynamicRi: { "01": { start_point: 60, transformation_shift: 0 } } },
      { ...recipe, dynamicRi: { "0": { start_point: 2 ** 32, transformation_shift: 0 } } },
      { ...recipe, part: { ...recipe.part, root: "other" } },
    ])
      expect(parseScoreRecipe(input)).toBeNull();
    expect(decodeScoreRecipe("a".repeat(8193))).toBeNull();
  });

  it("uses a one-use wallet-scoped ticket for a draft", () => {
    const key = stageScoreDraftHandoff(SCORE_WORLD_ID, owner, recipe);
    expect(key).toBeTruthy();
    expect(buildStudioWorldUrl(SCORE_WORLD_ID, "", { draftKey: key })).not.toContain(
      recipe.connector,
    );
    expect(consumeScoreDraftHandoff(SCORE_WORLD_ID, other, key!)).toBeNull();
    expect(consumeScoreDraftHandoff("other-world", owner, key!)).toBeNull();
    expect(consumeScoreDraftHandoff(SCORE_WORLD_ID, owner, key!)).toEqual(recipe);
    expect(consumeScoreDraftHandoff(SCORE_WORLD_ID, owner, key!)).toBeNull();
    expect(
      stageScoreDraftHandoff(SCORE_WORLD_ID, owner, { ...recipe, mode: "execute" }),
    ).toBeUndefined();
  });

  it("recognizes only the Score world or its local test registry", () => {
    const localId = "2d907f0e-28ac-4b12-9d9d-c722f842a730";
    expect(isScoreViewerWorld(SCORE_WORLD_ID, "decentralised.art")).toBe(true);
    expect(isScoreViewerWorld(localId, "127.0.0.1")).toBe(true);
    expect(isScoreViewerWorld(localId, "decentralised.art")).toBe(false);
  });

  it("accepts notation-bearing formats without treating auxiliary scalars as notation", () => {
    expect(isScoreNotationFormat({ scalars: ["velocity:0", "pitch_midi:0"] })).toBe(true);
    expect(isScoreNotationFormat({ scalars: ["durationv2"] })).toBe(true);
    expect(isScoreNotationFormat({ scalars: ["slur_group:0", "velocity:0", 60] })).toBe(false);
  });
});
