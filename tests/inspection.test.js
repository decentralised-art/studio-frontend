import { afterEach, describe, expect, it, vi } from "vitest";
import {
  inspectionBudget,
  inspectionHeaders,
  inspectionJson,
  localRequest,
  sourceUrl,
} from "../scripts/sepolia-access.mjs";
import { SEPOLIA_GENESIS, SEPOLIA_ID, sepoliaRpc } from "../scripts/sepolia-rpc.mjs";
import { HistoryUnavailable, inspectCreation } from "../scripts/trace-evidence.mjs";

const address = "0x" + "12".repeat(20);
const from = "0x" + "34".repeat(20);
const tx = "0x" + "56".repeat(32);
const hash = "0x" + "78".repeat(32);
const target = { address, tx, height: 12, codeHash: "0x" + "98".repeat(32), chainId: SEPOLIA_ID };
const block = { hash, number: "0xc", transactions: [tx] };
const receipt = {
  status: "0x1",
  from,
  contractAddress: address,
  to: null,
  transactionHash: tx,
  transactionIndex: "0x0",
  blockHash: hash,
  blockNumber: "0xc",
};
const frame = {
  transactionHash: tx,
  transactionPosition: 0,
  blockHash: hash,
  blockNumber: 12,
  type: "create",
  action: { from },
  result: { address },
  traceAddress: [],
  subtraces: 0,
};
function fixture({
  missing = false,
  pruned = false,
  valid = true,
  incorrectNetwork = false,
  incorrectGenesis = false,
  otherBlock = false,
  otherTx = false,
  otherFrom = false,
} = {}) {
  return vi.fn(async (/** @type {string} */ method, /** @type {unknown[]} */ params) => {
    switch (method) {
      case "eth_chainId":
        return incorrectNetwork ? "0x1" : "0xaa36a7";
      case "eth_getTransactionReceipt":
        return missing
          ? null
          : { ...receipt, status: valid ? "0x1" : "0x0", from: otherFrom ? address : from };
      case "eth_getBlockByNumber":
        return params[0] === "0x0"
          ? { hash: incorrectGenesis ? hash : SEPOLIA_GENESIS, number: "0x0" }
          : { ...block, hash: otherBlock ? tx : hash, transactions: otherTx ? [hash] : [tx] };
      case "trace_transaction":
        if (pruned) throw new HistoryUnavailable("History unavailable");
        return [frame];
      default:
        throw Error("Unexpected RPC");
    }
  });
}

describe("Sepolia history routing", () => {
  it("uses only the primary when history is available", async () => {
    const secondary = fixture();
    const evidence = await inspectCreation(fixture(), target, [], secondary);
    expect(evidence.trace_provider).toBe("PublicNode");
    expect(secondary).not.toHaveBeenCalled();
  });
  it.each([{ missing: true }, { pruned: true }])(
    "checks the alternate trace against the primary block (%j)",
    async (flags) => {
      const primary = fixture(flags),
        alternate = fixture();
      const evidence = await inspectCreation(primary, target, [], alternate);
      expect(evidence).toMatchObject({ trace_provider: "dRPC", block_hash: hash, creator: from });
      expect(primary).toHaveBeenLastCalledWith("eth_getBlockByNumber", ["0xc", false]);
      expect(alternate).toHaveBeenCalledWith("eth_getTransactionReceipt", [tx]);
      expect(alternate).toHaveBeenCalledWith("trace_transaction", [tx]);
    },
  );
  it.each([{ valid: false }, { otherTx: true }, { otherBlock: true }])(
    "does not substitute inconsistent primary evidence (%j)",
    async (flags) => {
      const alternate = fixture();
      await expect(inspectCreation(fixture(flags), target, [], alternate)).rejects.toThrow(
        "Incomplete",
      );
      expect(alternate).not.toHaveBeenCalled();
    },
  );
  it.each([
    { incorrectNetwork: true },
    { incorrectGenesis: true },
    { otherTx: true },
    { otherBlock: true },
  ])("requires a matching secondary identity and block (%j)", async (flags) => {
    await expect(
      inspectCreation(fixture({ missing: true }), target, [], fixture(flags)),
    ).rejects.toThrow("Incomplete");
  });
  it("stops when receipts disagree", async () => {
    await expect(
      inspectCreation(fixture({ pruned: true, otherFrom: true }), target, [], fixture()),
    ).rejects.toThrow("Incomplete");
  });
  it("does not accept an alternate if the primary block is different", async () => {
    await expect(
      inspectCreation(fixture({ missing: true, otherBlock: true }), target, [], fixture()),
    ).rejects.toThrow("Incomplete");
  });
  it("signals missing history when both readers lack data", async () => {
    await expect(
      inspectCreation(fixture({ missing: true }), target, [], fixture({ pruned: true })),
    ).rejects.toBeInstanceOf(HistoryUnavailable);
  });
});

describe("Inspection admission and read capabilities", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("resolves only canonical contract addresses on the preview's loopback port", () => {
    const mixed = "0x" + "cD".repeat(20);
    expect(sourceUrl(5198, mixed).href).toBe(
      "http://127.0.0.1:5198/dcn/source/" + mixed.toLowerCase() + "?chain_id=11155111",
    );
    for (const invalid of [
      "",
      address.slice(1),
      address + "/",
      address + "?chain_id=1",
      address + "#extra",
    ])
      expect(() => sourceUrl(5198, invalid)).toThrow("Expected a contract address");
    for (const port of [0, 1023, 65536, 5198.5, NaN])
      expect(() => sourceUrl(port, address)).toThrow("Invalid preview port");
  });
  it("serves JSON without markup while preserving source text exactly", () => {
    const snapshot = { source: { files: [{ text: "// <example> & </example>\n" }] } };
    expect(inspectionHeaders["content-type"]).toBe("application/json; charset=utf-8");
    expect(inspectionHeaders["x-content-type-options"]).toBe("nosniff");
    const wire = inspectionJson(snapshot);
    expect(wire).not.toMatch(/[<>&]/);
    expect(JSON.parse(wire)).toEqual(snapshot);
  });
  it("checks the configured loopback origin for API reads", () => {
    const host = "127.0.0.1:5198";
    expect(
      localRequest({ host, origin: "http://" + host, "sec-fetch-site": "same-origin" }, host, true),
    ).toBe(true);
    expect(localRequest({ host, "sec-fetch-site": "same-site" }, host, true)).toBe(false);
    expect(localRequest({ host, origin: "http://127.0.0.1:5197" }, host, true)).toBe(false);
    expect(localRequest({ host: "localhost:5198" }, host, true)).toBe(false);
  });
  it("limits simultaneous inspections and refills a bounded burst", () => {
    let ms = 0;
    const budget = inspectionBudget(() => ms);
    expect([budget.acquire(), budget.acquire(), budget.acquire(), budget.acquire()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    for (let i = 0; i < 3; i++) {
      budget.release();
      expect(budget.acquire()).toBe(true);
    }
    budget.release();
    expect(budget.acquire()).toBe(false);
    ms = 2500;
    expect(budget.acquire()).toBe(true);
  });
  it("keeps historical reads separate from contract calls and does not send wallet operations", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const read = sepoliaRpc("PublicNode", vi.fn());
    const alternate = sepoliaRpc("dRPC", vi.fn());
    await expect(read("eth_sendTransaction")).rejects.toThrow("Unavailable");
    await expect(alternate("eth_call")).rejects.toThrow("Unavailable");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("uses the fixed history reader with omitted credentials, redirects disabled and a size limit", async () => {
    const fetcher = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetcher);
    const bounded = vi.fn(async () =>
      JSON.stringify({ id: 1, jsonrpc: "2.0", result: "0xaa36a7" }),
    );
    expect(await sepoliaRpc("dRPC", bounded)("eth_chainId")).toBe("0xaa36a7");
    expect(fetcher).toHaveBeenCalledWith(
      "https://sepolia.drpc.org",
      expect.objectContaining({ credentials: "omit", redirect: "manual" }),
    );
    expect(bounded).toHaveBeenCalledWith(expect.anything(), 8388608, 502, undefined);
  });
  it("treats a provider's pruned history as unavailable, not as malformed evidence", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}")),
    );
    const bounded = vi.fn(async () =>
      JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        error: { code: 4444, message: "pruned history unavailable" },
      }),
    );
    await expect(
      sepoliaRpc("PublicNode", bounded)("trace_transaction", [tx]),
    ).rejects.toBeInstanceOf(HistoryUnavailable);
  });
});
