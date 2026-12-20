import { HistoryUnavailable, SEPOLIA_GENESIS, SEPOLIA_ID } from "./sepolia-rpc.mjs";
export { HistoryUnavailable };

// A complete trace and receipt from a single provider, anchored to its block.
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
 * @param {(identity:string)=>void} [recordReceipt]
 */
export async function creationEvidence(rpc, address, txHash, recordReceipt) {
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
  recordReceipt?.(
    [height, hash, index, hex(receipt.from, 20), hex(receipt.contractAddress, 20)].join("/"),
  );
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
  const traces = await rpc("trace_transaction", [tx]);
  if (traces === null) throw new HistoryUnavailable("Trace unavailable");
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

/**
 * @typedef {(method:string,params:unknown[])=>Promise<any>} Reader
 * @typedef {{address:string,tx:string,height:number,codeHash:string,chainId:number}} Target
 */

/**
 * @param {Reader} primary
 * @param {number} height
 * @param {string} hash
 * @param {number} index
 * @param {string} tx
 */
async function anchor(primary, height, hash, index, tx) {
  const block = await primary("eth_getBlockByNumber", ["0x" + height.toString(16), false]);
  requireEvidence(
    quantity(block?.number) === height &&
      hex(block.hash, 32) === hash &&
      Array.isArray(block.transactions) &&
      hex(block.transactions[index], 32) === tx,
  );
}

// Only missing history or a transport outage may advance to the next source.
// Do not merge a receipt from one node with traces returned by another.
/**
 * @param {Reader} primary
 * @param {Target} target
 * @param {typeof import("./sepolia-archive.json")} archive
 * @param {Reader} [secondary]
 */
export async function inspectCreation(primary, target, archive, secondary) {
  const { address, height, codeHash, chainId } = target;
  const tx = hex(target.tx, 32);
  requireEvidence(Number.isSafeInteger(height) && height >= 0 && chainId === SEPOLIA_ID);
  /** @type {string|undefined} */
  let receipt;
  /** @param {string} identity */
  function agree(identity) {
    requireEvidence(
      identity.split("/")[0] === String(height) && (receipt === undefined || receipt === identity),
    );
    receipt = identity;
  }
  for (const provider of ["PublicNode", "dRPC"]) {
    const reader = provider === "PublicNode" ? primary : secondary;
    if (!reader) continue;
    try {
      if (provider === "dRPC") {
        requireEvidence(quantity(await reader("eth_chainId", [])) === chainId);
        const first = await reader("eth_getBlockByNumber", ["0x0", false]);
        requireEvidence(quantity(first?.number) === 0 && hex(first.hash, 32) === SEPOLIA_GENESIS);
      }
      const evidence = await creationEvidence(reader, address, tx, agree);
      if (provider === "dRPC")
        await anchor(primary, height, evidence.block_hash, evidence.tx_index, tx);
      return { ...evidence, trace_provider: provider };
    } catch (error) {
      if (!(error instanceof HistoryUnavailable)) throw error;
    }
  }
  // An optional *local* sample is last. Always re-check the block at the
  // primary. The archive is never counted as an independent RPC response.
  const saved = archive.find(
    (row) =>
      row.chain_id === chainId &&
      row.tx_hash === tx &&
      row.block_number === height &&
      Object.entries(row.code_hashes).some(([a, h]) => a === address && h === codeHash),
  );
  if (!saved) throw new HistoryUnavailable("Deployment history unavailable");
  const creation = saved.frames.find(
    (f) => createOps.includes(f.op) && f.to === address && f.success && !f.reverted,
  );
  requireEvidence(creation);
  const root = saved.frames[0];
  agree([height, saved.block_hash, saved.tx_index, root.from, root.to].join("/"));
  await anchor(primary, height, saved.block_hash, saved.tx_index, tx);
  return {
    address,
    tx_hash: tx,
    block_number: height,
    block_hash: saved.block_hash,
    creator: creation?.from,
    tx_index: saved.tx_index,
    frames: structuredClone(saved.frames),
    archived_at_block: saved.observed_at,
    trace_provider: "PublicNode",
  };
}
