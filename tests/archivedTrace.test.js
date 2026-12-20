import { describe, expect, it, vi } from "vitest";
import archive from "../scripts/sepolia-archive.json";
import { HistoryUnavailable, inspectCreation } from "../scripts/trace-evidence.mjs";

const sample = archive[0];
const [address, codeHash] = Object.entries(sample.code_hashes)[0];
const target = {
  chainId: sample.chain_id,
  address,
  codeHash,
  height: sample.block_number,
  tx: sample.tx_hash,
};

function node({ wrongHash = false, wrongIndex = false, invalid = false } = {}) {
  return async (/** @type {string} */ method) => {
    if (method === "eth_getTransactionReceipt") return invalid ? { status: "0x0" } : null;
    if (method === "eth_getBlockByNumber")
      return {
        number: "0x" + target.height.toString(16),
        hash: wrongHash ? codeHash : sample.block_hash,
        transactions: wrongIndex ? [] : [...Array(sample.tx_index), target.tx],
      };
    throw Error("Unexpected RPC");
  };
}

describe("Local Sepolia archive", () => {
  it("uses a separate labelled copy of previously checked frames when the receipt is gone", async () => {
    const trace = await inspectCreation(node(), target, archive);
    expect(trace).toMatchObject({ archived_at_block: sample.observed_at, frames: sample.frames });
    expect(trace.frames).not.toBe(sample.frames);
  });
  it("keeps the normal reader live-only", async () => {
    await expect(inspectCreation(node(), target, [])).rejects.toBeInstanceOf(HistoryUnavailable);
  });
  it.each(["wrongHash", "wrongIndex", "invalid"])(
    "rejects a conflicting block, tx or receipt (%s)",
    async (flag) => {
      await expect(inspectCreation(node({ [flag]: true }), target, archive)).rejects.toThrow(
        "Incomplete",
      );
    },
  );
  it("rejects foreign chains before any reader or local archive is consulted", async () => {
    const primary = vi.fn(node()),
      secondary = vi.fn(node());
    await expect(
      inspectCreation(primary, { ...target, chainId: 1 }, archive, secondary),
    ).rejects.toThrow("Incomplete");
    expect(primary).not.toHaveBeenCalled();
    expect(secondary).not.toHaveBeenCalled();
  });
  it.each([
    { address: "0x" + "30".repeat(20) },
    { codeHash: sample.block_hash },
    { height: 1 },
    { tx: sample.block_hash },
  ])("rejects a different target (%j)", async (change) => {
    await expect(inspectCreation(node(), { ...target, ...change }, archive)).rejects.toBeInstanceOf(
      HistoryUnavailable,
    );
  });
});
