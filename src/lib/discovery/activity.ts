import { base } from "$app/paths";
import type {
  ChainFeedEntityType,
  RawChainFeedItem,
  RawChainFeedPayload,
} from "$lib/chain/eventFeedApi";
import type { RawChainConnectorResponse } from "$lib/chain/registryApi";
import { client, request } from "$lib/explorer/client";
import {
  hashValid,
  mergeRows,
  methods,
  same,
  short,
  signature,
  valid,
  type Config,
  type Entry,
  type Snapshot,
  type Source,
} from "$lib/explorer/model";

export const SEPOLIA_CANON = "0xf9ab4ca399a1e904ed18bb4e4005dc92021c9eb6";
const FEATURED_LIMIT = 8;
const LINK_LIMIT = 12;
const FEED_LIMIT = 32;

export type ActivityLink = { name: string; href: string; role: string; address?: string };
export type ActivityItem = {
  id: string;
  kind: "pt" | "contract";
  type: ChainFeedEntityType | "contract";
  name: string;
  description: string;
  address?: string;
  creator?: string;
  creatorRole?: "owner" | "deployer";
  block?: number;
  /** Feed timestamp (ms) or the observed chain timestamp (ms), when available. */
  timestamp?: number;
  chainId: number;
  tx?: string;
  href: string;
  links: ActivityLink[];
  methods: string[];
  verified: boolean;
};
export type ActivityFeed = {
  items: ActivityItem[];
  chainId?: number;
  live: boolean;
  demo: boolean;
  issues: string[];
};

export function contractHref(chainId: number, address: string) {
  return (
    base +
    "/explore?" +
    new URLSearchParams({ chain: String(chainId), address: address.toLowerCase(), tab: "overview" })
  );
}
function ptHref(type: ChainFeedEntityType, name: string) {
  return base + "/studio?" + new URLSearchParams({ network_kind: type, network_id: name });
}
function wallet(value: unknown) {
  if (typeof value !== "string") return;
  const address = value.startsWith("0x") ? value : "0x" + value;
  return valid(address) && !/^0x0+$/.test(address) ? address.toLowerCase() : undefined;
}
function natural(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
function label(value: unknown, limit = 100) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}
function contractItem(row: Entry, chainId: number, source?: Source): ActivityItem {
  const address = row.address.toLowerCase();
  const creator = wallet(row.creator) || wallet(row.owner);
  const abi = source?.status === "verified" ? source.abi : row.abi;
  return {
    id: "contract:" + chainId + ":" + address,
    kind: "contract",
    type: "contract",
    name: label(row.name) || label(source?.contractName) || short(address),
    description: label(row.metadata?.description, 400),
    address,
    chainId,
    creator,
    creatorRole: creator ? "deployer" : undefined,
    block: natural(row.block_number),
    tx: row.tx_hash && hashValid(row.tx_hash) ? row.tx_hash : undefined,
    href: contractHref(chainId, address),
    links: [],
    methods: methods(abi || [])
      .slice(0, 32)
      .map(signature),
    verified: source?.status === "verified" && source.match === "exact_match",
  };
}

function addContractLink(item: ActivityItem, items: ActivityItem[], to: string, role: string) {
  if (!valid(to) || same(to, item.address) || item.links.length >= LINK_LIMIT) return;
  const address = to.toLowerCase();
  if (item.links.some((link) => link.address === address)) return;
  const other = items.find((row) => row.address === address);
  item.links.push({
    address,
    name: other?.name || short(address),
    role: label(role) || "dependency",
    href: contractHref(item.chainId, address),
  });
}

// Read NatSpec titles only from an exact-match file, never treat a related
// declaration as independent verification of its deployed bytecode.
function titleFor(source: Source, name: string) {
  for (const file of (source.files || []).slice(0, 8)) {
    let title = "";
    for (const line of file.content.slice(0, 131072).split("\n")) {
      const match = line.match(/^\s*\/\/\/\s*@title\s+(.+)/);
      if (match) title = label(match[1], 400);
      if (!title || !line.trim() || line.trim().startsWith("///")) continue;
      if (line.match(/^\s*(?:abstract\s+)?contract\s+([\w$]+)/)?.[1] === name) return title;
      title = "";
    }
  }
  return "";
}

async function liveContracts(chainId: number, address: string, signal: AbortSignal) {
  if (chainId !== 11155111 || !valid(address)) throw Error("Invalid Sepolia target");
  // The live proxy exposes a single read-only snapshot, not an indexed catalogue or PT registry.
  const snap = await client(chainId, signal).read<Snapshot & { chain_id: number }>(
    "sepolia/" + address.toLowerCase(),
  );
  if (
    !snap.live ||
    snap.chain_id !== chainId ||
    !same(snap.address, address) ||
    !same(snap.entry.address, address)
  )
    throw Error("Unexpected snapshot");
  const main = contractItem(snap.entry, chainId, snap.source);
  const trace = snap.execution;
  const frames =
    trace?.success && same(trace.tx_hash, main.tx)
      ? (trace.frames || []).filter((f) => f.success && !f.reverted)
      : [];
  const items = [main];
  for (const row of mergeRows(snap.related || []).slice(0, FEATURED_LIMIT - 1)) {
    if (same(row.address, main.address)) continue;
    const created = frames.find(
      (f) => (f.op === "CREATE" || f.op === "CREATE2") && same(f.to, row.address),
    );
    items.push(
      contractItem(
        created
          ? { ...row, creator: created.from, block_number: main.block, tx_hash: main.tx }
          : row,
        chainId,
      ),
    );
  }
  for (const item of items) {
    if (main.verified && snap.source && !item.description)
      item.description = titleFor(snap.source, item.name);
    const seconds = natural(trace?.block_timestamp);
    if (seconds && same(item.tx, trace?.tx_hash)) item.timestamp = seconds * 1000;
  }
  for (const f of snap.discovery?.findings || []) {
    if (f.contract === true) addContractLink(main, items, f.address, f.evidence || f.source);
  }
  for (const frame of frames) {
    const origin = items.find((item) => same(item.address, frame.from));
    if (origin && frame.to && items.some((item) => same(item.address, frame.to)))
      addContractLink(origin, items, frame.to, frame.method || frame.op);
  }
  return items;
}

async function indexedContracts(config: Config, signal: AbortSignal, issues: string[]) {
  const api = client(config.chain_id, signal);
  const [catalogue, creations] = await Promise.allSettled([
    api.catalogue(0, { limit: FEATURED_LIMIT }),
    api.creations(undefined, { limit: FEATURED_LIMIT }),
  ]);
  if (catalogue.status === "rejected" && creations.status === "rejected") throw Error("No index");
  if (catalogue.status === "rejected") issues.push("Contract catalogue unavailable.");
  if (creations.status === "rejected") issues.push("Deployment history unavailable.");
  const listed = catalogue.status === "fulfilled" ? catalogue.value.items : [];
  const created = creations.status === "fulfilled" ? creations.value.items : [];
  const rows = mergeRows(created, listed)
    .sort((a, b) => (b.block_number ?? 0) - (a.block_number ?? 0))
    .slice(0, FEATURED_LIMIT);
  const results = await Promise.all(
    rows.map(async (row) => {
      const info = {
        item: contractItem(row, config.chain_id),
        edges: [] as { to: string; role: string }[],
      };
      try {
        if (listed.some((e) => same(e.address, row.address))) {
          const detail = await api.read<Entry & { dependencies?: unknown[] }>(
            "deployments/" + row.address,
          );
          if (!same(detail.address, row.address)) throw Error("Unexpected contract");
          info.item = contractItem({ ...row, ...detail }, config.chain_id);
          if (detail.dependencies?.length) {
            const graph = await api.graph(row.address, "out", { limit: LINK_LIMIT });
            info.edges = graph.edges
              .filter((edge) => same(edge.from, row.address))
              .slice(0, LINK_LIMIT);
          }
        } else if (config.demo) {
          const local = await api.read<Source>("source/" + row.address);
          // A local mirror can supply a name and interface without a public registry badge.
          if (local.status === "verified") {
            info.item = contractItem(
              { ...row, name: row.name || local.contractName, abi: local.abi },
              config.chain_id,
            );
          }
        }
      } catch {
        const warning = "Some contract details are unavailable.";
        if (!issues.includes(warning)) issues.push(warning);
      }
      return info;
    }),
  );
  const items = results.map((info) => info.item);
  for (const { item, edges } of results)
    for (const edge of edges) addContractLink(item, items, edge.to, edge.role);
  return items;
}

async function ptRead<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(base + "/chain/" + path, {
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  });
  if (!response.ok) throw Error("PT registry unavailable");
  return response.json();
}
function ptName(name: unknown): name is string {
  return typeof name === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(name);
}
function publication(row: RawChainFeedItem, chainId: number): ActivityItem | undefined {
  const payload = row?.payload as RawChainFeedPayload | undefined;
  if (!payload) return;
  const type = payload.type;
  if (type !== "connector" && type !== "transformation" && type !== "condition") return;
  if (row.visible !== true || row.status !== "finalized" || row.event_type !== type + "_added")
    return;
  const network =
    typeof row.feed_id === "string" ? row.feed_id.match(/^(?:eip155|local):(\d+):/) : null;
  if (network && Number(network[1]) !== chainId) return;
  const name = payload.name,
    creator = wallet(payload.owner);
  if (!ptName(name) || !creator || typeof row.tx_hash !== "string" || !hashValid(row.tx_hash))
    return;
  const tx = row.tx_hash.toLowerCase();
  return {
    id: ["pt", chainId, type, name, tx].join(":"),
    kind: "pt",
    type,
    name,
    description: "",
    creator,
    creatorRole: "owner",
    chainId,
    tx,
    block: natural(row.block_number),
    timestamp: natural(row.created_at_ms),
    href: ptHref(type, name),
    links: [],
    methods: [],
    verified: false,
  };
}
async function ptActivity(chainId: number, signal: AbortSignal, issues: string[]) {
  const page = await ptRead<{ items: RawChainFeedItem[] }>(
    "feed?limit=" + FEED_LIMIT + "&include_unfinalized=1",
    signal,
  );
  if (!Array.isArray(page.items)) throw Error("Invalid PT feed");
  // A local projector can expose the same entity under local and eip155 keys.
  const unique = new Map<string, ActivityItem>();
  const records = page.items.slice(0, FEED_LIMIT);
  const canonical = (row: RawChainFeedItem) =>
    String(row?.feed_id).startsWith("eip155:" + chainId + ":");
  records.sort((a, b) => Number(canonical(b)) - Number(canonical(a)));
  for (const row of records) {
    const item = publication(row, chainId);
    if (!item) continue;
    const key = item.type + ":" + item.name;
    if (!unique.has(key)) unique.set(key, item);
  }
  const items = [...unique.values()].slice(0, FEATURED_LIMIT);
  await Promise.all(
    items.map(async (item) => {
      try {
        const detail = await ptRead<RawChainConnectorResponse>(
          item.type + "/" + encodeURIComponent(item.name),
          signal,
        );
        if (detail.name !== item.name || wallet(detail.owner) !== item.creator)
          throw Error("Unexpected PT");
        item.address = wallet(detail.address);
        if (item.type !== "connector") return;
        function refer(type: ChainFeedEntityType, name?: string) {
          if (!ptName(name) || item.links.length >= LINK_LIMIT) return;
          const href = ptHref(type, name);
          if (href !== item.href && !item.links.some((link) => link.href === href))
            item.links.push({ name, href, role: type });
        }
        refer("condition", detail.condition_name || detail.conditionName);
        for (const dim of (detail.dimensions || []).slice(0, 32)) {
          refer("connector", dim.composite);
          for (const trans of (dim.transformations || []).slice(0, 32))
            refer("transformation", trans.name);
        }
      } catch {
        const warning = "Some PT details are unavailable.";
        if (!issues.includes(warning)) issues.push(warning);
      }
    }),
  );
  return items;
}

export async function loadActivity(
  signal: AbortSignal,
  address = SEPOLIA_CANON,
): Promise<ActivityFeed> {
  const feed: ActivityFeed = { items: [], demo: false, live: false, issues: [] };
  const timed = (ms: number) => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  signal.throwIfAborted();
  try {
    const config = await request<Config>("config", timed(5000));
    if (!natural(config.chain_id) || typeof config.demo !== "boolean")
      throw Error("Unexpected network");
    feed.chainId = config.chain_id;
    feed.demo = config.demo;
    feed.live = !!config.live;
    if (feed.live) {
      feed.items = await liveContracts(config.chain_id, address, timed(30000));
    } else {
      const [contracts, pts] = await Promise.allSettled([
        indexedContracts(config, timed(8000), feed.issues),
        ptActivity(config.chain_id, timed(5000), feed.issues),
      ]);
      if (contracts.status === "fulfilled") feed.items.push(...contracts.value);
      else feed.issues.push("Contract index unavailable.");
      if (pts.status === "fulfilled") feed.items.push(...pts.value);
      else feed.issues.push("PT feed unavailable.");
    }
  } catch {
    feed.issues.push(
      feed.live ? "Sepolia snapshot unavailable." : "Network configuration unavailable.",
    );
  }
  signal.throwIfAborted();
  return feed;
}
