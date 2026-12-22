import { env } from "node:process";

type Service = "chain" | "services";

const services = {
  chain: {
    variable: "DCN_LOCAL_PT_URL",
    roots: new Set([
      "version",
      "nonce",
      "auth",
      "accounts",
      "account",
      "connector",
      "transformation",
      "condition",
      "formats",
      "format",
      "feed",
      "publish",
      "execute",
      "simulate",
    ]),
    methods: new Set(["GET", "HEAD", "POST"]),
  },
  services: {
    variable: "DCN_LOCAL_SERVICES_URL",
    roots: new Set([
      "health",
      "auth",
      "users",
      "social",
      "developer",
      "worlds",
      "world-assets",
      "js",
      "solidity",
    ]),
    methods: new Set(["GET", "HEAD", "POST", "PATCH", "DELETE"]),
  },
};

const common = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
};
const error = (status: number, code: string, message: string) =>
  Response.json({ code, message }, { status, headers: common });

function upstream(service: Service, origin: URL) {
  const match =
    /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):([1-9][0-9]{0,4})\/(chain|services)\/?$/.exec(
      env[services[service].variable] ?? "",
    );
  if (
    !match ||
    match[3] !== service ||
    Number(match[2]) > 65535 ||
    Number(match[2]) === Number(origin.port || 80)
  )
    return;
  return `http://${match[1] === "localhost" ? "127.0.0.1" : match[1]}:${match[2]}/${service}`;
}

// Studio uses separate wallet login tokens for PT and Services. Forward a
// browser's bearer token only on routes which actually require its session.
function requiresSession(service: Service, method: string, path: string) {
  if (service === "chain")
    return method === "POST" && /^(?:connector$|transformation$|condition$|publish\/)/.test(path);
  return (
    /^(?:auth\/(?:me|logout)$|social\/|developer\/)/.test(path) ||
    (method === "POST" && path === "worlds/upload") ||
    (["PATCH", "DELETE"].includes(method) && /^(?:users|worlds)\//.test(path))
  );
}

export async function forwardLocal(
  service: Service,
  request: Request,
  path: string,
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    (origin !== null && origin !== url.origin) ||
    (site !== null && site !== "same-origin" && site !== "none")
  ) {
    return error(403, "origin_denied", "Use the local Studio origin.");
  }
  if (
    service === "services" &&
    path === "auth/demo-login" &&
    (env.DCN_DEMO !== "1" ||
      env.DCN_DEMO_SERVICES !== "1" ||
      request.method !== "POST" ||
      origin !== url.origin ||
      site !== "same-origin" ||
      request.headers.get("x-dcn-demo") !== "reader" ||
      url.search)
  ) {
    return error(403, "demo_disabled", "The local reader is unavailable.");
  }
  const route = services[service];
  const parts = path.split("/");
  if (
    !route.methods.has(request.method) ||
    !route.roots.has(parts[0]) ||
    parts.some((p) => !p || p === "." || p === ".." || /[\\%?#]/.test(p)) ||
    !url.pathname.endsWith(`/${service}/${parts.map(encodeURIComponent).join("/")}`)
  ) {
    return error(404, "unknown_route", "Unsupported local Studio route.");
  }
  const base = upstream(service, url);
  if (!base)
    return error(
      503,
      "local_service_unconfigured",
      `Set ${route.variable} to a separate local HTTP endpoint ending in /${service}.`,
    );

  const feed = service === "chain" && path === "feed/stream" && request.method === "GET";
  const headers = new Headers({ Origin: url.origin, Accept: feed ? "text/event-stream" : "*/*" });
  const bearer = request.headers.get("authorization");
  if (
    bearer &&
    /^Bearer [A-Za-z0-9._~+/-]+=*$/i.test(bearer) &&
    requiresSession(service, request.method, path)
  ) {
    headers.set("Authorization", bearer);
  }
  const type = request.headers.get("content-type");
  if (type) headers.set("Content-Type", type);
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 30000);
  try {
    // Buffer request bytes for PT's Content-Length transport. The SvelteKit
    // adapter enforces its own body limit. Never buffer the SSE response.
    const body = request.body ? await request.arrayBuffer() : undefined;
    const response = await fetch(
      `${base}/${parts.map(encodeURIComponent).join("/")}${url.search}`,
      {
        method: request.method,
        headers,
        body,
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([request.signal, timeout.signal]),
      },
    );
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      return error(502, "redirect_denied", "Local upstream redirects are disabled.");
    }
    const incoming = response.headers.get("content-type") ?? "application/octet-stream";
    return new Response(response.body, {
      status: response.status,
      headers: {
        ...common,
        "content-type": incoming,
        ...(feed ? { "x-accel-buffering": "no" } : {}),
        ...(/^(?:text\/html|image\/svg\+xml)/i.test(incoming)
          ? { "content-security-policy": "sandbox allow-scripts" }
          : {}),
      },
    });
  } catch {
    return timeout.signal.aborted
      ? error(504, "upstream_timeout", "The local Studio service did not respond in time.")
      : error(502, "upstream_unavailable", "The local Studio service is unavailable.");
  } finally {
    clearTimeout(timer);
  }
}
