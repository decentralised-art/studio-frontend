import { base } from "$app/paths";
import {
  errorText,
  mergeRows,
  same,
  valid,
  type Discovery,
  type Entry,
  type EventItem,
  type Graph,
  type List,
  type Snapshot,
  type Source,
} from "./model";
export type Options = Record<string, string | number | boolean | undefined>;
export async function request<T>(
  path: string,
  signal: AbortSignal,
  params: Options = {},
  payload?: unknown,
): Promise<T> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  const r = await fetch(base + "/dcn/" + path + (q.size ? "?" + q : ""), {
    signal,
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    ...(payload
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      : {}),
  });
  const data = await r.json().catch(() => null);
  if (!data || !r.ok) throw Error(data?.message || "DCN returned HTTP " + r.status);
  return data as T;
}
export function client(chain_id: number, signal: AbortSignal) {
  const read = <T>(path: string, params: Options = {}) =>
    request<T>(path, signal, { chain_id, ...params });
  const post = <T>(path: string, payload: object) =>
    request<T>(path, signal, {}, { chain_id, ...payload });
  const graph = (a: string, direction: string, params: Options = {}) =>
    read<Graph>("dependencies/" + a, { direction, limit: 200, ...params });
  const events = (a: string, direction: string, params: Options = {}) =>
    read<List<EventItem>>("observations/" + a, { direction, kind: "call", limit: 100, ...params });
  const catalogue = (offset: number, filter: Options = {}) =>
    read<List<Entry>>("deployments", { limit: 100, offset, ...filter });
  const creations = (cursor?: string, filter: Options = {}) =>
    read<List<Entry>>("creations", { limit: 100, cursor, ...filter });
  async function snapshot(entry: Entry, demo = false): Promise<Snapshot> {
    const address = entry.address.toLowerCase(),
      issues: string[] = [];
    if (!valid(address)) throw Error("Invalid contract address");
    async function part<T>(key: string, p: Promise<T>) {
      try {
        return await p;
      } catch (e) {
        if (signal.aborted) throw e;
        issues.push(key + " · " + errorText(e));
        return undefined;
      }
    }
    const inCatalogue = !!entry.owner;
    const details =
      demo && entry.creator && !entry.owner
        ? Promise.resolve(undefined)
        : read<Entry>("deployments/" + address).catch((e) => {
            if (inCatalogue || signal.aborted) throw e;
            return undefined;
          });
    const [detail, source, outgoing, incoming, past, received, sent, initialDiscovery, creation] =
      await Promise.all([
        part("Catalogue", details),
        part("Registry", read<Source>("source/" + address)),
        part("Dependencies", graph(address, "out")),
        part("Used by", graph(address, "in")),
        part("History", graph(address, "out", { history: true })),
        part("Calls received", events(address, "in")),
        part("Calls made", events(address, "out")),
        part("Discovery", post<Discovery>("discover", { address })),
        entry.block_number !== undefined
          ? undefined
          : part("Creation", creations(undefined, { address })),
      ]);
    let discovery = initialDiscovery;
    if (!detail && source?.status === "verified" && source.abi.length) {
      discovery =
        (await part(
          "Registry getters",
          post<Discovery>("discover", { address, abi: source.abi }),
        )) || discovery;
    }
    const row =
      mergeRows(creation?.items || [], [entry], detail ? [detail] : []).find((e) =>
        same(address, e.address),
      ) || entry;
    if (discovery && row.code_hash && !same(row.code_hash, discovery.code_hash))
      issues.push("Current code differs from the catalogue. Review the interface before use.");
    if (!detail && !row.block_number && !discovery)
      issues.push("No deployment or runtime evidence was available for this address.");
    return {
      address,
      entry: row,
      source,
      outgoing,
      incoming,
      past,
      received,
      sent,
      discovery,
      issues,
    };
  }
  return { read, post, graph, events, creations, catalogue, snapshot };
}
