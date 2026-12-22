import { describe, expect, it } from "vitest";
import { creationEvidence } from "../scripts/trace-evidence.mjs";
const address = "0x" + "10".repeat(20),
  owner = "0x" + "20".repeat(20),
  child = "0x" + "30".repeat(20);
const tx = "0x" + "ab".repeat(32),
  hash = "0x" + "cd".repeat(32);
function sample({ reorg = false, wrongIndex = false, failed = false, missing = false } = {}) {
  const row = {
    transactionHash: tx,
    blockHash: hash,
    blockNumber: 1,
    transactionPosition: 0,
    type: "create",
  };
  const parent = {
    ...row,
    traceAddress: [],
    action: { from: owner },
    result: { address },
    subtraces: 1,
  };
  const leaf = {
    ...row,
    traceAddress: [0],
    action: { from: address },
    result: { address: child },
    subtraces: 0,
  };
  let reads = 0;
  return async (/** @type {string} */ method) => {
    if (method === "eth_getTransactionReceipt")
      return {
        status: failed ? "0x0" : "0x1",
        from: owner,
        to: null,
        contractAddress: address,
        transactionHash: tx,
        blockHash: hash,
        blockNumber: "0x1",
        transactionIndex: "0x0",
      };
    if (method === "eth_getBlockByNumber")
      return {
        number: "0x1",
        hash: reorg && reads++ ? tx : hash,
        transactions: wrongIndex ? [] : [tx],
      };
    if (method === "trace_transaction") return missing ? [parent] : [parent, leaf];
    throw Error("Unexpected RPC");
  };
}
describe("provider creation trace", () => {
  it("ties a nested creation to the actual creator", async () => {
    expect(await creationEvidence(sample(), child, tx)).toMatchObject({
      address: child,
      creator: address,
      block_hash: hash,
      tx_index: 0,
    });
  });
  it.each(["failed", "missing", "wrongIndex", "reorg"])(
    "rejects incomplete or stale evidence (%s)",
    async (flag) => {
      await expect(creationEvidence(sample({ [flag]: true }), address, tx)).rejects.toThrow(
        "Incomplete",
      );
    },
  );
  it("does not attach another deployment", async () => {
    await expect(creationEvidence(sample(), owner, tx)).rejects.toThrow("Incomplete");
  });
});
