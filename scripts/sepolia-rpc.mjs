export class HistoryUnavailable extends Error {}

export const SEPOLIA_ID = 11155111;
export const SEPOLIA_GENESIS = "0x25a5cc106eea7138acab33231d7160d69cb777ee0c2c553fcddf5138993e6dd9";

// Endpoints and capabilities are fixed here. No URL, RPC method, headers or
// credentials are selected by a browser, a registry response or a contract.
const providers = {
  PublicNode: "https://ethereum-sepolia-rpc.publicnode.com",
  dRPC: "https://sepolia.drpc.org",
};
const history = new Set([
  "eth_chainId",
  "eth_getBlockByNumber",
  "eth_getTransactionReceipt",
  "trace_transaction",
]);
const reads = new Set([
  ...history,
  "eth_blockNumber",
  "eth_getCode",
  "eth_getStorageAt",
  "eth_call",
]);

/**
 * @param {"PublicNode"|"dRPC"} provider
 * @param {(body:any, max:number, status:number, meter?: (bytes:number)=>void)=>Promise<string>} boundedBody
 */
export function sepoliaRpc(provider, boundedBody) {
  if (!Object.hasOwn(providers, provider)) throw Error("Unknown Sepolia provider");
  const methods = provider === "dRPC" ? history : reads;
  let seq = 0;
  /**
   * @param {string} method
   * @param {unknown[]} [params]
   * @param {(bytes:number)=>void} [onBytes]
   */
  return async function rpc(method, params = [], onBytes) {
    if (!methods.has(method)) throw Error("Unavailable RPC operation");
    const id = ++seq;
    const signal = AbortSignal.timeout(provider === "dRPC" ? 6000 : 12000);
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    let r;
    try {
      r = await fetch(providers[provider], {
        method: "POST",
        headers: { "content-type": "application/json" },
        redirect: "manual",
        credentials: "omit",
        signal,
        body: payload,
      });
    } catch {
      throw new HistoryUnavailable("RPC transport unavailable");
    }
    if (!r.ok) {
      await r.body?.cancel();
      if ([408, 429, 502, 503, 504].includes(r.status))
        throw new HistoryUnavailable("RPC temporarily unavailable");
      throw Error("Sepolia HTTP " + r.status);
    }
    let raw;
    try {
      raw = await boundedBody(r.body, 8 * 1024 * 1024, 502, onBytes);
    } catch (error) {
      if (signal.aborted) throw new HistoryUnavailable("RPC body timed out");
      throw error;
    }
    const data = JSON.parse(raw);
    if (
      !data ||
      data.id !== id ||
      data.jsonrpc !== "2.0" ||
      Object.hasOwn(data, "error") === Object.hasOwn(data, "result")
    )
      throw Error("Invalid RPC reply");
    if (data.error) {
      const code = data.error.code,
        message = String(data.error.message).slice(0, 200);
      if (
        (code === 4444 && /pruned history/i.test(message)) ||
        (method === "trace_transaction" && code === -32601)
      )
        throw new HistoryUnavailable("RPC history unavailable");
      // The local scanner uses the RPC code when negotiating pinned reads.
      throw Object.assign(Error(message), { rpcCode: code });
    }
    if (!Object.hasOwn(data, "result")) throw Error("Invalid RPC error");
    if (method === "eth_chainId" && data.result !== "0xaa36a7") throw Error("Wrong RPC chain");
    return data.result;
  };
}
