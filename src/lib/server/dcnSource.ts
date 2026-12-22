/// <reference types="node" />
import { env } from "node:process";

export type SourceResult = {
  deploymentTx?: string;
  deploymentBlock?: number;
  runtime?: string;
  status: "verified" | "partial" | "missing" | "disabled" | "unavailable" | "mismatch";
  provider: string;
  match: string;
  files: { path: string; content: string }[];
  abi: unknown[];
  contractName: string;
  compiler: string;
  url: string;
  message: string;
};

type Registry = { base: string; provider: string; local: boolean };
type Json = Record<string, unknown>;

// A chain in this table still requires explicit operator opt-in. Neither contract
// metadata nor a browser parameter can switch on public network access.
const PUBLIC_CHAINS = new Set([
  1, 10, 56, 100, 137, 324, 1101, 1284, 8453, 42161, 42220, 43114, 59144, 534352, 11155111, 84532,
  421614, 11155420, 560048,
]);
const SOURCE_LIMIT = 4 * 1024 * 1024;

const empty = (status: SourceResult["status"], message: string, provider = ""): SourceResult => ({
  status,
  provider,
  match: "",
  message,
  url: "",
  contractName: "",
  compiler: "",
  files: [],
  abi: [],
});

const unavailable = (provider: string) =>
  empty("unavailable", "The source registry could not supply a valid response.", provider);
const missing = (provider: string) =>
  empty("missing", "No verified source was found for this network and address.", provider);

function record(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function label(value: unknown): string {
  return typeof value === "string" && value.length < 1024 ? value : "";
}

function localRegistry(value: string, name: string): Registry {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error("Invalid local source mirror");
  return { base: url.href.replace(/\/+$/, ""), local: true, provider: name + " · local mirror" };
}

function registries(chainId: number): { primary?: Registry; fallback?: Registry } {
  const source = env.DCN_SOURCIFY_URL;
  const scan = env.DCN_ETHERSCAN_URL;
  // A local mirror always isolates the entire resolver from public services.
  if (source !== undefined || scan !== undefined)
    return {
      primary: source === undefined ? undefined : localRegistry(source, "Sourcify"),
      fallback: scan === undefined ? undefined : localRegistry(scan, "Etherscan"),
    };
  if (
    !PUBLIC_CHAINS.has(chainId) ||
    !env.DCN_SOURCE_PUBLIC_CHAINS?.split(",").some((item) => item.trim() === String(chainId))
  )
    return {};
  return {
    primary: { base: "https://sourcify.dev/server", provider: "Sourcify", local: false },
    fallback: env.DCN_ETHERSCAN_API_KEY
      ? { base: "https://api.etherscan.io/v2/api", provider: "Etherscan", local: false }
      : undefined,
  };
}

// Cap decoded bytes as well as advertised transfer size. No cookies, API
// headers or wallet information from Studio are forwarded to a registry.
async function readJson(url: URL): Promise<Json | undefined> {
  const response = await fetch(url, {
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
    headers: { Accept: "application/json" },
  });
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > SOURCE_LIMIT
  ) {
    await response.body?.cancel();
    if (response.status === 404) return undefined;
    throw Error("Invalid registry response");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > SOURCE_LIMIT) throw Error("Source too large");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
  const data: unknown = JSON.parse(text + decoder.decode());
  if (!record(data)) throw Error("Invalid registry data");
  return data;
}

function sourceFiles(value: unknown): SourceResult["files"] {
  if (!record(value)) throw Error("Missing source");
  const entries = Object.entries(value);
  if (!entries.length || entries.length > 512) throw Error("Unsupported source count");
  // File names are display labels only. Never fetch imports or use a file name as a disk path.
  return entries.map(([path, file]) => {
    if (!path || path.length > 1024 || !record(file) || typeof file.content !== "string")
      throw Error("Incomplete source");
    return { path, content: file.content };
  });
}

// A source can still be displayed if its ABI is unusable. Validate the full
// tuple tree before exposing it to signature rendering or the simulator.
function validParameters(params: unknown, depth = 0): boolean {
  if (params === undefined) return true;
  return (
    depth <= 32 &&
    Array.isArray(params) &&
    params.every(
      (p) =>
        record(p) &&
        !!label(p.type) &&
        (p.name === undefined || typeof p.name === "string") &&
        (!label(p.type).startsWith("tuple") || Array.isArray(p.components)) &&
        validParameters(p.components, depth + 1),
    )
  );
}

function abiEntries(value: unknown): unknown[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (entry) =>
        record(entry) &&
        !!label(entry.type) &&
        (entry.name === undefined || typeof entry.name === "string") &&
        (entry.type !== "function" || !!label(entry.name)) &&
        (entry.stateMutability === undefined || typeof entry.stateMutability === "string") &&
        validParameters(entry.inputs) &&
        validParameters(entry.outputs),
    )
  )
    return [];
  return value;
}

async function sourcify(
  registry: Registry,
  chainId: number,
  address: string,
): Promise<SourceResult> {
  const { provider, base, local } = registry;
  const url = new URL(`${base}/v2/contract/${chainId}/${address}`);
  const evidence = !local && chainId === 11155111 && env.DCN_SEPOLIA_READ === "1";
  url.searchParams.set(
    "fields",
    evidence ? "sources,abi,compilation,deployment,runtimeBytecode" : "sources,abi,compilation",
  );
  const result = await readJson(url);
  if (!result) return missing(provider);
  if (String(result.chainId) !== String(chainId) || label(result.address).toLowerCase() !== address)
    return empty("mismatch", "The registry returned a different network or address.", provider);
  // Aggregate match may describe creation bytecode alone. Only an explicit
  // runtime match supports labelling the deployed contract's interface.
  const runtime = result.runtimeMatch;
  if (runtime !== "exact_match" && runtime !== "match") {
    if (result.creationMatch === "exact_match" || result.creationMatch === "match")
      return empty(
        "mismatch",
        "The registry matched only the creation code. No runtime ABI is attached.",
        provider,
      );
    return missing(provider);
  }
  const exact = runtime === "exact_match";
  const compilation = record(result.compilation) ? result.compilation : {};
  const name = label(compilation.name);
  const compiler = [label(compilation.compiler), label(compilation.compilerVersion)]
    .filter(Boolean)
    .join(" ");
  const deployment = evidence && exact && record(result.deployment) ? result.deployment : {};
  const runtimeCode =
    evidence && exact && record(result.runtimeBytecode)
      ? result.runtimeBytecode.onchainBytecode
      : undefined;
  const origin = local ? "The local mirror" : "Sourcify";
  return {
    status: exact ? "verified" : "partial",
    ...(typeof runtimeCode === "string" &&
    runtimeCode.length <= 262146 &&
    /^0x([a-f0-9]{2})+$/i.test(runtimeCode)
      ? { runtime: runtimeCode }
      : {}),
    ...(typeof deployment.transactionHash === "string" &&
    /^0x[a-f0-9]{64}$/i.test(deployment.transactionHash) &&
    Number.isSafeInteger(Number(deployment.blockNumber))
      ? {
          deploymentTx: deployment.transactionHash,
          deploymentBlock: Number(deployment.blockNumber),
        }
      : {}),
    provider,
    match: runtime,
    url: local ? "" : `https://repo.sourcify.dev/${chainId}/${address}`,
    files: sourceFiles(result.sources),
    abi: exact ? abiEntries(result.abi) : [],
    contractName: name,
    compiler,
    message: exact
      ? `${origin} reports an exact runtime match. Studio has not recompiled the source.`
      : `${origin} reports a partial runtime match. The interface was withheld.`,
  };
}

function scanFiles(source: string, name: string): SourceResult["files"] {
  // Etherscan serves plain code, a direct source map or Standard JSON
  // wrapped with an extra pair of braces.
  const input = source.trim();
  if (!input.startsWith("{")) return [{ path: (name || "Contract") + ".sol", content: source }];
  const parsed: unknown = JSON.parse(
    input.startsWith("{{") && input.endsWith("}}") ? input.slice(1, -1) : input,
  );
  if (!record(parsed)) throw Error("Invalid source map");
  return sourceFiles(parsed.sources ?? parsed);
}

async function etherscan(
  registry: Registry,
  chainId: number,
  address: string,
): Promise<SourceResult> {
  const { provider, base, local } = registry;
  const url = new URL(base);
  url.search = new URLSearchParams({
    chainid: String(chainId),
    module: "contract",
    action: "getsourcecode",
    address,
  }).toString();
  const key = local ? undefined : env.DCN_ETHERSCAN_API_KEY;
  if (key) url.searchParams.set("apikey", key);
  const result = await readJson(url);
  if (!result) return missing(provider);
  if (result.status !== "1" || !Array.isArray(result.result) || result.result.length !== 1)
    return unavailable(provider);
  const item: unknown = result.result[0];
  if (!record(item)) return unavailable(provider);
  if (
    typeof item.SourceCode !== "string" ||
    !item.SourceCode.trim() ||
    !item.ABI ||
    item.ABI === "Contract source code not verified"
  )
    return missing(provider);
  if (typeof item.ABI !== "string") return unavailable(provider);
  const abi: unknown = JSON.parse(item.ABI);
  if (!Array.isArray(abi)) return unavailable(provider);
  const name = label(item.ContractName);
  const similar = Boolean(item.SimilarMatch);
  const entry: SourceResult = {
    status: similar ? "partial" : "verified",
    provider,
    match: similar ? "similar_match" : "registry_verified",
    url: "",
    compiler: label(item.CompilerVersion),
    contractName: name,
    files: scanFiles(item.SourceCode, name),
    abi: similar ? [] : abiEntries(abi),
    message: similar
      ? "The registry found a similar contract only. The interface was withheld."
      : "Verification is reported by the registry for this address. An exact runtime match has not been independently established.",
  };
  if (key && JSON.stringify(entry).includes(key)) return unavailable(provider);
  return entry;
}

export async function resolveSource(chainId: number, input: string): Promise<SourceResult> {
  if (!Number.isSafeInteger(chainId) || chainId < 1 || !/^0x[0-9a-f]{40}$/i.test(input))
    return empty("mismatch", "Invalid chain or address.");
  const address = input.toLowerCase();
  let primary, fallback;
  try {
    ({ primary, fallback } = registries(chainId));
  } catch {
    return empty("disabled", "Invalid source registry configuration.");
  }
  if (!primary && !fallback)
    return empty("disabled", "Source lookup is disabled for this network.");
  let first: SourceResult | undefined;
  if (primary) {
    const provider = primary.provider;
    first = await sourcify(primary, chainId, address).catch(() => unavailable(provider));
    if (!["missing", "unavailable"].includes(first.status) || !fallback) return first;
  }
  if (fallback) {
    const provider = fallback.provider;
    const second = await etherscan(fallback, chainId, address).catch(() => unavailable(provider));
    if (first?.status === "unavailable" && second.status === "missing") return first;
    return second;
  }
  return missing("");
}
