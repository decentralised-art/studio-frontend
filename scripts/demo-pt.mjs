// Optional macOS companion for the previously built, loopback-only C++ fixture.
import { DecentralisedArtClient } from "decentralised-art";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const fixture = {
  DecentralisedArtServer: "8e8ea3fe0abc04b656247a7c5416797112cb609702744dd6e272406f47156e82",
  "libevmone.0.15.dylib": "e33d12cfac422a5bddb238aa1b2bf7eac8e492fd32d6533db22a6f08d3492d24",
  "solc-macos": "738dcdc6afddeb505ee4e4ef24f1c1fdba2b8c924e614cbbf5801a5b062dd683",
};

async function prepare(root, backend, home) {
  const main = await readFile(resolve(backend, "../src/main.cpp"), "utf8");
  const expected = main.replace("asio::ip::tcp::v4()", "asio::ip::address_v4::loopback()");
  assert.notEqual(expected, main);
  const local = await readFile(resolve(root, "local-pt/fixture/main.cpp"), "utf8");
  if (local !== expected) throw Error("The PT test source has an unexpected listener or revision");
  await mkdir(join(home, "bin"));
  for (const name of [...Object.keys(fixture), "build_timestamp"]) {
    const path = join(home, "bin", name);
    await copyFile(resolve(root, "pt-relink/build-agent", name), path);
    if (
      fixture[name] &&
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex") !== fixture[name]
    )
      throw Error("Unexpected native test fixture " + name);
  }
  await symlink(resolve(backend, "../resources"), join(home, "resources"), "dir");
  await symlink(resolve(root, "pt-relink/pt"), join(home, "pt"), "dir");
}

async function ephemeralPort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function replay(url) {
  const response = await fetch(url + "/feed/stream?since_seq=0&limit=4", {
    redirect: "error",
    signal: AbortSignal.timeout(6000),
    headers: { Accept: "text/event-stream" },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const reader = response.body.getReader();
  try {
    let received = "";
    while (!received.includes("stream_meta")) {
      const { done, value } = await reader.read();
      if (done || received.length > 65536) throw Error("No initial PT stream frame");
      received += new TextDecoder().decode(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function seed(url, origin, wallet, rpc, restart) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:[0-9]+\/chain$/);
  const client = new DecentralisedArtClient({
    baseUrl: url,
    fetch: (endpoint, opts) => {
      const target = new URL(endpoint);
      if (target.origin !== new URL(url).origin || !target.pathname.startsWith("/chain/"))
        throw Error("Invalid PT fixture request");
      return fetch(target, { ...opts, signal: AbortSignal.timeout(20000), redirect: "error" });
    },
  });
  assert.equal((await client.version()).version, "0.4.0");
  await replay(url);
  await client.loginWithWallet(wallet, { origin });
  const name = "local_add",
    line = "local_line";
  async function projected(visible) {
    for (let i = 0; i < 50; i++) {
      if (await visible()) return;
      await sleep(100);
    }
    throw Error("The PT projector has not caught up");
  }
  await client.transformationPost({ name, sol_src: "return x + args[0];" });
  await projected(() => client.transformationExists(name));
  await client.connectorPost({
    name: line,
    dimensions: [{ transformations: [{ name, args: [3] }] }],
  });
  await projected(() => client.connectorExists(line));
  const expected = [{ data: [0, 3, 6, 9], path: "/local_line:0" }];
  assert.deepEqual(await client.simulate(line, 4), expected);
  const opts = { chainId: 31337, maxFeePerGas: 100000000000n };
  await client.publish("transformation", name, opts);
  await client.publish("connector", line, opts);
  // The C++ index caches finality tags for five minutes. Reopen its manifest
  // on the same live Hardhat after both publications to read the new finalized tip.
  await restart();
  await projected(async () => {
    const [trans, conn] = await Promise.all([
      client.transformationGet(name),
      client.connectorGet(line),
    ]);
    for (const address of [trans.address, conn.address]) {
      if (!/^0x[0-9a-f]{40}$/i.test(address) || !BigInt(address)) return false;
      assert.notEqual(await rpc("eth_getCode", [address, "latest"]), "0x");
    }
    console.log("Published PT addresses", trans.address, conn.address);
    return true;
  });
  await replay(url);
  const execution = await client.execute(line, 4);
  assert.deepEqual(execution.particles, expected);
  console.log(
    "Local C++ PT and feed ready. local_line yields [0, 3, 6, 9] in simulation and on the PT test chain.",
  );
}

export async function startPt({
  root,
  backend,
  nodeHTTP,
  Wallet,
  authorWallet,
  origin,
  signal,
  onExit,
}) {
  const home = await mkdtemp(join(tmpdir(), "dcn-pt-"));
  let native,
    node,
    closing = false;
  async function stopNative() {
    closing = true;
    if (native?.pid && native.exitCode === null && !native.signalCode) {
      const exit = once(native, "exit");
      native.kill("SIGTERM");
      const limit = setTimeout(() => native.kill("SIGKILL"), 6000);
      try {
        await exit;
      } finally {
        clearTimeout(limit);
      }
    }
  }
  async function close() {
    await stopNative();
    await node?.close();
    await rm(home, { recursive: true, force: true });
  }
  try {
    await prepare(root, backend, home);
    signal.throwIfAborted();
    node = await nodeHTTP(0);
    assert.match(node.url, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
    assert.equal(Number(await node.rpc("eth_chainId")), 31337);
    const deployer = Wallet.createRandom(),
      author = authorWallet ?? Wallet.createRandom();
    for (const wallet of [deployer, author])
      await node.rpc("hardhat_setBalance", [wallet.address, "0x56bc75e2d63100000"]);
    const port = await ephemeralPort();
    const url = "http://127.0.0.1:" + port;
    async function launch(deploy) {
      signal.throwIfAborted();
      closing = false;
      native = spawn(
        join(home, "bin", "DecentralisedArtServer"),
        [
          "--port",
          String(port),
          "--chain-local-source",
          "--chain-rpc",
          node.url,
          "--events-chain-id",
          "31337",
          "--chain-confirmations",
          "0",
          "--execute-block-tag",
          "latest",
          "--publish",
          ...(deploy ? ["--publish-deploy"] : []),
          "--deployer-key-env",
          "DCN_TEST_DEPLOY_KEY",
          "--events-projector-ms",
          "100",
          "--chain-poll-ms",
          "100",
          "--auth-origin",
          origin,
        ],
        {
          cwd: home,
          stdio: "ignore",
          env: {
            HOME: home,
            PATH: "/usr/bin:/bin",
            TMPDIR: home,
            DCN_TEST_DEPLOY_KEY: deployer.privateKey,
          },
        },
      );
      await once(native, "spawn");
      const deadline = Date.now() + 50000;
      for (;;) {
        signal.throwIfAborted();
        if (native.exitCode !== null || native.signalCode)
          throw Error("Native PT fixture stopped during startup");
        if (Date.now() > deadline) throw Error("Local C++ PT fixture did not become ready");
        try {
          const res = await fetch(url + "/version", {
            redirect: "error",
            signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
          });
          if (!res.ok || (await res.json()).version !== "0.4.0")
            throw Error("Unexpected PT API version");
          break;
        } catch (error) {
          if (error.cause?.code !== "ECONNREFUSED" && error.name !== "TimeoutError") throw error;
          await sleep(200);
        }
      }
      native.once("exit", () => {
        if (!closing) onExit();
      });
    }
    await launch(true);
    async function restart() {
      await stopNative();
      await launch(false);
    }
    return { url, close, seed: (endpoint) => seed(endpoint, origin, author, node.rpc, restart) };
  } catch (error) {
    await close();
    throw error;
  }
}
