import {
  buildWorldAssetUrl,
  getWorld,
  listWorlds,
  WORLD_ASSET_PATH_PREFIX,
  type ListWorldsOptions,
} from "./api";
import { backendWorldToFrontendDescriptor, type BackendWorldDescriptor } from "./contract";
import {
  mergeWorldDescriptors,
  MIDI_CLIP_WORLD,
  MUSICXML_SCORE_WORLD,
  TONE_WORLD,
} from "./registry";
import type { WorldDescriptor } from "./types";

export type WorldCatalogue = {
  worlds: WorldDescriptor[];
  open: (world: WorldDescriptor) => void;
  preview: (world: WorldDescriptor) => string;
  canManage: (world: WorldDescriptor) => boolean;
  loading: boolean;
  hasMore: boolean;
  error: string;
  loadMore: () => void;
};

// A source supplies validated public metadata. It cannot grant first-party iframe permissions.
// A future IPFS source can resolve its content through the same Services asset boundary.
export type WorldCatalogueSource = {
  list: (options: ListWorldsOptions) => Promise<BackendWorldDescriptor[]>;
  get: (id: string) => Promise<BackendWorldDescriptor>;
};

export const servicesWorldSource: WorldCatalogueSource = { list: listWorlds, get: getWorld };

export const catalogueWorlds = (
  published: readonly BackendWorldDescriptor[],
  includeFirstParty: boolean,
): WorldDescriptor[] =>
  mergeWorldDescriptors({
    backendWorlds: published,
    firstPartyWorlds: [TONE_WORLD, MUSICXML_SCORE_WORLD, MIDI_CLIP_WORLD],
    includeFirstParty,
  });

const assetUrl = (urn: string, pageUrl: string) => {
  try {
    const root = new URL(buildWorldAssetUrl(`${WORLD_ASSET_PATH_PREFIX}/`), pageUrl);
    const url = new URL(buildWorldAssetUrl(urn), pageUrl);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.origin !== root.origin ||
      !url.pathname.startsWith(root.pathname) ||
      /%(?:2f|5c|25)/i.test(url.pathname)
    )
      return null;
    return url;
  } catch {
    return null;
  }
};

export function cataloguePreview(world: WorldDescriptor, pageUrl: string): string {
  if (world.source !== "backend" || !world.backend?.previewUrn) return "";
  const url = assetUrl(world.backend.previewUrn, pageUrl);
  if (!url) return "";
  url.searchParams.set("v", world.backend.bundleHash);
  return url.href;
}

export const isPublicWorld = (world: BackendWorldDescriptor, pageUrl: string): boolean =>
  world.status === "active" &&
  world.surfaces.includes("world-page") &&
  Boolean(assetUrl(world.entryUrn, pageUrl));

export async function resolveCatalogueLink(
  id: string,
  loaded: readonly WorldDescriptor[],
  source: WorldCatalogueSource | null,
  pageUrl: string,
): Promise<WorldDescriptor | undefined> {
  const match = loaded.find((world) => world.id === id);
  if (match) return match;
  if (!source || !id || id === "." || id === "..") return undefined;
  const world = await source.get(id);
  if (world.id !== id || !isPublicWorld(world, pageUrl)) return undefined;
  return backendWorldToFrontendDescriptor(world);
}
