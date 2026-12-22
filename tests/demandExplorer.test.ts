// @vitest-environment node
import { DemandClient, DemandError, type DemandEdge } from "decentralised-art/demand";
import { describe, expect, it, vi } from "vitest";
import {
  example,
  fetchReport,
  graphPage,
  groups,
  inspect,
  outcome,
} from "../src/lib/explorer/demand";
import { evidenceLocation, search } from "../src/lib/explorer/demandScope";

const id = "0x" + "a".repeat(64),
  peer = "0x" + "b".repeat(40);
const edge: DemandEdge = {
  from: peer,
  to: example.address,
  depth: 1,
  trace_depth: 0,
  trace_address: [],
  tx_hash: id,
  tx_index: 2,
  block_number: example.from_block,
  block_hash: id,
  source: "trace_filter",
  evidence_id: id,
  op: "CALL",
  selector: null,
  success: true,
  reverted: false,
  recorded_at: 1778904050,
  parent_evidence_id: null,
};
const graph = {
  chain_id: 1,
  scope: "demand",
  ...example,
  complete: false,
  evidence: "provider_reported",
  edges: [edge],
  next_cursor: null,
  truncated: false,
  cache_coverage: "none",
};
const missing = () => Response.json({ code: "not_indexed" }, { status: 404 });
const api = (transport: typeof fetch) => new DemandClient({ baseUrl: "/dcn", fetch: transport });
describe("Demand Explorer source and selection", () => {
  it("finds reverse matches even on an exact cache miss without requesting RPC work", async () => {
    const traffic = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(Response.json(graph));
    const data = await inspect(api(traffic), example, new AbortController().signal);
    expect(data.exact).toBeNull();
    expect(data.graph.edges[0].evidence_id).toBe(id);
    expect(
      traffic.mock.calls.map(([url, opts]) => [String(url).split("?")[0], opts?.method]),
    ).toEqual([
      ["/dcn/demand", "GET"],
      ["/dcn/dependencies/" + example.address, "GET"],
    ]);
    expect(String(traffic.mock.calls[1][0])).toContain("scope=demand");
  });
  it("refuses a response for another direction or a mismatched block or trace path", async () => {
    for (const override of [
      { direction: "out" },
      { from_block: 0 },
      { edges: [{ ...edge, trace_depth: 1 }] },
      { edges: [{ ...edge, to: peer }] },
      { edges: [{ ...edge, block_number: 0 }] },
    ]) {
      const client = api(async () => Response.json({ ...graph, ...override }));
      await expect(graphPage(client, example, new AbortController().signal)).rejects.toBeInstanceOf(
        DemandError,
      );
    }
  });
  it("does not submit or retry when the API fails", async () => {
    const traffic = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json(
          { code: "rpc_rate_limited" },
          { status: 429, headers: { "retry-after": "300" } },
        ),
      );
    const client = api(traffic);
    await expect(inspect(client, example, new AbortController().signal)).rejects.toMatchObject({
      retryAfterSeconds: 300,
    });
    expect(traffic).toHaveBeenCalledTimes(1);
    expect(traffic.mock.calls[0][1]?.method).toBe("GET");
    await expect(
      fetchReport(client, example, new AbortController().signal, () => {}),
    ).rejects.toMatchObject({ status: 429 });
    expect(traffic).toHaveBeenCalledTimes(2);
  });
  it("handles single-block, creation and uncertain evidence separately from failure", () => {
    const one = search({ address: peer, direction: "out", height: "14" })!;
    expect(search(Object.fromEntries(new URLSearchParams(evidenceLocation(one))))).toEqual(one);
    const failed = { ...edge, op: "CREATE" as const, to: null, success: false, reverted: true };
    expect(groups([failed], one)[0].address).toBeNull();
    expect(outcome(failed)).toBe("Failed");
    expect(outcome({ ...edge, reverted: null })).toBe("Uncertain");
    expect(outcome({ ...edge, reverted: true })).toBe("Reverted");
    expect(outcome(edge)).toBe("Succeeded");
  });
});
