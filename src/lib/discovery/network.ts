import { base } from "$app/paths";
import { short } from "$lib/explorer/model";
import type { WorldDescriptor } from "$lib/worlds/types";
import type { ActivityItem, ActivityLink } from "./activity";

export type Account = { id: string; label: string; identity?: string; role: string };
export type Work = {
  id: string;
  kind: "worlds" | "contract" | "pt";
  name: string;
  href: string;
  account?: Account;
  world?: WorldDescriptor;
  item?: ActivityItem;
  detail: string;
  links: ActivityLink[];
  text: string;
};

const studies: Record<string, string> = {
  "world.tone-world": "Hear a sixteen-note study recomposed in sound and motion.",
  "world.midi-clip": "Explore the same phrase on a piano roll and take the MIDI file with you.",
  "world.musicxml-score": "Read the sixteen-note study as a score and listen along.",
};
function worldWork(world: WorldDescriptor, hasPT: boolean): Work {
  const local = world.source === "first-party";
  const owner = world.backend?.ownerId;
  const account = local
    ? { id: "dcn", label: "decentralised.art", role: "World publisher" }
    : owner
      ? { id: "user:" + owner, label: short(owner), identity: owner, role: "World owner" }
      : undefined;
  const connectors = [
    ...new Set((world.acceptedConnectorSets || []).flatMap((s) => s.connectors)),
  ].filter(Boolean);
  const links = hasPT
    ? connectors.slice(0, 8).map((name) => ({
        name,
        role: "accepted connector",
        href:
          base + "/studio?" + new URLSearchParams({ network_kind: "connector", network_id: name }),
      }))
    : [];
  const detail = (local && studies[world.id]) || world.shortDescription || world.description;
  return {
    id: "world:" + world.id,
    kind: "worlds",
    name: world.name,
    href: base + "/?" + new URLSearchParams({ world: world.id }),
    account,
    world,
    detail,
    links,
    text: [
      world.name,
      world.slug,
      world.id,
      detail,
      world.description,
      account?.label,
      owner,
      ...connectors,
      ...world.acceptedPluginIds,
      ...(world.acceptedScalars || []),
    ]
      .join(" ")
      .toLowerCase(),
  };
}

function chainWork(item: ActivityItem): Work {
  const account = item.creator
    ? {
        id: (item.kind === "pt" ? "pt:" : "evm:") + item.chainId + ":" + item.creator,
        identity: item.creator,
        label: short(item.creator),
        role: item.creatorRole === "owner" ? "PT owner" : "Deployer",
      }
    : undefined;
  return {
    id: item.id,
    kind: item.kind,
    name: item.name,
    href: item.href,
    account,
    item,
    detail: item.description,
    links: item.links,
    text: [
      item.name,
      item.type,
      item.creator,
      account?.label,
      item.address,
      item.tx,
      item.description,
      ...item.methods,
      ...item.links.flatMap((l) => [l.name, l.role, l.address]),
    ]
      .join(" ")
      .toLowerCase(),
  };
}

// Discovery is a mix, not a purported timeline. Lead with the most connected
// contract, then alternate media. Preserve the order within each other source.
export function discover(worlds: WorldDescriptor[], items: ActivityItem[], hasPT: boolean): Work[] {
  const catalogue = worlds.map((w) => worldWork(w, hasPT));
  const contracts = items.filter((i) => i.kind === "contract").map(chainWork);
  const pts = items.filter((i) => i.kind === "pt").map(chainWork);
  const lead = contracts.reduce(
    (index, w, i) => (w.links.length > contracts[index].links.length ? i : index),
    0,
  );
  if (lead) contracts.unshift(...contracts.splice(lead, 1));
  const works: Work[] = [];
  for (let i = 0; i < Math.max(contracts.length, pts.length, catalogue.length); i++) {
    for (const group of [catalogue, contracts, pts]) if (group[i]) works.push(group[i]);
  }
  return works;
}

export function accountsFor(works: Work[]) {
  const profiles = new Map<string, Account & { roles: Set<string>; total: number }>();
  for (const { account } of works) {
    if (!account) continue;
    const profile = profiles.get(account.id) ?? { ...account, roles: new Set<string>(), total: 0 };
    profile.roles.add(account.role);
    profile.total++;
    profiles.set(account.id, profile);
  }
  return Array.from(profiles.values()).sort((a, b) => b.total - a.total);
}

export function matches(work: Work, query: string) {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((term) => work.text.includes(term));
}
export function readList(key: string): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(data))
      return [
        ...new Set(data.filter((s): s is string => typeof s === "string" && s.length < 512)),
      ].slice(0, 2000);
  } catch {
    /* Unavailable browser storage is handled when saving. */
  }
  return [];
}

export function toggleList(key: string, id: string) {
  const previous = readList(key);
  const next = previous.includes(id) ? previous.filter((s) => s !== id) : [id, ...previous];
  if (next.length > 2000) throw new Error("Too many entries");
  localStorage.setItem(key, JSON.stringify(next));
  return next;
}
