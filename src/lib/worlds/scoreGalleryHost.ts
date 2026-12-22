import { createDcnClient } from "$lib/chain/dcnClient";
import {
  normalizeChainSimulateResponse,
  resolveChainAccountCursor,
  type RawChainConnectorResponse,
} from "$lib/chain/registryApi";
import { isOwnedLocalEntity, isPublishedChainAddress } from "$lib/studio/studioEntityOrigin";

import { buildWorldAssetUrl } from "./api";
import { isScoreNotationFormat } from "./scoreCompatibility";
import {
  isScoreViewerWorld,
  normalizeScoreOwner,
  parseScoreRecipe,
  type ScoreRecipe,
} from "./scoreRecipe";
import type { WorldDescriptor } from "./types";

const REQUEST_TYPE = "decentralised.art:score-viewer-request";
const RESPONSE_TYPE = "decentralised.art:score-viewer-response";
const CONNECTOR_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,80}$/;

type ScoreViewerEnvelope = {
  worldId: string;
  channelToken: string;
  revision: string;
  requestId: string;
};

export type ScoreViewerRequest = ScoreViewerEnvelope &
  (
    | { kind: "list-drafts" }
    | { kind: "simulate-draft"; recipe: ScoreRecipe }
    | { kind: "result"; recipe: ScoreRecipe | null; scope: "public" | "draft" }
  );
export type ScoreViewerReply = { ok: true; data: unknown } | { ok: false; message: string };
export type ScoreDraftEntry = { name: string; formatHash: string };

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function resolveScoreDraftOwner(profile: {
  me: unknown;
  userId: string | null;
}): string | null {
  if (!profile.userId) return null;
  const envelope = record(profile.me);
  const user = record(envelope.user ?? envelope);
  const owner = normalizeScoreOwner(
    user.ethereum_address ?? user.ethereumAddress ?? profile.userId,
  );
  return owner && isPublishedChainAddress(owner) ? owner : null;
}

/** Gallery draft access is limited to the actual Score asset served by the configured Services API. */
export function isTrustedScoreFrame(
  world: WorldDescriptor,
  entryUrl: string,
  location: Pick<Location, "href" | "hostname">,
): boolean {
  if (
    world.source !== "backend" ||
    world.slug !== "score" ||
    !world.surfaces.includes("world-page") ||
    !isScoreViewerWorld(world.id, location.hostname) ||
    !world.backend?.entryPath
  )
    return false;
  try {
    const root = new URL(buildWorldAssetUrl(`/world-assets/${world.id}/`), location.href);
    const expected = new URL(world.backend.entryPath, root);
    const entry = new URL(entryUrl, location.href);
    return (
      expected.origin === root.origin &&
      expected.pathname.startsWith(root.pathname) &&
      entry.origin === root.origin &&
      entry.pathname === expected.pathname &&
      !entry.username &&
      !entry.password
    );
  } catch {
    return false;
  }
}

export function readScoreViewerRequest(
  event: MessageEvent,
  expected: {
    source: Window | null;
    worldId: string;
    channelToken?: string;
    revision: string;
  },
): ScoreViewerRequest | null {
  if (!expected.source || event.source !== expected.source || event.origin !== "null") return null;
  const value = record(event.data);
  if (
    value.type !== REQUEST_TYPE ||
    value.version !== 1 ||
    value.worldId !== expected.worldId ||
    !expected.channelToken ||
    value.channelToken !== expected.channelToken ||
    value.revision !== expected.revision ||
    typeof value.requestId !== "string" ||
    !REQUEST_ID.test(value.requestId)
  )
    return null;

  const envelope = {
    worldId: expected.worldId,
    channelToken: expected.channelToken,
    revision: expected.revision,
    requestId: value.requestId,
  };
  if (value.kind === "list-drafts") return { ...envelope, kind: value.kind };
  const recipe = parseScoreRecipe(value.recipe);
  if (value.kind === "simulate-draft" && recipe?.mode === "simulate" && !recipe.part) {
    return { ...envelope, kind: value.kind, recipe };
  }
  if (
    value.kind === "result" &&
    (value.scope === "public" || value.scope === "draft") &&
    (value.recipe === null || (recipe && (value.scope === "public" || recipe.mode === "simulate")))
  ) {
    return { ...envelope, kind: value.kind, scope: value.scope, recipe };
  }
  return null;
}

export function makeScoreViewerReply(request: ScoreViewerRequest, response: ScoreViewerReply) {
  const { worldId, channelToken, revision, requestId } = request;
  return {
    type: RESPONSE_TYPE,
    version: 1,
    worldId,
    channelToken,
    revision,
    requestId,
    ...response,
  };
}

// Registry reads and simulation are read-only and accept anonymous clients. Services
// identity gates draft data in this viewer and is never forwarded to the iframe.
const registryClient = (signal: AbortSignal) =>
  createDcnClient({
    accessToken: null,
    fetch: (input, init) => globalThis.fetch(input, { ...init, signal }),
  });

const formatHash = (value: unknown): string | null =>
  typeof value === "string" && /^(?:0x)?[a-f\d]{64}$/i.test(value)
    ? value.replace(/^0x/i, "").toLowerCase()
    : null;

function createFormatCheck(world: WorldDescriptor, client: ReturnType<typeof registryClient>) {
  const accepted = new Set((world.acceptedFormatHashes ?? []).map(formatHash));
  const lookups = new Map<string, Promise<boolean>>();
  return (hash: string): Promise<boolean> => {
    if (accepted.has(hash)) return Promise.resolve(true);
    const pending =
      lookups.get(hash) ?? client.formatInfo(hash, { limit: 1 }).then(isScoreNotationFormat);
    lookups.set(hash, pending);
    return pending;
  };
}

export async function listScoreDrafts(
  world: WorldDescriptor,
  owner: string,
  signal: AbortSignal,
): Promise<ScoreDraftEntry[]> {
  const client = registryClient(signal);
  const supportsFormat = createFormatCheck(world, client);
  const entries: ScoreDraftEntry[] = [];
  const names = new Set<string>();
  const cursors = new Set<string>();
  let after: string | undefined;

  do {
    signal.throwIfAborted();
    const account = await client.accountInfo(owner, { limit: 100, afterConnectors: after });
    if (normalizeScoreOwner(account.address) !== owner)
      throw new Error("Could not verify the draft account.");
    const page = (account.owned_connectors ?? []).filter((name) => {
      if (!CONNECTOR_NAME.test(name) || names.has(name)) return false;
      names.add(name);
      return true;
    });
    for (let index = 0; index < page.length; index += 8) {
      signal.throwIfAborted();
      const results = await Promise.allSettled(
        page.slice(index, index + 8).map(async (name) => {
          const definition = await client.connectorGet(name);
          const hash = formatHash(definition.format_hash);
          return definition.name === name &&
            isOwnedLocalEntity(definition, owner) &&
            hash &&
            (await supportsFormat(hash))
            ? { name, formatHash: hash }
            : null;
        }),
      );
      for (const result of results) {
        if (result.status === "fulfilled" && result.value) entries.push(result.value);
      }
    }
    const { hasMore, nextAfter } = resolveChainAccountCursor(account, "connectors");
    after = hasMore && nextAfter && !cursors.has(nextAfter) ? nextAfter : undefined;
    if (after) cursors.add(after);
  } while (after && cursors.size < 32);

  signal.throwIfAborted();
  return entries.sort((left, right) => left.name.localeCompare(right.name));
}

function assertScoreCount(world: WorldDescriptor, { particlesCount }: ScoreRecipe) {
  const limits = world.backend?.valueLimits?.particlesCount;
  if (limits && (particlesCount < limits.min || particlesCount > limits.max)) {
    throw new Error(`Score supports N between ${limits.min} and ${limits.max}.`);
  }
}

function assertPart(definition: RawChainConnectorResponse, recipe: ScoreRecipe) {
  const part = recipe.part;
  if (part && definition.dimensions?.[part.dimension]?.composite !== part.connector) {
    throw new Error("This score part no longer matches the connector.");
  }
}

export async function verifyScorePublicRecipe(
  world: WorldDescriptor,
  recipe: ScoreRecipe,
  signal: AbortSignal,
): Promise<ScoreRecipe> {
  assertScoreCount(world, recipe);
  const client = registryClient(signal);
  const root = await client.connectorGet(recipe.connector);
  if (root.name !== recipe.connector || !isPublishedChainAddress(root.address)) {
    throw new Error("Only published connectors can be shared.");
  }
  assertPart(root, recipe);
  if (recipe.part) {
    const child = await client.connectorGet(recipe.part.connector);
    if (child.name !== recipe.part.connector || !isPublishedChainAddress(child.address)) {
      throw new Error("Only published score parts can be shared.");
    }
  }
  signal.throwIfAborted();
  return recipe;
}

export async function simulateOwnedScoreDraft(
  world: WorldDescriptor,
  owner: string,
  recipe: ScoreRecipe,
  signal: AbortSignal,
) {
  assertScoreCount(world, recipe);
  const client = registryClient(signal);
  const definition = await client.connectorGet(recipe.connector);
  if (definition.name !== recipe.connector || !isOwnedLocalEntity(definition, owner)) {
    throw new Error("This draft does not belong to the current account.");
  }
  const hash = formatHash(definition.format_hash);
  if (!hash || !(await createFormatCheck(world, client)(hash))) {
    throw new Error("This draft's format does not contain notation data.");
  }
  signal.throwIfAborted();
  const result = await client.simulate(recipe.connector, recipe.particlesCount, recipe.dynamicRi);
  signal.throwIfAborted();
  return { streams: normalizeChainSimulateResponse(result), definition };
}

export function matchesDraftSimulation(
  recipe: ScoreRecipe,
  rendered: { recipe: ScoreRecipe; definition: RawChainConnectorResponse } | null,
): boolean {
  if (
    !rendered ||
    recipe.connector !== rendered.recipe.connector ||
    recipe.particlesCount !== rendered.recipe.particlesCount ||
    recipe.mode !== "simulate"
  )
    return false;
  const wanted = Object.entries(recipe.dynamicRi);
  if (
    wanted.length !== Object.keys(rendered.recipe.dynamicRi).length ||
    wanted.some(([position, coordinate]) => {
      const actual = rendered.recipe.dynamicRi[position];
      return (
        coordinate.start_point !== actual?.start_point ||
        coordinate.transformation_shift !== actual.transformation_shift
      );
    })
  )
    return false;
  try {
    assertPart(rendered.definition, recipe);
    return true;
  } catch {
    return false;
  }
}
