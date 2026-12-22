/** Serializable parameters for rerunning one Score result. Streams and account data stay out of URLs. */
export type ScoreRi = { start_point: number; transformation_shift: number };
export type ScorePart = { root: string; dimension: number; connector: string };
export type ScoreRecipe = {
  version: 1;
  connector: string;
  particlesCount: number;
  dynamicRi: Record<string, ScoreRi>;
  mode: "simulate" | "execute";
  part?: ScorePart;
  worldVersion?: string;
};

export type ScoreViewerContext = {
  revision: string;
  authenticated: boolean;
  recipe?: ScoreRecipe;
};

export const SCORE_WORLD_ID = "cb881a1e-e385-48d7-b8ad-06d2ae3c05f6";
const LOCAL_SCORE_ID = "2d907f0e-28ac-4b12-9d9d-c722f842a730";
const TICKET_PREFIX = "dcn_score_handoff_v1:";
const TICKET_TTL = 120_000;
const MAX_UINT32 = 0xffffffff;
const MAX_RECIPE_LENGTH = 8192;
const CONNECTOR = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const name = (value: unknown): value is string =>
  typeof value === "string" && CONNECTOR.test(value);
const uint32 = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_UINT32;

export const isScoreViewerWorld = (worldId: string, hostname: string): boolean =>
  worldId === SCORE_WORLD_ID ||
  (worldId === LOCAL_SCORE_ID && ["localhost", "127.0.0.1", "[::1]"].includes(hostname));

export const normalizeScoreOwner = (owner: unknown): string | null => {
  if (typeof owner !== "string" || !/^(?:0x)?[a-f\d]{40}$/i.test(owner.trim())) return null;
  return `0x${owner.trim().replace(/^0x/i, "").toLowerCase()}`;
};

export function parseScoreRecipe(value: unknown): ScoreRecipe | null {
  if (!record(value) || value.version !== 1) return null;
  const { connector, particlesCount, dynamicRi, mode, part, worldVersion } = value;
  if (!name(connector) || !uint32(particlesCount) || particlesCount < 1 || particlesCount > 128)
    return null;
  if (mode !== "simulate" && mode !== "execute") return null;
  if (!record(dynamicRi) || Object.keys(dynamicRi).length > 64) return null;
  const coordinates: Record<string, ScoreRi> = {};
  for (const [position, ri] of Object.entries(dynamicRi)) {
    if (!/^(?:0|[1-9]\d{0,9})$/.test(position) || !uint32(Number(position))) return null;
    if (!record(ri) || !uint32(ri.start_point) || !uint32(ri.transformation_shift)) return null;
    coordinates[position] = {
      start_point: ri.start_point,
      transformation_shift: ri.transformation_shift,
    };
  }
  if (
    worldVersion !== undefined &&
    (typeof worldVersion !== "string" || !/^[a-zA-Z0-9.+_-]{1,48}$/.test(worldVersion))
  )
    return null;
  let selection: ScorePart | undefined;
  if (part !== undefined) {
    if (
      !record(part) ||
      part.root !== connector ||
      !name(part.connector) ||
      !uint32(part.dimension)
    )
      return null;
    selection = { root: connector, dimension: part.dimension, connector: part.connector };
  }
  return {
    version: 1,
    connector,
    particlesCount,
    mode,
    dynamicRi: coordinates,
    ...(worldVersion !== undefined ? { worldVersion } : {}),
    ...(selection ? { part: selection } : {}),
  };
}

export const encodeScoreRecipe = (recipe: ScoreRecipe): string =>
  btoa(JSON.stringify(recipe)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function decodeScoreRecipe(value: string | null): ScoreRecipe | null {
  if (!value || value.length > MAX_RECIPE_LENGTH || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    return parseScoreRecipe(JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/"))));
  } catch {
    return null;
  }
}

function readScoreDraftTicket(key: string): Record<string, unknown> | null {
  try {
    const ticket: unknown = JSON.parse(localStorage.getItem(TICKET_PREFIX + key) ?? "null");
    const now = Date.now();
    if (
      record(ticket) &&
      typeof ticket.expires === "number" &&
      ticket.expires > now &&
      ticket.expires <= now + TICKET_TTL
    )
      return ticket;
  } catch {
    // A malformed or inaccessible ticket cannot be used.
  }
  revokeScoreDraftHandoff(key);
  return null;
}

export function revokeScoreDraftHandoff(key: string): void {
  if (!KEY.test(key)) return;
  try {
    localStorage.removeItem(TICKET_PREFIX + key);
  } catch {
    // Storage can be disabled; no handoff can be consumed in that case.
  }
}

export function stageScoreDraftHandoff(
  worldId: string,
  ownerId: string,
  recipe: ScoreRecipe,
): string | undefined {
  const owner = normalizeScoreOwner(ownerId);
  const validated = parseScoreRecipe(recipe);
  if (!owner || !validated || validated.mode !== "simulate") return;
  try {
    const previous = Object.keys(localStorage).filter((key) => key.startsWith(TICKET_PREFIX));
    for (const key of previous) readScoreDraftTicket(key.slice(TICKET_PREFIX.length));
    const key = crypto.randomUUID();
    // Only the owner and a local, short-lived ticket are used in the handoff. A draft's name
    // and settings never appear in the browser URL, clipboard, or server request for the page.
    localStorage.setItem(
      TICKET_PREFIX + key,
      JSON.stringify({ worldId, owner, recipe: validated, expires: Date.now() + TICKET_TTL }),
    );
    window.setTimeout(() => revokeScoreDraftHandoff(key), TICKET_TTL);
    return key;
  } catch {
    return;
  }
}

export function consumeScoreDraftHandoff(
  worldId: string,
  ownerId: string,
  key: string,
): ScoreRecipe | null {
  const owner = normalizeScoreOwner(ownerId);
  if (!owner || !KEY.test(key)) return null;
  const ticket = readScoreDraftTicket(key);
  if (ticket?.worldId !== worldId || ticket.owner !== owner) return null;
  revokeScoreDraftHandoff(key);
  const recipe = parseScoreRecipe(ticket.recipe);
  return recipe?.mode === "simulate" ? recipe : null;
}
