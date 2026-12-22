import { env } from "node:process";
import { demandPath, localClient, pending, validDemand } from "./demandBridge";

// This is the entire browser capability surface, even if the host configures
// the development key with all permissions. Only the server sees that key.
const directReads = new Set([
  "config",
  "health",
  "ready",
  "deployments",
  "creations",
  "watch",
  "index",
  "execution",
]);
const addressRead = /^(deployments|dependencies|observations|source)\/(0x[0-9a-fA-F]{40})$/;
const previews = new Set(["call", "discover", "simulate"]);
const inputs = new Set([
  "chain_id",
  "to",
  "from",
  "block",
  "abi",
  "method",
  "args",
  "data",
  "value",
]);
const discovery = new Set(["chain_id", "address", "block", "abi"]);
const requestLimit = 2 * 1024 * 1024;
const responseLimit = 32 * 1024 * 1024;
const loopback = new Set(["127.0.0.1", "[::1]", "localhost"]);

function configuration() {
  const url = env.DCN_CONTRACTS_URL ?? "";
  const key = env.DCN_CONTRACTS_API_KEY ?? "";
  const chain = env.DCN_EVM_CHAIN_ID ?? "";
  const project = env.DCN_EVM_PROJECT ?? "local";
  const endpoint =
    /^http:\/\/(127\.0\.0\.1|\[::1\]|localhost):([1-9][0-9]{0,4})\/(?:chain\/)?contracts\/?$/.exec(
      url,
    );
  if (
    !endpoint ||
    Number(endpoint[2]) > 65535 ||
    !/^[!-~]{24,256}$/.test(key) ||
    !/^[a-zA-Z0-9_-]{1,48}$/.test(project) ||
    !/^[1-9][0-9]*$/.test(chain) ||
    !Number.isSafeInteger(Number(chain))
  )
    return null;
  return {
    base: url.replace("localhost", "127.0.0.1").replace(/\/$/, ""),
    key,
    chainId: Number(chain),
    project,
  };
}

const headers = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
};

function problem(status: number, code: string, message: string) {
  return new Response(JSON.stringify({ code, message }), { status, headers });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function parse(message: Request | Response, limit: number): Promise<unknown> {
  const reader = message.body?.getReader();
  if (!reader) throw Error("Missing JSON");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      size += value.byteLength;
      if (size > limit) throw RangeError("Payload too large");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function sameMachine(request: Request, url: URL) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  return (
    loopback.has(url.hostname) &&
    (origin === null || origin === url.origin) &&
    (site === null || site === "same-origin" || site === "none")
  );
}

type ResolveSource = (chainId: number, address: string) => Promise<unknown>;

export async function serveExplorer(
  request: Request,
  path: string,
  resolveSource: ResolveSource,
): Promise<Response> {
  const url = new URL(request.url);
  if (!sameMachine(request, url))
    return problem(403, "origin_denied", "Use the local Studio origin.");
  const match = addressRead.exec(path);
  const post = request.method === "POST";
  const local = env.DCN_LOCAL_DEMAND_CLIENT;
  const allowed = local
    ? demandPath(path, request.method)
    : post
      ? previews.has(path)
      : request.method === "GET" && (directReads.has(path) || match);
  if (!allowed || !url.pathname.endsWith(`/dcn/${path}`)) {
    return problem(404, "unknown_route", "Operation unavailable in Explorer.");
  }
  const config = local ? await localClient(local) : configuration();
  if (!config)
    return problem(
      503,
      "unconfigured",
      local
        ? "The local DCN client is unavailable."
        : "Configure the local DCN URL, key, network and project.",
    );
  const { base, key, chainId, project } = config;
  const query = url.searchParams;
  const simple = path === "config" || path === "health" || path === "ready";
  const invalid = () =>
    problem(400, "invalid_request", "Check the request parameters and chain_id.");
  if ((post || simple) && url.search) return invalid();
  if (
    !post &&
    !simple &&
    (query.size !== new Set(query.keys()).size ||
      (local
        ? !validDemand(path, Object.fromEntries(query), false)
        : query.get("chain_id") !== String(chainId)))
  )
    return invalid();
  if (path === "config")
    return new Response(
      JSON.stringify(
        local
          ? { chain_id: 1, demo: false, demand: true }
          : {
              chain_id: chainId,
              demo: env.DCN_DEMO === "1",
              ...(chainId === 11155111 && env.DCN_SEPOLIA_READ === "1" ? { live: true } : {}),
            },
      ),
      {
        headers,
      },
    );

  let body: string | undefined;
  if (post) {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
      return problem(415, "bad_media_type", "Send a JSON body.");
    }
    const fields = path === "discover" ? discovery : inputs;
    try {
      const data = await parse(request, local ? 2048 : requestLimit);
      if (
        !isObject(data) ||
        data.chain_id !== chainId ||
        (local
          ? !validDemand(path, data, true)
          : Object.keys(data).some((name) => !fields.has(name)))
      )
        return invalid();
      // Normalize the parsed fields exactly once. Prepared intents, signatures
      // and service-specific credentials never belong in an explorer request.
      body = JSON.stringify(data);
    } catch (e) {
      return e instanceof RangeError
        ? problem(413, "too_large", "Request exceeds the API limit.")
        : invalid();
    }
  }

  const source = match?.[1] === "source";
  if (source && query.size !== 1) return invalid();
  const upstream = source ? "health" : path + url.search;
  const failure = () =>
    problem(502, "dcn_unavailable", "Could not read the local DCN Contracts API.");
  const signal = AbortSignal.timeout(30000);
  try {
    // Use Node's fetch, not event.fetch, so SvelteKit cannot forward session
    // credentials to the DCN process. Source resolution uses separate headers.
    const response = await fetch(`${base}/${upstream}`, {
      method: request.method,
      body,
      redirect: "error",
      signal: AbortSignal.any([signal, request.signal]),
      headers: {
        "X-DCN-Contracts-Key": key,
        "X-DCN-Project": project,
        "Content-Type": "application/json",
      },
    });
    if (
      response.status < 200 ||
      (response.status >= 300 && response.status < 400) ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")
    ) {
      await response.body?.cancel();
      return failure();
    }
    const data = await parse(response, responseLimit);
    if (!isObject(data)) return failure();
    if (response.ok) {
      // GET /deployments wraps chain-stamped rows in an unscoped page.
      // All other reads include the network in the envelope.
      const pinned =
        local && response.status === 202
          ? path === "demand" && pending(data)
          : path === "deployments"
            ? Array.isArray(data.items) &&
              data.items.every((item) => isObject(item) && item.chain_id === chainId)
            : data.chain_id === chainId;
      if (
        !pinned ||
        (data.chain_id !== undefined && data.chain_id !== chainId) ||
        (path === "ready" && data.project !== project)
      ) {
        return problem(502, "identity_mismatch", "DCN responded for another chain or project.");
      }
    }
    const result = source && response.ok ? await resolveSource(chainId, match[2]) : data;
    const json = JSON.stringify(result);
    if (!json || json.includes(JSON.stringify(key).slice(1, -1))) return failure();
    const responseHeaders = new Headers(headers);
    const retry = response.headers.get("retry-after");
    if (local && retry && /^\d{1,8}$/.test(retry)) responseHeaders.set("Retry-After", retry);
    return new Response(json, { headers: responseHeaders, status: response.status });
  } catch {
    return signal.aborted ? problem(504, "dcn_timeout", "The local request timed out.") : failure();
  }
}
