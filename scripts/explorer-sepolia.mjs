// Read-only Sepolia test. No key material or signed transactions are accepted.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const ui = fileURLToPath(new URL("../", import.meta.url));
const root = resolve(process.env.DCN_BACKEND_DIR || resolve(ui, "../chain-backend/contracts"));
const backend = (name) => import(pathToFileURL(resolve(root, "src/" + name + ".mjs")).href);
const { serverFor } = await backend("server");
const { boundedBody, pinned, header } = await backend("rpc");
const { discover } = await backend("discover");
const { keccak256, Interface } = createRequire(resolve(root, "package.json"))("ethers");
const chainId = 11155111,
  host = "127.0.0.1",
  port = Number(process.env.DCN_UI_PORT || 5198);
const { inspectCreation, HistoryUnavailable } = await import("./trace-evidence.mjs");
const archive = process.argv.includes("--archive")
  ? (await import("./sepolia-archive.json", { with: { type: "json" } })).default
  : [];
const baseline = process.argv.includes("--baseline");
const origin = "http://" + host + ":" + port;
const endpoint = "https://ethereum-sepolia-rpc.publicnode.com";
const genesis = "0x25a5cc106eea7138acab33231d7160d69cb777ee0c2c553fcddf5138993e6dd9";
const methods = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getCode",
  "eth_getStorageAt",
  "eth_call",
  "eth_getTransactionReceipt",
  "trace_transaction",
]);
let seq = 0;
async function rpc(method, params = [], onBytes) {
  if (!methods.has(method)) throw Error("Read-only RPC: unavailable method " + method);
  const id = ++seq;
  const r = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  if (!r.ok) {
    await r.body?.cancel();
    throw Error("Sepolia HTTP " + r.status);
  }
  const data = JSON.parse(await boundedBody(r.body, 8 * 1024 * 1024, 502, onBytes));
  if (data.id !== id || data.jsonrpc !== "2.0") throw Error("Invalid RPC reply");
  if (data.error)
    throw Object.assign(Error(String(data.error.message).slice(0, 200)), {
      rpcCode: data.error.code,
    });
  if (!Object.hasOwn(data, "result")) throw Error("Invalid RPC result");
  if (method === "eth_chainId") assert.equal(Number(data.result), chainId);
  return data.result;
}
await rpc("eth_chainId");
assert.equal((await header(rpc, 0)).hash, genesis);
const key = randomBytes(32).toString("hex");
const app = await serverFor({
  rpc,
  chainId,
  dbPath: ":memory:",
  interval: 0,
  credentials: [{ key, scopes: ["read"] }],
  allowedSenders: [],
  project: "sepolia",
  relay: false,
  compiler: "off",
  rpm: 600,
  units: 1000,
});
app.server.listen(0, host);
await once(app.server, "listening");
const gateway = "http://" + host + ":" + app.server.address().port + "/chain/contracts";
for (const name of Object.keys(process.env)) if (name.startsWith("DCN_")) delete process.env[name];
Object.assign(process.env, {
  HOST: host,
  PORT: String(port),
  ORIGIN: origin,
  BODY_SIZE_LIMIT: "2M",
  DCN_CONTRACTS_URL: gateway,
  DCN_CONTRACTS_API_KEY: key,
  DCN_EVM_CHAIN_ID: String(chainId),
  DCN_EVM_PROJECT: "sepolia",
  DCN_SOURCE_PUBLIC_CHAINS: String(chainId),
  DCN_SEPOLIA_READ: baseline ? "0" : "1",
});
const { handler } = await import("../build-sepolia/handler.js");
const web = createServer((req, res) => {
  if (
    req.headers.host !== host + ":" + port ||
    (req.headers.origin !== undefined && req.headers.origin !== origin) ||
    (req.headers["sec-fetch-site"] === "cross-site" && req.url.startsWith("/dcn/"))
  ) {
    res.writeHead(403);
    res.end();
    return;
  }
  if (!baseline && req.url.startsWith("/dcn/sepolia/")) {
    inspect(req, res).catch((e) => {
      console.warn("Sepolia read failed:", e.message?.slice(0, 170));
      json(res, 502, { message: "Could not inspect the contract on Sepolia. Refresh to retry." });
    });
    return;
  }
  handler(req, res);
});
web.listen(port, host);
await once(web, "listening");
console.log("Sepolia · read only · " + origin + "/explore");
async function close() {
  web.closeAllConnections();
  web.close();
  await app.close();
}
process.once("SIGINT", close);
process.once("SIGTERM", close);

// The standard profile still governs /discover, /simulate and the execution index.
// This separate inspection pairs the same DCN scanner with a provider's deployment
// trace. It never writes to the catalogue, index or graph.
function json(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "cross-origin-resource-policy": "same-origin",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(body));
}
async function sourceFor(address, code) {
  const r = await fetch(origin + "/dcn/source/" + address + "?chain_id=" + chainId, {
    redirect: "error",
    signal: AbortSignal.timeout(10500),
  });
  if (!r.ok) throw Error("Local source resolver failed");
  const { runtime, ...source } = await r.json();
  if (source.status !== "verified") return source;
  if (
    source.provider !== "Sourcify" ||
    source.match !== "exact_match" ||
    !runtime ||
    runtime.toLowerCase() !== code.toLowerCase()
  ) {
    return {
      status: "mismatch",
      provider: source.provider,
      match: "mismatch",
      message: "Runtime could not be matched to the finalized Sepolia block. ABI withheld.",
      abi: [],
      files: [],
    };
  }
  return {
    ...source,
    message: "Exact match on Sourcify. Runtime bytes also matched the finalized Sepolia snapshot.",
  };
}
async function loadSnapshot(address) {
  const block = await header(rpc, "finalized");
  const code = await pinned(rpc, "eth_getCode", [address], block);
  if (code === "0x")
    return { error: "No contract code at this address in the finalized Sepolia block." };
  const source = await sourceFor(address, code);
  const verified = source.status === "verified",
    issues = [];
  const scan = await discover(app.svc, {
    chain_id: chainId,
    address,
    block: block.number,
    ...(verified ? { abi: source.abi } : {}),
  });
  assert.equal(scan.block_hash, block.hash);
  assert.equal(scan.code_hash, keccak256(code));
  const entry = {
    address,
    code_hash: scan.code_hash,
    ...(verified ? { name: source.contractName } : {}),
  };
  let execution;
  if (verified && source.deploymentTx) {
    try {
      const evidence = await inspectCreation(
        rpc,
        {
          address,
          tx: source.deploymentTx,
          height: source.deploymentBlock,
          codeHash: scan.code_hash,
          chainId,
        },
        archive,
      );
      assert(evidence.block_number <= block.number);
      assert.equal(evidence.block_number, source.deploymentBlock);
      const { tx_hash, block_number, block_hash, creator } = evidence;
      Object.assign(entry, { tx_hash, block_number, block_hash, creator });
      execution = {
        ...evidence,
        success: true,
        evidence_source: evidence.archived_at_block
          ? "Archived PublicNode deployment trace from snapshot #" +
            evidence.archived_at_block +
            ". Block and transaction checked again, calls not replayed."
          : "PublicNode trace_transaction · creation transaction only",
      };
    } catch (e) {
      issues.push(
        e instanceof HistoryUnavailable
          ? "Deployment history unavailable from PublicNode. Current reads still work."
          : "Unable to verify the deployment trace against its receipt and canonical block.",
      );
    }
  }
  const targets = new Set(scan.findings.map((f) => f.address));
  for (const f of execution?.frames || []) {
    if (f.from === address) targets.add(f.to);
    if (f.to === address && f.path.length) targets.add(f.from);
  }
  targets.delete(address);
  const related = [];
  const bind = (a, abi) => {
    const iface = new Interface(abi);
    for (const frame of execution?.frames || []) {
      if (frame.to !== a || !frame.selector) continue;
      try {
        const method = iface.getFunction(frame.selector);
        if (method) frame.method = method.format("sighash");
      } catch {
        /* ambiguous selector */
      }
    }
  };
  if (verified) bind(address, source.abi);
  // Bound secondary reads. Never query a registry for a wallet returned by a getter.
  const checked = Array.from(targets).slice(0, 8);
  if (targets.size > checked.length)
    issues.push("Only the first eight related addresses were checked.");
  for (const a of checked) {
    try {
      const bytes = await pinned(rpc, "eth_getCode", [a], block);
      if (!/^0x(?:[a-f0-9]{2})*$/i.test(bytes)) throw Error("Invalid bytecode");
      for (const f of scan.findings) if (f.address === a) f.contract = bytes !== "0x";
      if (bytes === "0x") continue;
      const item = { address: a, code_hash: keccak256(bytes) };
      related.push(item);
      const target = await sourceFor(a, bytes);
      if (target.status === "verified") {
        item.name = target.contractName;
        bind(a, target.abi);
      }
    } catch {
      issues.push("Related code lookup incomplete for " + a);
    }
  }
  const calls = (execution?.frames || [])
    .filter((f) => !f.op.startsWith("CREATE"))
    .map((frame) => ({
      frame,
      tx_hash: execution.tx_hash,
      block_hash: execution.block_hash,
      block_number: execution.block_number,
      tx_index: execution.tx_index,
    }));
  assert.equal((await header(rpc, block.number)).hash, block.hash);
  return {
    chain_id: chainId,
    address,
    entry,
    source,
    related,
    discovery: scan,
    execution,
    issues,
    live: true,
    sent: { items: calls.filter((x) => x.frame.from === address), complete: false },
    received: { items: calls.filter((x) => x.frame.to === address), complete: false },
  };
}
let pending = 0;
async function inspect(req, res) {
  const match = /^\/dcn\/sepolia\/(0x[0-9a-f]{40})\?chain_id=11155111$/i.exec(req.url);
  if (req.method !== "GET" || !match)
    return json(res, 400, { message: "Expected a Sepolia contract address." });
  if (pending >= 3) return json(res, 429, { message: "Another read is running. Please retry." });
  pending++;
  try {
    const snapshot = await loadSnapshot(match[1].toLowerCase());
    if (snapshot.error) return json(res, 404, { message: snapshot.error });
    json(res, 200, snapshot);
  } finally {
    pending--;
  }
}
