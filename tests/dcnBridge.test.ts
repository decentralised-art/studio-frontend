// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serveExplorer } from "../src/lib/server/dcnBridge";

const home = "http://127.0.0.1:5173";
const base = "http://127.0.0.1:18787/chain/contracts";
const key = "temporary_local_studio_bridge_key";
const address = "0x" + "31".repeat(20);
const chain = 31337;
const network = { chain_id: chain };
const query = "?chain_id=31337";
const upstream = vi.fn<typeof fetch>();
const files = vi.fn(async (_id: number, _address: string) => ({ status: "missing", files: [] }));
const read = (path: string, search = query, init: RequestInit = {}, origin = home) =>
  serveExplorer(new Request(origin + "/dcn/" + path + search, init), path, files);
const preview = (path: string, data: unknown, search = "") =>
  read(path, search, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

describe("DCN explorer server boundary", () => {
  beforeEach(() => {
    vi.stubEnv("DCN_CONTRACTS_URL", base);
    vi.stubEnv("DCN_CONTRACTS_API_KEY", key);
    vi.stubEnv("DCN_EVM_CHAIN_ID", "31337");
    vi.stubEnv("DCN_EVM_PROJECT", "ensemble");
    vi.stubEnv("DCN_DEMO", "1");
    vi.stubGlobal("fetch", upstream);
    upstream.mockImplementation(async () => Response.json(network));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    upstream.mockReset();
    files.mockClear();
  });
  it("returns only public configuration without querying a node", async () => {
    const response = await read("config", "");
    expect(await response.json()).toEqual({ ...network, demo: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(upstream).not.toHaveBeenCalled();
  });
  it.each([
    "https://example.invalid/chain/contracts",
    "http://127.0.0.1:9000/chain",
    base + "/../send",
    base + "?query=value",
    "http://user@localhost:18787/contracts",
    "http://127.0.0.1:65536/contracts",
    "",
  ])("never connects to an invalid target %s", async (bad) => {
    vi.stubEnv("DCN_CONTRACTS_URL", bad);
    expect((await read("ready", "")).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("blocks requests from other sites and nonlocal frontends", async () => {
    expect(
      (await read("index", query, { headers: { origin: "http://localhost:9000" } })).status,
    ).toBe(403);
    expect(
      (await read("index", query, { headers: { "sec-fetch-site": "cross-site" } })).status,
    ).toBe(403);
    expect((await read("index", query, {}, "https://frontend.invalid")).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("rejects state-changing routes and malformed paths before sending any request", async () => {
    for (const path of [
      "prepare",
      "confirm",
      "send",
      "status",
      "index",
      "watch",
      "follow",
      "compile",
      "metrics",
    ]) {
      expect((await preview(path, network)).status).toBe(404);
    }
    for (const path of [
      "metrics",
      "source/0x1234",
      "dependencies/../deployments",
      "index/",
      "source/" + address + "/foo",
    ]) {
      expect((await read(path)).status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
    expect(files).not.toHaveBeenCalled();
  });
  it("rejects ambiguous network and body fields", async () => {
    for (const args of ["", "?chain_id=1", query + "&chain_id=1", query + "&q=x&q=y"]) {
      expect((await read("deployments", args)).status).toBe(400);
    }
    expect((await preview("simulate", { ...network, intent_id: "saved_proposal" })).status).toBe(
      400,
    );
    expect((await preview("simulate", { chain_id: 1 })).status).toBe(400);
    expect((await preview("call", network, query)).status).toBe(400);
    expect((await preview("call", ["malformed"])).status).toBe(400);
    expect((await preview("discover", { ...network, raw_tx: "0x" })).status).toBe(400);
    expect((await read("call", "", { method: "POST", body: "ignored" })).status).toBe(415);
    expect((await preview("call", { ...network, data: "0".repeat(2097152) })).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("forwards the query and only server credentials, without cookies or bearer tokens", async () => {
    const path = "observations/" + address;
    const args = query + "&direction=in&strict=true&from_block=0";
    const response = await read(path, args, {
      headers: {
        "X-DCN-Project": "not-this-project",
        "X-DCN-Contracts-Key": "ignored",
        authorization: "Bearer ignored",
        cookie: "x=y",
        origin: home,
      },
    });
    expect(await response.json()).toEqual(network);
    expect(upstream).toHaveBeenCalledWith(
      base + "/" + path + args,
      expect.objectContaining({
        method: "GET",
        redirect: "error",
        headers: {
          "X-DCN-Contracts-Key": key,
          "X-DCN-Project": "ensemble",
          "Content-Type": "application/json",
        },
      }),
    );
    expect(response.headers.has("x-dcn-contracts-key")).toBe(false);
  });
  it("returns complete call, simulation and discovery evidence", async () => {
    const full = {
      ...network,
      success: true,
      trace: [{ op: "STATICCALL" }],
      output: "0x" + "ab".repeat(30000),
    };
    upstream.mockImplementation(async () => Response.json(full));
    for (const path of ["discover", "simulate", "call"]) {
      const payload =
        path === "discover"
          ? { ...network, address }
          : { ...network, to: address, method: "f()", args: [] };
      const response = await preview(path, payload);
      expect(await response.json()).toEqual(full);
      expect(upstream).toHaveBeenLastCalledWith(
        base + "/" + path,
        expect.objectContaining({ method: "POST", body: JSON.stringify(payload) }),
      );
    }
  });
  it("keeps availability and completeness states visible to the client", async () => {
    const ready = { ...network, project: "ensemble", ready: false, alerts: ["history_incomplete"] };
    upstream.mockResolvedValueOnce(Response.json(ready));
    expect(await (await read("ready", "")).json()).toEqual(ready);
    const detail = { code: "incomplete_range", message: "Coverage incomplete" };
    upstream.mockResolvedValueOnce(Response.json(detail, { status: 409 }));
    const conflict = await read("dependencies/" + address, query + "&strict=true");
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual(detail);
  });
  it("checks the chain of every catalogue entry and rejects other projects", async () => {
    const catalogue = { items: [{ ...network, address }], total: 1 };
    upstream.mockResolvedValueOnce(Response.json(catalogue));
    expect(await (await read("deployments")).json()).toEqual(catalogue);
    upstream.mockResolvedValueOnce(Response.json({ items: [network, { chain_id: 42 }] }));
    expect((await read("deployments")).status).toBe(502);
    upstream.mockResolvedValueOnce(Response.json({ ...network, project: "another" }));
    expect((await read("ready", "")).status).toBe(502);
    upstream.mockResolvedValueOnce(Response.json({ chain_id: 1 }));
    expect((await preview("simulate", network)).status).toBe(502);
  });
  it("resolves sources only for the configured network with no user-selected upstream", async () => {
    const path = "source/" + address;
    expect((await read(path, query + "&url=http://localhost:9000")).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    upstream.mockResolvedValueOnce(Response.json({ chain_id: 1 }));
    expect((await read(path)).status).toBe(502);
    expect(files).not.toHaveBeenCalled();
    expect(await (await read(path)).json()).toEqual({ status: "missing", files: [] });
    expect(files).toHaveBeenCalledExactlyOnceWith(chain, address);
    expect(upstream).toHaveBeenLastCalledWith(
      base + "/health",
      expect.objectContaining({ method: "GET" }),
    );
  });
  it("does not relay redirects, HTML or secrets in diagnostics", async () => {
    upstream
      .mockResolvedValueOnce(Response.redirect(home + "/other"))
      .mockResolvedValueOnce(new Response("<html>" + key))
      .mockRejectedValueOnce(Error("offline " + key))
      .mockResolvedValueOnce(Response.json({ message: key }, { status: 403 }));
    for (let i = 0; i < 4; i++) {
      const response = await read("health", "");
      expect(response.status).toBe(502);
      expect(await response.text()).not.toContain(key);
    }
    expect(upstream).toHaveBeenCalledTimes(4);
  });
});
