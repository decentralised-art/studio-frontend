import {
  DemandError,
  type DemandClient,
  type DemandEdge,
  type DemandGraphPage,
  type DemandPage,
  type DemandPending,
  type DemandStaticEdge,
} from "decentralised-art/demand";
import { pageSize, type Search } from "./demandScope";
import { hashValid, same, valid } from "./model";

export type Report = { exact: DemandPage | null; graph: DemandGraphPage };
export const example: Search = {
  address: "0x1642634c8cb1c9f1b84c9a1a08534f8c3f4e89f8",
  direction: "in",
  from_block: 26679958,
  to_block: 26679960,
};

export type Connection = DemandEdge | DemandStaticEdge;
export type Checks = { verify: boolean; proxy: boolean };
export function peerOf(edge: DemandStaticEdge, range: Search): string;
export function peerOf(edge: Connection, range: Search): string | null;
export function peerOf(edge: Connection, range: Search) {
  return range.direction === "in" ? edge.from : edge.to;
}
export function outcome(edge: Pick<DemandEdge, "success" | "reverted">) {
  return !edge.success
    ? "Failed"
    : edge.reverted === true
      ? "Reverted"
      : edge.reverted === null
        ? "Uncertain"
        : "Succeeded";
}
export function groups(edges: DemandEdge[], range: Search, links: DemandStaticEdge[] = []) {
  const peers = new Map<
    string | null,
    { address: string | null; rows: DemandEdge[]; links: DemandStaticEdge[] }
  >();
  for (const edge of [...edges, ...links]) {
    const address = peerOf(edge, range)?.toLowerCase() ?? null;
    const peer = peers.get(address) ?? { address, rows: [], links: [] };
    if ("evidence_id" in edge) peer.rows.push(edge);
    else peer.links.push(edge);
    peers.set(address, peer);
  }
  return [...peers.values()];
}

export function timestamp(seconds?: number | null) {
  return seconds ? new Date(seconds * 1000).toLocaleString() : "Unavailable";
}

function query(range: Search) {
  const { address, direction, from_block, to_block } = range;
  return {
    chain_id: 1,
    address,
    direction,
    limit: pageSize,
    ...(from_block === to_block ? { height: from_block } : { from_block, to_block }),
  };
}
function assertRange(result: DemandPage | DemandGraphPage, range: Search) {
  if (
    result.chain_id !== 1 ||
    result.from_block !== range.from_block ||
    result.to_block !== range.to_block
  )
    throw new DemandError(
      502,
      "identity_mismatch",
      "The response belongs to a different block range.",
    );
}

export async function graphPage(
  client: DemandClient,
  range: Search,
  signal: AbortSignal,
  cursor?: string,
) {
  const { address, direction, from_block, to_block } = range;
  const query = { direction, from_block, to_block, chain_id: 1, limit: pageSize, depth: 1, cursor };
  let graph: DemandGraphPage;
  try {
    graph = await client.dependencies(address, { ...query, quality: true }, { signal });
  } catch (e) {
    // Older servers explicitly reject the added field. Never downgrade a
    // failed verification, a stale cursor or a malformed quality response.
    if (!(e instanceof DemandError && e.status === 400 && e.message === "Unknown field: quality"))
      throw e;
    graph = await client.dependencies(address, query, { signal });
  }
  assertRange(graph, range);
  if (
    !same(graph.address, address) ||
    graph.direction !== direction ||
    graph.edges.length > pageSize ||
    (graph.quality &&
      (graph.quality.from_block !== from_block ||
        graph.quality.to_block !== to_block ||
        graph.quality.proxy_history.some((entry) => !same(entry.address, address)) ||
        graph.quality.static_edges.some(
          (edge) => !same(direction === "in" ? edge.to : edge.from, address),
        ))) ||
    !graph.edges.every(
      (edge) =>
        valid(edge.from) &&
        (edge.to === null || valid(edge.to)) &&
        same((direction === "in" ? edge.to : edge.from) ?? "", address) &&
        Number.isSafeInteger(edge.block_number) &&
        edge.block_number >= from_block &&
        edge.block_number <= to_block &&
        hashValid(edge.tx_hash) &&
        hashValid(edge.block_hash) &&
        Array.isArray(edge.trace_address) &&
        edge.trace_depth === edge.trace_address.length &&
        edge.depth === 1 &&
        typeof edge.success === "boolean" &&
        (edge.reverted === null || typeof edge.reverted === "boolean"),
    )
  )
    throw new DemandError(
      502,
      "invalid_graph",
      "The graph did not match this address and direction.",
    );
  return graph;
}

// A reverse link may already be visible through somebody else's retained trace.
// A miss for this exact query alone is not evidence that the peer list is empty.
export async function inspect(
  client: DemandClient,
  range: Search,
  signal: AbortSignal,
): Promise<Report> {
  let exact = null;
  try {
    exact = await client.cached(query(range), { signal });
    assertRange(exact, range);
  } catch (e) {
    if (!(e instanceof DemandError && e.status === 404 && e.code === "not_indexed")) throw e;
  }
  signal.throwIfAborted();
  return { exact, graph: await graphPage(client, range, signal) };
}

// The UI calls this only from its explicit RPC button. Resuming a pending
// task uses its existing identifier; no retry ever issues another POST.
export async function fetchReport(
  client: DemandClient,
  range: Search,
  signal: AbortSignal,
  onPending: (job: DemandPending) => void,
  current?: DemandPending,
  checks?: Checks,
): Promise<Report> {
  const job =
    current ??
    (await client.submit(
      {
        ...query(range),
        method: "trace_filter",
        ...(checks?.verify && { verify_traces: true }),
        ...(checks?.proxy && { proxy_address: range.address }),
      },
      { async: true, allowRpc: true, signal },
    ));
  if ("job_id" in job) onPending(job);
  const completed = await client.wait(job, { signal, maxPolls: 60, requireDual: checks?.verify });
  assertRange(completed, range);
  signal.throwIfAborted();
  return inspect(client, range, signal);
}

export function failure(e: unknown) {
  if (!(e instanceof DemandError))
    return "The local server could not be reached. Check the connection and try the cache again.";
  const messages: Record<string, string> = {
    stale_cursor:
      "The index changed while paging. Check the cache again to start from the first page.",
    job_not_found:
      "The job expired or the server restarted. Check the cache for a completed result.",
    poll_limit: "The job is still pending. Resume polling to check it again.",
    rpc_budget_exceeded:
      "The local RPC allowance has been reached. Cached results remain available.",
    rpc_quota_exceeded: "The provider’s quota has been reached. Cached results remain available.",
    rpc_rate_limited: "The RPC provider is limiting requests.",
    demand_queue_full: "The trace queue is full.",
    trace_limit: "This query returned too much data. Choose a smaller block range.",
    trace_disagreement: "The two providers reported different traces. The new report was rejected.",
    trace_reference_unavailable:
      "A second trace provider is unavailable. Verification could not finish.",
    provider_disagreement: "Providers disagree on the block or transaction order.",
    evidence_conflict: "The retained reports conflict. Check the affected ranges again.",
    job_budget_exceeded: "This job reached its RPC budget. Try a smaller range.",
    trace_unavailable: "The provider cannot trace this range.",
    not_confirmed: "This block has not been confirmed yet.",
    reorg: "The block changed during the check. No partial result was saved.",
  };
  return (
    (messages[e.code] || e.message || "The local API could not process this request.") +
    (e.status ? ` (HTTP ${e.status} · ${e.code})` : "") +
    (e.retryAfterSeconds ? ` Retry in ${e.retryAfterSeconds} s.` : "")
  );
}
