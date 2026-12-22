// @vitest-environment node
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { search } from "../src/lib/explorer/demandScope";
import { serveExplorer } from "../src/lib/server/dcnBridge";
import { validDemand } from "../src/lib/server/demandBridge";

const address = "0x" + "7".repeat(40);
const query = {
  chain_id: 1,
  from_block: 10,
  to_block: 73,
  address,
  direction: "out",
  limit: 50,
  method: "trace_filter",
  async: true,
};
const id = "j".repeat(24);
const token = "t".repeat(43);
const project = "local-test";
const upstream = vi.fn<typeof fetch>();
const read = (path: string, data?: unknown, origin = "http://127.0.0.1:5198") =>
  serveExplorer(
    new Request("http://127.0.0.1:5198/dcn/" + path, {
      headers: { origin, "Content-Type": "application/json" },
      ...(data ? { method: "POST", body: JSON.stringify(data) } : {}),
    }),
    path.split("?")[0],
    async () => {
      throw Error("No registry calls in local demand mode");
    },
  );

describe("Local Studio trace boundary", () => {
  let root: string, file: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "studio-demo-"));
    file = join(root, "client.json");
    await writeFile(file, JSON.stringify({ port: 18745, token, project }), { mode: 0o600 });
    vi.stubEnv("DCN_LOCAL_DEMAND_CLIENT", file);
    vi.stubGlobal("fetch", upstream);
    upstream.mockImplementation(async () => Response.json({ chain_id: 1 }));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    upstream.mockReset();
    await rm(root, { force: true, recursive: true });
  });
  it("keeps the launcher credential on the server and fails closed on rotation", async () => {
    expect(await (await read("config")).json()).toEqual({ chain_id: 1, demo: false, demand: true });
    expect(upstream).not.toHaveBeenCalled();
    await chmod(file, 0o644);
    expect((await read("config")).status).toBe(503);
    await rm(file);
    expect((await read("config")).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("permits only bounded explicit trace fetches from its own origin", async () => {
    expect((await read("demand", query, "http://localhost:9000")).status).toBe(403);
    for (const override of [
      { chain_id: 2 },
      { to_block: 74 },
      { to_block: 9 },
      { async: false },
      { method: "trace_block" },
      { refresh: true },
      { proxy_address: "0x" + "3".repeat(40) },
      { proxy_address: null },
      { verify_traces: "true" },
      { quality: true },
      { limit: 51 },
      { direction: "both" },
      { address: "bad" },
      { height: 1 },
    ])
      expect((await read("demand", { ...query, ...override })).status).toBe(400);
    for (const path of ["ready", "source/" + address, "deployments", "metrics", "watch-refresh"])
      expect((await read(path)).status).toBe(404);
    expect((await read("discover", { chain_id: 1, address })).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
    expect((await read("demand", query)).status).toBe(200);
    expect(upstream).toHaveBeenCalledWith(
      "http://127.0.0.1:18745/chain/contracts/demand",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        headers: expect.objectContaining({
          "X-DCN-Contracts-Key": token,
          "X-DCN-Project": project,
        }),
      }),
    );
  });
  it("accepts chain-scoped evidence, disallows arbitrary reads and duplicate fields", async () => {
    const args = "?chain_id=1&direction=out&from_block=10&to_block=73&scope=demand";
    const path = "dependencies/" + address + args;
    for (const suffix of [
      "",
      "&depth=2",
      "&depth=1&direction=in",
      "&depth=1&history=true",
      "&depth=1&quality=1",
      "&depth=1&quality=true&quality=true",
      "&depth=1&cursor=1%3Fx",
    ])
      expect((await read(path + suffix)).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    expect((await read(path + "&depth=1&cursor=opaque_c")).status).toBe(200);
    expect((await read("observations/" + address + args)).status).toBe(200);
    upstream.mockImplementationOnce(async () => Response.json({ chain_id: 2 }));
    expect((await read(path + "&depth=1")).status).toBe(502);
    upstream.mockImplementationOnce(async () => Response.json({ chain_id: 1, message: token }));
    const leaked = await read(path + "&depth=1");
    expect(leaked.status).toBe(502);
    expect(await leaked.text()).not.toContain(token);
  });
  it("limits proxy samples to the queried address and preserves verification errors", async () => {
    const body = { ...query, proxy_address: address, verify_traces: true };
    upstream.mockImplementationOnce(async () =>
      Response.json(
        { code: "trace_reference_unavailable", retry_after_seconds: 7 },
        { status: 503, headers: { "retry-after": "7" } },
      ),
    );
    const rejected = await read("demand", body);
    expect(rejected.status).toBe(503);
    expect(await rejected.json()).toMatchObject({
      code: "trace_reference_unavailable",
      retry_after_seconds: 7,
    });
    expect(rejected.headers.get("retry-after")).toBe("7");
    expect(JSON.parse(String(upstream.mock.calls[0][1]?.body))).toEqual(body);
    const args = "?chain_id=1&direction=out&from_block=10&to_block=73&scope=demand&quality=true";
    expect((await read("dependencies/" + address + args + "&depth=1")).status).toBe(200);
    expect((await read("observations/" + address + args)).status).toBe(400);
    expect(
      (
        await read(
          "demand?chain_id=1&address=" + address + "&height=10&direction=out&verify_traces=true",
        )
      ).status,
    ).toBe(400);
    expect(upstream).toHaveBeenCalledTimes(2);
  });
  it("relays an unscoped job handle only on the demand route", async () => {
    const job = { job_id: id, state: "queued", retry_after_seconds: 3 };
    upstream.mockImplementation(async () =>
      Response.json(job, { status: 202, headers: { "retry-after": "3" } }),
    );
    const accepted = await read("demand", query);
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toEqual(job);
    expect(accepted.headers.get("retry-after")).toBe("3");
    expect((await read("demand?job_id=" + id)).status).toBe(202);
    expect((await read("demand?job_id=" + id + "&chain_id=1")).status).toBe(400);
    expect((await read("demand?job_id=short")).status).toBe(400);
    expect(
      validDemand("demand", { chain_id: "1", address, height: "10", direction: "in" }, false),
    ).toBe(true);
    expect(search({ address, direction: "out", height: "0" })).toEqual({
      address,
      direction: "out",
      from_block: 0,
      to_block: 0,
    });
  });
});
