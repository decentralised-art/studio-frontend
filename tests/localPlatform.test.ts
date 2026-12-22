// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forwardLocal } from "../src/lib/server/localPlatform";

const home = "http://127.0.0.1:5173";
const pt = "http://127.0.0.1:18787/chain";
const services = "http://127.0.0.1:4400/services";
const api = vi.fn<typeof fetch>();
const request = (
  service: "chain" | "services",
  path: string,
  init: RequestInit = {},
  search = "",
  origin = home,
) => forwardLocal(service, new Request(`${origin}/${service}/${path}${search}`, init), path);
const bearer = "Bearer local.session.only";

describe("PT Studio local endpoints", () => {
  beforeEach(() => {
    vi.stubEnv("DCN_LOCAL_PT_URL", pt);
    vi.stubEnv("DCN_LOCAL_SERVICES_URL", services);
    vi.stubGlobal("fetch", api);
    api.mockImplementation(async () => Response.json({ ok: true }));
  });
  afterEach(() => {
    api.mockReset();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it("only lets the same-origin local demo sign in the reader, without forwarding a token", async () => {
    const headers = {
      origin: home,
      "sec-fetch-site": "same-origin",
      "x-dcn-demo": "reader",
      authorization: bearer,
    };
    const post = { method: "POST", headers };
    const path = "auth/demo-login";
    vi.stubEnv("DCN_DEMO", "1");
    vi.stubEnv("DCN_DEMO_SERVICES", "0");
    expect((await request("services", path, post)).status).toBe(403);
    vi.stubEnv("DCN_DEMO_SERVICES", "1");
    for (const bad of [
      { headers },
      { method: "POST" },
      { ...post, headers: { ...headers, origin: "https://other.invalid" } },
      { ...post, headers: { ...headers, "sec-fetch-site": "none" } },
      { ...post, headers: { ...headers, "x-dcn-demo": "other" } },
    ]) {
      expect((await request("services", path, bad)).status).toBe(403);
    }
    expect((await request("services", path, post, "?viewer=other")).status).toBe(403);
    expect(api).not.toHaveBeenCalled();
    expect((await request("services", path, post)).status).toBe(200);
    expect(new Headers(api.mock.calls[0][1]?.headers).has("authorization")).toBe(false);
    expect((await request("services", "social/follow", post)).status).toBe(200);
    expect(new Headers(api.mock.calls[1][1]?.headers).get("authorization")).toBe(bearer);
  });
  it("sends a session, never a contract key or cookie, to the developer API", async () => {
    const headers = {
      authorization: bearer,
      "x-dcn-contracts-key": "hidden",
      cookie: "private=hidden",
    };
    const path = "developer/projects/1234/usage.csv";
    const response = await request("services", path, { headers }, "?month=2026-01");
    const [target, init] = api.mock.calls[0];
    expect(target).toBe(services + "/" + path + "?month=2026-01");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      accept: "*/*",
      origin: home,
      authorization: bearer,
    });
    expect((await request("chain", path, { headers })).status).toBe(404);
    expect(
      (await request("services", path, { headers: { ...headers, "sec-fetch-site": "cross-site" } }))
        .status,
    ).toBe(403);
    expect(api).toHaveBeenCalledTimes(1);
  });
  it("explains how to opt in when the backend isn't configured", async () => {
    vi.stubEnv("DCN_LOCAL_PT_URL", undefined);
    vi.stubEnv("DCN_LOCAL_SERVICES_URL", undefined);
    for (const [namespace, path, variable] of [
      ["chain", "version", "DCN_LOCAL_PT_URL"],
      ["services", "auth/me", "DCN_LOCAL_SERVICES_URL"],
    ] as const) {
      const response = await request(namespace, path);
      expect(response.status).toEqual(503);
      expect((await response.json()).message).toContain(variable);
    }
    expect(api).not.toHaveBeenCalled();
  });
  it.each([
    "https://example.invalid/chain",
    services,
    pt + "/contracts",
    pt + "?target=foo",
    home + "/chain",
    "http://localhost:90000/chain",
  ])("ignores invalid configuration %s", async (bad) => {
    vi.stubEnv("DCN_LOCAL_PT_URL", bad);
    expect((await request("chain", "feed")).status).toBe(503);
    expect(api).not.toHaveBeenCalled();
  });
  it("only accepts local clients, matching origins, and named PT/Services routes", async () => {
    for (const path of [
      "contracts",
      "contracts/send",
      "dcn/ready",
      "/contracts",
      "feed/../contracts",
      "feed/%2e%2e/contracts",
      "feed//source",
    ]) {
      expect((await request("chain", path)).status).toBe(404);
      expect((await request("services", path)).status).toBe(404);
    }
    expect(
      (await request("chain", "auth", { headers: { origin: "http://localhost:8111" } })).status,
    ).toBe(403);
    expect(
      (await request("services", "users", { headers: { "sec-fetch-site": "cross-site" } })).status,
    ).toBe(403);
    expect((await request("services", "users", {}, "", "http://remote.invalid")).status).toBe(403);
    expect(api).not.toHaveBeenCalled();
  });
  it("forwards the browser's PT bearer and exact JSON bytes only to PT publication", async () => {
    const body = JSON.stringify({ name: "local_line", label: "Zażółć" });
    const headers = {
      authorization: bearer,
      "content-type": "application/json",
      cookie: "private=hidden",
      "x-private": "hidden",
      "x-dcn-contracts-key": "hidden",
      "x-dcn-project": "hidden",
    };
    api.mockResolvedValueOnce(
      Response.json(
        { pending: true },
        { status: 202, headers: { "Set-Cookie": "no", "X-Private": "hidden" } },
      ),
    );
    const response = await request("chain", "publish/connector", { method: "POST", headers, body });
    expect(response.status).toBe(202);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.headers.has("X-Private")).toBe(false);
    const [target, init] = api.mock.calls[0];
    expect(target).toEqual(pt + "/publish/connector");
    expect(init).toMatchObject({ redirect: "error", credentials: "omit", method: "POST" });
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe(body);
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      accept: "*/*",
      origin: home,
      authorization: bearer,
      "content-type": "application/json",
    });
    await request("chain", "connector/pitch", { method: "HEAD", headers });
    expect(new Headers(api.mock.calls[1][1]?.headers).has("authorization")).toBe(false);
  });
  it("supports Services sessions and world bundles with separate paths and query strings", async () => {
    await request("services", "auth/me", { headers: { authorization: bearer } });
    expect(api.mock.calls[0][0]).toBe(services + "/auth/me");
    expect(new Headers(api.mock.calls[0][1]?.headers).get("authorization")).toBe(bearer);
    await request(
      "services",
      "worlds",
      { headers: { authorization: bearer } },
      "?q=local%20demo&page=1",
    );
    expect(api.mock.calls[1][0]).toBe(services + "/worlds?q=local%20demo&page=1");
    expect(new Headers(api.mock.calls[1][1]?.headers).has("authorization")).toBe(false);
    const type = "multipart/form-data; boundary=example";
    const payload = new Uint8Array([0x50, 0x4b, 255, 1, 0]);
    await request("services", "worlds/abc", {
      method: "PATCH",
      body: payload,
      headers: { authorization: bearer, "content-type": type },
    });
    const [target, init] = api.mock.calls[2];
    expect(target).toBe(services + "/worlds/abc");
    expect(new Headers(init?.headers).get("content-type")).toBe(type);
    expect(new Uint8Array(init?.body as ArrayBuffer)).toEqual(payload);
  });
  it("streams PT updates before the feed closes and propagates cancellation", async () => {
    const cancel = vi.fn();
    const text = new TextEncoder().encode("event: stream_meta\ndata: {}\n\n");
    const feed = new ReadableStream({
      start(controller) {
        controller.enqueue(text);
      },
      cancel,
    });
    api.mockResolvedValueOnce(
      new Response(feed, { headers: { "content-type": "text/event-stream" } }),
    );
    const response = await request("chain", "feed/stream", {}, "?since_seq=1");
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const reader = response.body!.getReader();
    expect((await reader.read()).value).toEqual(text);
    expect(api.mock.calls[0][0]).toBe(pt + "/feed/stream?since_seq=1");
    await reader.cancel();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("fails locally on redirects and upstream errors", async () => {
    api
      .mockResolvedValueOnce(Response.redirect(home + "/other"))
      .mockRejectedValueOnce(Error("private diagnostics"));
    for (let i = 0; i < 2; i++) {
      const result = await request("services", "health");
      expect(result.status).toBe(502);
      expect(result.headers.has("location")).toBe(false);
      expect(await result.text()).not.toContain("private");
    }
  });
});
