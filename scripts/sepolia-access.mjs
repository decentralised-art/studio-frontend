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
