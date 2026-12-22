import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { blockNumber, pageSize, search } from "../explorer/demandScope";

const graph = /^(dependencies|observations)\/(0x[0-9a-fA-F]{40})$/;
const identifier = /^[a-zA-Z0-9_-]{24}$/;
const decimal = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;

// The launcher replaces the file when its disposable server restarts. A missing
// file must never select another backend or an external endpoint.
export async function localClient(path: string) {
  if (!isAbsolute(path)) return null;
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077 || stat.size > 2048)
      return null;
    const { port, token, project } = JSON.parse(await file.readFile("utf8"));
    if (
      !decimal(port) ||
      port < 1024 ||
      port > 65535 ||
      typeof token !== "string" ||
      !/^[a-zA-Z0-9_-]{24,256}$/.test(token) ||
      typeof project !== "string" ||
      !/^[a-zA-Z0-9_-]{1,48}$/.test(project)
    )
      return null;
    return { base: `http://127.0.0.1:${port}/chain/contracts`, key: token, project, chainId: 1 };
  } catch {
    return null;
  } finally {
    await file?.close().catch(() => {});
  }
}

export function demandPath(path: string, method: string) {
  return method === "GET"
    ? path === "config" || path === "demand" || graph.test(path)
    : method === "POST" && path === "demand";
}

export function validDemand(path: string, data: Record<string, unknown>, post: boolean) {
  const keys = Object.keys(data);
  if (!post && path === "demand" && keys.length === 1 && typeof data.job_id === "string")
    return identifier.test(data.job_id);
  const address = graph.exec(path)?.[2];
  const range = search(address ? { ...data, address } : data);
  if (!range || data.chain_id !== (post ? 1 : "1")) return false;
  const limit = blockNumber(data.limit ?? pageSize);
  if (!limit || limit > pageSize) return false;
  const allowed = ["chain_id", "direction", "from_block", "to_block", "limit"];
  if (address) {
    if (post || data.scope !== "demand") return false;
    allowed.push("scope");
    if (path.startsWith("dependencies/")) {
      if (data.depth !== "1") return false;
      if ("quality" in data && data.quality !== "true") return false;
      allowed.push("depth", "quality");
    }
  } else {
    allowed.push("address", "height");
    if (post) {
      // Only a deliberate, bounded read can cause RPC work. No refresh,
      // arbitrary calls, authorization, relay or configuration passthrough.
      if (data.async !== true || data.method !== "trace_filter") return false;
      if (["height", "from_block", "to_block", "limit"].some((k) => k in data && !decimal(data[k])))
        return false;
      if ("verify_traces" in data && data.verify_traces !== true) return false;
      if ("proxy_address" in data && data.proxy_address !== range.address) return false;
      allowed.push("method", "async", "verify_traces", "proxy_address");
    }
  }
  if (!post) {
    if (
      "cursor" in data &&
      (typeof data.cursor !== "string" || !/^[a-zA-Z0-9_-]{1,512}$/.test(data.cursor))
    )
      return false;
    allowed.push("cursor");
  }
  return keys.every((key) => allowed.includes(key));
}

export function pending(data: Record<string, unknown>) {
  return (
    typeof data.job_id === "string" &&
    identifier.test(data.job_id) &&
    (data.state === "queued" || data.state === "running") &&
    decimal(data.retry_after_seconds) &&
    Number(data.retry_after_seconds) > 0
  );
}
