import { base } from "$app/paths";
import { hashValid, short, valid } from "$lib/explorer/model";
import type { WorldDescriptor } from "$lib/worlds/types";
import type { ActivityItem, ActivityLink } from "./activity";

export type Account = { id: string; label: string; identity?: string; role: string };
export type Work = {
  id: string;
  kind: "worlds" | "contract";
  name: string;
  href: string;
  account?: Account;
  world?: WorldDescriptor;
  item?: ActivityItem;
  /** The registry publication, including its PT Studio link, if available. */
  pt?: ActivityItem;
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

function deploymentKey(item: ActivityItem) {
  const { chainId, address, tx, ptNamespace } = item;
  if (
    (ptNamespace && ptNamespace !== "eip155") ||
    !Number.isSafeInteger(chainId) ||
    chainId < 1 ||
    !address ||
    !valid(address) ||
    /^0x0+$/i.test(address) ||
    !tx ||
    !hashValid(tx) ||
    /^0x0+$/i.test(tx)
  )
    return;
  return [chainId, address.toLowerCase(), tx.toLowerCase()].join(":");
}

function chainWork(item: ActivityItem, pt = item.kind === "pt" ? item : undefined): Work {
  // The PT registry can itself be the immediate CREATE2 deployer. Attribute
  // the publication to its owner and retain the deploying address for lookup.
  const actor = pt?.creator ? pt : item;
  const account = actor.creator
    ? {
        id: (actor.kind === "pt" ? "pt:" : "evm:") + actor.chainId + ":" + actor.creator,
        identity: actor.creator,
        label: short(actor.creator),
        role: actor.kind === "pt" ? "PT owner" : "Deployer",
      }
    : undefined;
  const records = pt && pt !== item ? [pt, item] : [item];
  const links = new Map<string, ActivityLink>();
  for (const record of records)
    for (const link of record.links) if (!links.has(link.href)) links.set(link.href, link);
  return {
    id: item.id,
    kind: "contract",
    name: pt?.name || item.name,
    href: item.href,
    account,
    item,
    pt,
    detail: item.description || pt?.description || "",
    links: Array.from(links.values()),
    text: [
      "contract",
      pt ? "PT performative transactions" : "",
      account?.label,
      ...records.flatMap((record) => [
        record.name,
        record.type,
        record.creator,
        short(record.creator),
        record.address,
        record.tx,
        record.description,
        ...record.methods,
        ...record.links.flatMap((l) => [l.name, l.role, l.address]),
      ]),
    ]
      .join(" ")
      .toLowerCase(),
  };
}

// Discovery is a mix, not a purported timeline. Lead with the most connected
// contract, then alternate media. Preserve the order within each other source.
export function discover(
  worlds: WorldDescriptor[],
  items: ActivityItem[],
  hasPT: boolean,
  demo = true,
): Work[] {
  const catalogue = worlds.map((w) => worldWork(w, hasPT));
  const publications = items.filter((i) => i.kind === "pt");
  // Demo PT and EVM run on separate Hardhat instances with the same chain ID.
  // On a shared network only merge the very same deployment, never a name
  // match, a different contract created by the same transaction, or a draft.
  const registry = new Map<string, ActivityItem>();
  if (!demo) {
    for (const pt of publications) {
      const key = deploymentKey(pt);
      if (key) registry.set(key, pt);
    }
  }
  const matched = new Set<ActivityItem>();
  const contracts = items
    .filter((i) => i.kind === "contract")
    .map((item) => {
      const key = deploymentKey(item);
      const pt = key ? registry.get(key) : undefined;
      if (pt) matched.add(pt);
      return chainWork(item, pt);
    });
  const pts = publications.filter((pt) => !matched.has(pt)).map((pt) => chainWork(pt));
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
