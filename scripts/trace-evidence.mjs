// One provider's creation trace, anchored to a receipt and canonical block.
// This is supplemental evidence. It does not certify index coverage or replay.
/** @param {unknown} ok */
function requireEvidence(ok) {
  if (!ok) throw Error("Incomplete or inconsistent creation trace");
}
/** @param {string} value @param {number} bytes */
function hex(value, bytes) {
  requireEvidence(
    typeof value === "string" && value.length === 2 + bytes * 2 && /^0x[0-9a-f]+$/i.test(value),
  );
  return value.toLowerCase();
}
/** @param {string} value */
function quantity(value) {
  requireEvidence(
    typeof value === "string" &&
      /^0x(0|[1-9a-f][0-9a-f]*)$/i.test(value) &&
      Number.isSafeInteger(Number(value)),
  );
  return Number(value);
}
const createOps = ["CREATE", "CREATE2"];
const callOps = ["CALL", "STATICCALL", "DELEGATECALL", "CALLCODE"];

/**
 * @param {(method: string, params: unknown[]) => Promise<any>} rpc JSON responses are validated below.
 * @param {string} address
 * @param {string} txHash
 */
export async function creationEvidence(rpc, address, txHash) {
  const target = hex(address, 20);
  const tx = hex(txHash, 32);
  const receipt = await rpc("eth_getTransactionReceipt", [tx]);
  if (receipt === null) throw new HistoryUnavailable("Receipt unavailable");
  requireEvidence(
    receipt?.status === "0x1" && receipt.to === null && hex(receipt.transactionHash, 32) === tx,
  );
  const hash = hex(receipt.blockHash, 32);
  const height = quantity(receipt.blockNumber);
  const index = quantity(receipt.transactionIndex);
  async function checkBlock() {
    const block = await rpc("eth_getBlockByNumber", [receipt.blockNumber, false]);
    requireEvidence(
      quantity(block?.number) === height &&
        hex(block.hash, 32) === hash &&
        Array.isArray(block.transactions) &&
        hex(block.transactions[index], 32) === tx,
    );
  }
  await checkBlock();
  const traces = await rpc("trace_transaction", [tx]).catch((error) => {
    if (error?.rpcCode === 4444 && /pruned history/i.test(error.message))
      throw new HistoryUnavailable("Trace unavailable");
    throw error;
  });
  requireEvidence(Array.isArray(traces) && traces.length && traces.length <= 4096);
  const tree = new Map();
  const frames = [];
  let creator;
  for (const t of traces) {
    requireEvidence(
      t?.error == null &&
        t?.result &&
        t.action &&
        hex(t.transactionHash, 32) === tx &&
        t.transactionPosition === index &&
        hex(t.blockHash, 32) === hash &&
        t.blockNumber === height,
    );
    const path = t.traceAddress;
    requireEvidence(
      Array.isArray(path) &&
        path.length <= 1024 &&
        path.every((i) => Number.isSafeInteger(i) && i >= 0) &&
        !tree.has(path.join(".")),
    );
    const from = hex(t.action.from, 20);
    const creates = t.type === "create";
    const op = creates
      ? (t.action.creationMethod ?? "create").toUpperCase()
      : t.action.callType?.toUpperCase();
    requireEvidence(creates ? createOps.includes(op) : t.type === "call" && callOps.includes(op));
    const to = hex(creates ? t.result.address : t.action.to, 20);
    if (!frames.length) {
      requireEvidence(
        !path.length &&
          op === "CREATE" &&
          to === hex(receipt.contractAddress, 20) &&
          from === hex(receipt.from, 20),
      );
    } else {
      const parent = tree.get(path.slice(0, -1).join("."));
      requireEvidence(path.length && parent?.context === from && parent.seen === path.at(-1));
      parent.seen++;
    }
    const context = op === "DELEGATECALL" || op === "CALLCODE" ? from : to;
    tree.set(path.join("."), { context, expected: t.subtraces, seen: 0 });
    let selector = null;
    if (creates && to === target) {
      requireEvidence(!creator);
      creator = from;
    }
    if (!creates) {
      const input = t.action.input;
      requireEvidence(typeof input === "string" && /^0x(?:[a-f0-9]{2})*$/i.test(input));
      if (input.length >= 10) selector = input.slice(0, 10).toLowerCase();
    }
    frames.push({ from, to, op, path, success: true, reverted: false, selector });
  }
  requireEvidence(creator);
  for (const branch of tree.values()) requireEvidence(branch.seen === branch.expected);
  await checkBlock();
  return {
    address: target,
    tx_hash: tx,
    block_hash: hash,
    block_number: height,
    tx_index: index,
    frames,
    creator,
  };
}

export class HistoryUnavailable extends Error {}

// Only use a trusted, bundled recording when the provider lacks history.
// A failed verification (including an inconsistent receipt) never falls back.
// Block membership can be checked again; individual calls remain archival.
/**
 * @param {(method:string,params:unknown[])=>Promise<any>} rpc
 * @param {{address:string,tx:string,height:number,codeHash:string,chainId:number}} target
 * @param {typeof import("./sepolia-archive.json")} archive
 */
export async function inspectCreation(rpc, target, archive) {
  const { address, tx, height, codeHash, chainId } = target;
  try {
    return await creationEvidence(rpc, address, tx);
  } catch (error) {
    if (!(error instanceof HistoryUnavailable)) throw error;
    const saved = archive.find(
      (row) =>
        row.chain_id === chainId &&
        row.tx_hash === tx &&
        row.block_number === height &&
        Object.entries(row.code_hashes).some(([a, h]) => a === address && h === codeHash),
    );
    if (!saved) throw error;
    const creation = saved.frames.find(
      (f) => createOps.includes(f.op) && f.to === address && f.success && !f.reverted,
    );
    requireEvidence(creation);
    const block = await rpc("eth_getBlockByNumber", ["0x" + height.toString(16), false]);
    requireEvidence(
      quantity(block?.number) === height &&
        hex(block.hash, 32) === saved.block_hash &&
        Array.isArray(block.transactions) &&
        hex(block.transactions[saved.tx_index], 32) === tx,
    );
    return {
      address,
      tx_hash: tx,
      block_number: height,
      block_hash: saved.block_hash,
      creator: creation?.from,
      tx_index: saved.tx_index,
      frames: structuredClone(saved.frames),
      archived_at_block: saved.observed_at,
    };
  }
}
