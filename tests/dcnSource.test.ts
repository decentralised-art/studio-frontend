// @vitest-environment node
import { resolveSource } from "$lib/server/dcnSource";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const address = "0x" + "ab".repeat(20);
const mirror = "http://127.0.0.1:17171";
const fallback = "http://127.0.0.1:17172/v2/api";
const fetchStub = vi.fn<typeof fetch>();
const key = "test-registry-only-12345";
const abi = [
  {
    type: "function",
    name: "texture",
    inputs: [],
    outputs: [{ type: "string" }],
    stateMutability: "view",
  },
];
const content =
  'contract Score { function texture() public pure returns (string memory) {return "pizzicato";} }';
const sources = { "Score.sol": { content }, "lib/A.sol": { content: "// stub" } };
const record = {
  chainId: "31337",
  address,
  runtimeMatch: "exact_match",
  creationMatch: "exact_match",
  match: "exact_match",
  compilation: { compiler: "solc", compilerVersion: "0.8.29", name: "Score" },
  abi,
  sources,
};
const scan = {
  ContractName: "Score",
  CompilerVersion: "v0.8.29",
  SourceCode: content,
  ABI: JSON.stringify(abi),
};

function respond(data: unknown) {
  fetchStub.mockResolvedValueOnce(Response.json(data));
}
function notFound() {
  fetchStub.mockResolvedValueOnce(new Response("", { status: 404 }));
}
function scanResponse(fields: Record<string, unknown> = {}) {
  respond({ status: "1", message: "OK", result: [{ ...scan, ...fields }] });
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchStub);
  for (const name of [
    "DCN_SOURCIFY_URL",
    "DCN_ETHERSCAN_URL",
    "DCN_SOURCE_PUBLIC_CHAINS",
    "DCN_ETHERSCAN_API_KEY",
  ])
    vi.stubEnv(name, undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchStub.mockReset();
});

describe("offline source policy", () => {
  it("defaults to offline for public and local networks", async () => {
    for (const id of [1, 31337]) expect((await resolveSource(id, address)).status).toBe("disabled");
    expect(fetchStub).not.toHaveBeenCalled();
  });
  it("never sends private chain addresses to public providers", async () => {
    vi.stubEnv("DCN_SOURCE_PUBLIC_CHAINS", "31337,12345,1337");
    vi.stubEnv("DCN_ETHERSCAN_API_KEY", key);
    for (const id of [31337, 12345, 1337, 1])
      expect((await resolveSource(id, address)).status).toBe("disabled");
    expect(fetchStub).not.toHaveBeenCalled();
  });
  it("stops malformed addresses and invalid network identifiers", async () => {
    vi.stubEnv("DCN_SOURCIFY_URL", mirror);
    expect((await resolveSource(31337, address + "/Bad")).status).toBe("mismatch");
    expect((await resolveSource(0, address)).status).toBe("mismatch");
    expect(fetchStub).not.toHaveBeenCalled();
  });
  it.each([
    "https://example.invalid",
    "http://127.0.0.1@invalid.test",
    mirror + "?key=unsafe",
    mirror + "#unsafe",
    "",
  ])("rejects invalid mirror %s without falling back", async (url) => {
    vi.stubEnv("DCN_SOURCE_PUBLIC_CHAINS", "1");
    vi.stubEnv("DCN_SOURCIFY_URL", url);
    expect((await resolveSource(1, address)).status).toBe("disabled");
    expect(fetchStub).not.toHaveBeenCalled();
  });
  it("a mirror overrides all public providers, including Etherscan", async () => {
    vi.stubEnv("DCN_SOURCIFY_URL", mirror);
    vi.stubEnv("DCN_SOURCE_PUBLIC_CHAINS", "1");
    vi.stubEnv("DCN_ETHERSCAN_API_KEY", key);
    notFound();
    expect((await resolveSource(1, address)).status).toBe("missing");
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(String(fetchStub.mock.calls[0][0])).toContain(mirror);
  });
});

describe("Sourcify v2", () => {
  beforeEach(() => vi.stubEnv("DCN_SOURCIFY_URL", mirror + "/server/"));
  it("maps verified runtime sources, ABI and compiler without following code references", async () => {
    respond({ ...record, address: address.toUpperCase(), creationMatch: null });
    expect(await resolveSource(31337, address)).toEqual(
      expect.objectContaining({
        provider: "Sourcify · local mirror",
        status: "verified",
        match: "exact_match",
        compiler: "solc 0.8.29",
        contractName: "Score",
        files: [
          { path: "Score.sol", content },
          { path: "lib/A.sol", content: "// stub" },
        ],
        abi,
        url: "",
      }),
    );
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const [target, init] = fetchStub.mock.calls[0];
    const url = new URL(String(target));
    expect(url.origin + url.pathname).toBe(`${mirror}/server/v2/contract/31337/${address}`);
    expect(url.searchParams.get("fields")).toBe("sources,abi,compilation");
    expect(init).toMatchObject({
      redirect: "error",
      credentials: "omit",
      headers: { Accept: "application/json" },
    });
  });
  it("checks nested tuple fields before sending the ABI to the interface", async () => {
    const tuple = { name: "notes", type: "tuple[]", components: [{ type: "uint16" }] };
    const valid = [{ ...abi[0], inputs: [tuple] }];
    respond({ ...record, abi: valid });
    expect((await resolveSource(31337, address)).abi).toEqual(valid);
    respond({ ...record, abi: [{ ...abi[0], inputs: [{ ...tuple, components: [null] }] }] });
    expect(await resolveSource(31337, address)).toMatchObject({ status: "verified", abi: [] });
  });
  it("partial runtime matches cannot supply the interface even if creation was exact", async () => {
    respond({ ...record, runtimeMatch: "match" });
    expect(await resolveSource(31337, address)).toMatchObject({
      status: "partial",
      abi: [],
      match: "match",
      files: [{ path: "Score.sol" }, { path: "lib/A.sol" }],
    });
  });
  it.each([{ chainId: "1" }, { address: "0x" + "cd".repeat(20) }, { runtimeMatch: null }])(
    "withholds source on mismatch %o",
    async (patch) => {
      vi.stubEnv("DCN_ETHERSCAN_URL", fallback);
      respond({ ...record, ...patch });
      expect(await resolveSource(31337, address)).toMatchObject({
        status: "mismatch",
        files: [],
        abi: [],
      });
      expect(fetchStub).toHaveBeenCalledTimes(1);
    },
  );
  it("distinguishes no source from bad responses or temporary provider failure", async () => {
    notFound();
    expect((await resolveSource(31337, address)).status).toBe("missing");
    fetchStub.mockResolvedValueOnce(new Response("rate limit", { status: 429 }));
    fetchStub.mockRejectedValueOnce(Error("offline"));
    fetchStub.mockResolvedValueOnce(new Response("<html/>"));
    respond({ ...record, sources: { "Remote.sol": { urls: ["https://example.invalid"] } } });
    for (let i = 0; i < 4; i++)
      expect(await resolveSource(31337, address)).toMatchObject({
        status: "unavailable",
        files: [],
        abi: [],
      });
    expect(fetchStub).toHaveBeenCalledTimes(5);
  });
  it("caps both declared size and streamed data without truncating verified code", async () => {
    fetchStub.mockResolvedValueOnce(
      Response.json(record, { headers: { "Content-Length": "5000000" } }),
    );
    respond({ ...record, sources: { "TooBig.sol": { content: "x".repeat(4 * 1024 * 1024) } } });
    for (let i = 0; i < 2; i++)
      expect(await resolveSource(31337, address)).toMatchObject({
        status: "unavailable",
        files: [],
      });
  });
});

describe("Etherscan fallback", () => {
  beforeEach(() => vi.stubEnv("DCN_ETHERSCAN_URL", fallback));
  it("uses the second mirror on no match, without sending the real provider key", async () => {
    vi.stubEnv("DCN_SOURCIFY_URL", mirror);
    vi.stubEnv("DCN_ETHERSCAN_API_KEY", key);
    notFound();
    scanResponse();
    expect(await resolveSource(31337, address)).toMatchObject({
      status: "verified",
      match: "registry_verified",
      provider: "Etherscan · local mirror",
      url: "",
      files: [{ path: "Score.sol", content }],
      abi,
    });
    const target = new URL(String(fetchStub.mock.calls[1][0]));
    expect(target.origin + target.pathname).toBe(fallback);
    expect(Object.fromEntries(target.searchParams)).toEqual({
      module: "contract",
      action: "getsourcecode",
      chainid: "31337",
      address,
    });
  });
  it.each([JSON.stringify(sources), "{" + JSON.stringify({ language: "Solidity", sources }) + "}"])(
    "parses multi-file source",
    async (source) => {
      scanResponse({ SourceCode: source });
      const result = await resolveSource(31337, address);
      expect(result.files).toEqual([
        { path: "Score.sol", content },
        { path: "lib/A.sol", content: "// stub" },
      ]);
    },
  );
  it("does not mistake similar, missing or rejected lookups for verified source", async () => {
    scanResponse({ SimilarMatch: "0x" + "ab".repeat(20) });
    scanResponse({ SourceCode: "", ABI: "Contract source code not verified" });
    respond({ status: "0", message: "NOTOK", result: "rate limited" });
    expect(await resolveSource(31337, address)).toMatchObject({ status: "partial", abi: [] });
    expect((await resolveSource(31337, address)).status).toBe("missing");
    expect((await resolveSource(31337, address)).status).toBe("unavailable");
  });
  it("pins public origins only after opt-in and never shares an Etherscan key with Sourcify or the UI", async () => {
    vi.stubEnv("DCN_ETHERSCAN_URL", undefined);
    vi.stubEnv("DCN_SOURCE_PUBLIC_CHAINS", "1, 11155111");
    vi.stubEnv("DCN_ETHERSCAN_API_KEY", key);
    respond({ ...record, chainId: "1" });
    expect(await resolveSource(1, address)).toMatchObject({
      provider: "Sourcify",
      url: `https://repo.sourcify.dev/1/${address}`,
    });
    const first = String(fetchStub.mock.calls[0][0]);
    expect(first).toContain(`https://sourcify.dev/server/v2/contract/1/${address}`);
    expect(first).not.toContain(key);
    notFound();
    scanResponse({ SourceCode: "// accidental echo " + key });
    const result = await resolveSource(11155111, address);
    const url = new URL(String(fetchStub.mock.calls[2][0]));
    expect(url.origin + url.pathname).toBe("https://api.etherscan.io/v2/api");
    expect(url.searchParams.get("apikey")).toBe(key);
    expect(JSON.stringify(result)).not.toContain(key);
    expect(result.status).toBe("unavailable");
  });
});
describe("explicit Sepolia evidence mode", () => {
  it.each(["exact_match", "match"])(
    "associates deployment metadata only for exact runtime matches (%s)",
    async (status) => {
      vi.stubEnv("DCN_SOURCE_PUBLIC_CHAINS", "11155111");
      vi.stubEnv("DCN_SEPOLIA_READ", "1");
      const tx = "0x" + "31".repeat(32);
      respond({
        ...record,
        chainId: "11155111",
        runtimeMatch: status,
        deployment: { transactionHash: tx, blockNumber: "3456" },
        runtimeBytecode: { onchainBytecode: "0x6000" },
      });
      const result = await resolveSource(11155111, address);
      expect(String(fetchStub.mock.calls[0][0])).toContain("runtimeBytecode");
      if (status === "match") {
        expect(result.runtime).toBeUndefined();
        expect(result.deploymentTx).toBeUndefined();
        expect(result.abi).toEqual([]);
      } else
        expect(result).toMatchObject({
          runtime: "0x6000",
          deploymentTx: tx,
          deploymentBlock: 3456,
        });
    },
  );
  it("does not enable public access on its own", async () => {
    vi.stubEnv("DCN_SEPOLIA_READ", "1");
    expect((await resolveSource(11155111, address)).status).toBe("disabled");
    expect(fetchStub).not.toHaveBeenCalled();
  });
});
