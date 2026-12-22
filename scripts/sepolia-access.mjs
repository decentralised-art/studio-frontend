import { SEPOLIA_ID } from "./sepolia-rpc.mjs";

// The inspection route is served directly by Node, outside SvelteKit.
export const inspectionHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "cross-origin-resource-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=()",
};

// Source data can include literal HTML in Solidity comments. JSON escapes
// preserve the exact text for consumers without emitting markup on the wire.
/** @param {unknown} body */
export function inspectionJson(body) {
  return JSON.stringify(body)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

/**
 * Only the local preview's listening port selects the resolver. Validate
 * both the requested address and secondary addresses from chain evidence.
 * @param {number} port
 * @param {string} address
 */
export function sourceUrl(port, address) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid preview port");
  if (typeof address !== "string" || !/^0x[0-9a-f]{40}$/i.test(address))
    throw Error("Expected a contract address");
  const url = new URL("http://127.0.0.1/");
  url.port = String(port);
  url.pathname = "/dcn/source/" + encodeURIComponent(address.toLowerCase());
  url.searchParams.set("chain_id", String(SEPOLIA_ID));
  return url;
}

/**
 * @param {import("node:http").IncomingHttpHeaders} headers
 * @param {string} host
 * @param {boolean} api
 */
export function localRequest(headers, host, api) {
  const origin = headers.origin,
    site = headers["sec-fetch-site"];
  return (
    headers.host === host &&
    (origin === undefined || origin === "http://" + host) &&
    (!api || site === undefined || site === "same-origin" || site === "none")
  );
}

// Bound both concurrent work and the rate at which a sequence of inspections
// can fan out to external reads. No per-address state or caller IP retained.
export function inspectionBudget(now = () => performance.now()) {
  let tokens = 6,
    active = 0,
    updated = now();
  return {
    acquire() {
      const time = now();
      tokens = Math.min(6, tokens + Math.max(0, time - updated) / 2500);
      updated = time;
      if (active >= 3 || tokens < 1) return false;
      active++;
      tokens--;
      return true;
    },
    release() {
      active = Math.max(0, active - 1);
    },
  };
}
