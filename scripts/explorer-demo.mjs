// Disposable, self-contained Studio demo. All URLs are created on loopback.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const frontend = fileURLToPath(new URL("../", import.meta.url));
const backend = resolve(
  process.env.DCN_BACKEND_DIR || resolve(frontend, "../chain-backend/contracts"),
);
const host = "127.0.0.1";
const chainId = 31337;
const compiler = "0.8.29";
const args = process.argv.slice(2);
const probe = args.includes("--probe");
const dev = args.includes("--dev");
const port = Number(process.env.DCN_UI_PORT || 5197);
const frontendEntry = dev ? "node_modules/vite/bin/vite.js" : "build/index.js";
if (args.length > 1 || args.some((a) => !["--probe", "--dev"].includes(a))) {
  throw Error("Usage: node scripts/explorer-demo.mjs [--probe | --dev]");
}
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid DCN_UI_PORT");
if (!probe && !existsSync(resolve(frontend, frontendEntry))) {
  throw Error("Missing " + frontendEntry + ". Build the local Studio fork or use --dev.");
}
if (!existsSync(resolve(backend, "test/node.mjs"))) {
  throw Error("Set DCN_BACKEND_DIR to the local chain-backend/contracts directory.");
}
const requireBackend = createRequire(resolve(backend, "package.json"));
const { Wallet, Interface, toQuantity, keccak256 } = requireBackend("ethers");
const solc = requireBackend("solc-29");
const { nodeFixture, nodeHTTP } = await import(
  pathToFileURL(resolve(backend, "test/node.mjs")).href
);
const { serverFor } = await import(pathToFileURL(resolve(backend, "src/server.mjs")).href);

const header = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

`;
const voices =
  header +
  `interface Voice {
    function tone(uint256 step) external view returns (uint8);
}

interface Clock {
    function tick(uint256 step) external view returns (uint8);
}

interface Score {
    function preview(uint256 step) external view returns (uint8, uint8, uint8);
}
`;
const composition = header + 'import "./Voices.sol";\n\n';
const sources = {
  "Voices.sol": voices,
  "Halo.sol":
    header +
    `contract Halo {
    function tone(uint256 step) external pure returns (uint8) {
        uint8[4] memory accents = [uint8(78), 52, 94, 61];
        return accents[step % 4];
    }
}
`,
  "Lattice.sol":
    header +
    `contract Lattice {
    function tone(uint256 step) external pure returns (uint8) {
        uint8[5] memory notes = [uint8(60), 67, 63, 70, 65];
        return notes[step % 5];
    }
}
`,
  "Pulse.sol":
    header +
    `contract Pulse {
    function tick(uint256 step) external pure returns (uint8) {
        uint8[5] memory offsets = [uint8(0), 3, 5, 8, 11];
        return offsets[step % 5];
    }
}
`,
  "Meridian.sol":
    composition +
    `contract Meridian {
    Voice public scale;

    constructor(Voice base) { scale = base; }

    function tone(uint256 step) external view returns (uint8) {
        return scale.tone(step) + (step % 2 == 0 ? 12 : 0);
    }
}
`,
  "Prism.sol":
    composition +
    `contract Prism {
    Voice public envelope;

    constructor(Voice base) { envelope = base; }

    function tone(uint256 step) external view returns (uint8) {
        uint8 intensity = envelope.tone(step);
        return step % 3 == 0 ? intensity : intensity / 2;
    }
}
`,
  "Afterimage.sol":
    composition +
    `/// A miniature for three independent voices in a local Studio demo.
contract Afterimage {
    Voice public melody;
    Clock public pulse;
    Voice public timbre;
    address private composer;
    uint256 public performances;
    uint8 public last;

    event MelodyChanged(address indexed next);
    event Played(uint256 indexed step, uint8 pitch, uint8 offset, uint8 accent);

    constructor(Voice line, Clock time, Voice color) {
        composer = msg.sender;
        pulse = time;
        timbre = color;
        setMelody(line);
    }

    function setMelody(Voice next) public {
        require(msg.sender == composer);
        melody = next;
        emit MelodyChanged(address(next));
    }

    function preview(uint256 step) public view
        returns (uint8 pitch, uint8 offset, uint8 accent)
    {
        return (melody.tone(step), pulse.tick(step), timbre.tone(step));
    }

    function perform(uint256 step) external returns (uint8) {
        (uint8 pitch, uint8 offset, uint8 accent) = preview(step);
        last = pitch;
        ++performances;
        emit Played(step, pitch, offset, accent);
        return pitch;
    }

    /// The guest appears in one execution without changing the melody.
    function guest(Voice soloist, uint256 step) external returns (uint8) {
        last = soloist.tone(step);
        ++performances;
        return last;
    }
}
`,
  "EchoRoom.sol":
    composition +
    `contract EchoRoom {
    Score public score;
    uint8 public echo;

    constructor(Score original) { score = original; }

    function ring(uint256 step) external {
        (uint8 pitch, , ) = score.preview(step);
        echo = pitch - 12;
    }
}
`,
  "Nightfall.sol":
    composition +
    `contract Nightfall {
    Score public score;
    uint8 public dusk;

    constructor(Score original) { score = original; }

    function render(uint256 step) external {
        (, , uint8 accent) = score.preview(step);
        dusk = 127 - accent;
    }
}
`,
};

function compileSamples() {
  // This compiler only sees the fixed, embedded demo scores.
  const input = {
    language: "Solidity",
    sources: Object.fromEntries(
      Object.entries(sources).map(([name, content]) => [name, { content }]),
    ),
    settings: {
      evmVersion: "shanghai",
      optimizer: { enabled: true, runs: 200 },
      outputSelection: {
        "*": { "*": ["abi", "metadata", "evm.bytecode.object", "evm.deployedBytecode.object"] },
      },
    },
  };
  const compiled = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = compiled.errors?.filter((e) => e.severity === "error") || [];
  assert.deepEqual(errors, []);
  return compiled.contracts;
}

async function listen(server) {
  server.listen(0, host);
  await once(server, "listening");
  return "http://" + host + ":" + server.address().port;
}

function demoFixtures(records) {
  return createServer((req, res) => {
    const path = req.url.split("?")[0];
    // Only used by the standalone UI fixture when the Services companion is absent.
    // PT Studio reads both directories on start, even for guest sessions.
    if (path.startsWith("/services/")) {
      const empty = req.method === "GET" && ["/services/users", "/services/worlds"].includes(path);
      res.writeHead(empty ? 200 : 503, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify(empty ? [] : { message: "Services is offline in the local demo." }));
      return;
    }
    const found = /^\/v2\/contract\/31337\/(0x[0-9a-f]{40})$/i.exec(path);
    const item = req.method === "GET" && found && records.get(found[1].toLowerCase());
    res.writeHead(item ? 200 : 404, {
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(item || { error: "No matching demo deployment" }));
  });
}

function connection(root, key) {
  return async (path, body) => {
    const response = await fetch(root + path, {
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      method: body ? "POST" : "GET",
      headers: {
        "X-DCN-Project": "local",
        "X-DCN-Contracts-Key": key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok)
      throw Error(path + " failed (" + response.status + "): " + data.code + " " + data.message);
    return data;
  };
}

async function seed(rpc, request, records, services) {
  const built = compileSamples();
  const owner = services?.walletFor("composer") ?? Wallet.createRandom();
  const visitor = services?.walletFor("instrument") ?? Wallet.createRandom();
  if (services) {
    await services.seed(owner, "Afterimage Lab");
    await services.seed(visitor, "Echo Workshop");
  }
  for (const wallet of [owner, visitor]) {
    await rpc("hardhat_setBalance", [wallet.address, toQuantity(10n ** 20n)]);
  }
  async function submit(wallet, intent) {
    const proposal = await request("/prepare", {
      chain_id: chainId,
      from: wallet.address,
      idempotency_key: randomBytes(16).toString("hex"),
      ...intent,
    });
    const { id, transaction: tx } = proposal;
    assert.equal(Number(tx.chain_id), chainId);
    assert.equal(BigInt(tx.value), 0n);
    const raw_tx = await wallet.signTransaction({
      type: 2,
      chainId,
      to: tx.to,
      data: tx.data,
      nonce: tx.nonce,
      gasLimit: tx.gas_limit,
      maxPriorityFeePerGas: tx.max_priority_fee_per_gas,
      maxFeePerGas: tx.max_fee_per_gas,
    });
    const { tx_hash } = await request("/send", { id, raw_tx });
    assert.equal(tx_hash, keccak256(raw_tx));
    const done = await request("/confirm", { id, tx_hash });
    assert.equal(done.status, "mined");
    return done;
  }

  const addresses = {};
  async function deploy(name, args = [], roles = [], wallet = owner) {
    const entry = name + ".sol";
    const { abi, evm, metadata: raw } = built[entry][name];
    const bytecode = "0x" + evm.bytecode.object;
    const metadata = JSON.parse(raw);
    const files = [entry, ...Object.keys(metadata.sources).filter((file) => file !== entry)];
    const original = Object.fromEntries(files.map((file) => [file, sources[file]]));
    const encoded = bytecode + new Interface(abi).encodeDeploy(args).slice(2);
    let hash;
    if (name === "Halo") {
      // Deliberately bypass the DCN catalogue. It must still appear in the indexed creations.
      const signed = await wallet.signTransaction({
        type: 2,
        chainId,
        nonce: 0,
        data: encoded,
        gasLimit: 1500000,
        maxFeePerGas: 10000000000n,
        maxPriorityFeePerGas: 1000000000n,
      });
      hash = await rpc("eth_sendRawTransaction", [signed]);
    } else {
      const dependencies = roles.map((role) => ({
        role,
        getter: role + "()",
        ...(role === "melody" ? { event: "MelodyChanged(address)", field: "next" } : {}),
      }));
      let artifact_hash;
      if (name === "Afterimage") {
        const artifact = await request("/compile", {
          entry,
          sources: original,
          compiler,
          contract: name,
        });
        assert.equal(artifact.bytecode, bytecode);
        assert.deepEqual(artifact.abi, abi);
        artifact_hash = artifact.artifact_hash;
      }
      hash = (
        await submit(wallet, {
          kind: "deploy",
          name,
          abi,
          bytecode,
          artifact_hash,
          args,
          dependencies,
        })
      ).tx_hash;
    }
    const receipt = await rpc("eth_getTransactionReceipt", [hash]);
    assert.equal(Number(receipt.status), 1);
    const address = receipt.contractAddress.toLowerCase();
    // Only expose source files for deployments matching both creation and runtime bytes.
    assert.equal((await rpc("eth_getTransactionByHash", [hash])).input, encoded);
    const deployed = await rpc("eth_getCode", [address, "latest"]);
    assert.equal(deployed, "0x" + evm.deployedBytecode.object);
    records.set(address, {
      chainId: String(chainId),
      address,
      match: "exact_match",
      runtimeMatch: "exact_match",
      creationMatch: "exact_match",
      sources: Object.fromEntries(files.map((file) => [file, { content: sources[file] }])),
      compilation: {
        name,
        compiler: "solc",
        compilerVersion: metadata.compiler.version,
        fullyQualifiedName: entry + ":" + name,
      },
      runtimeBytecode: { onchainBytecode: deployed },
      abi,
      metadata,
    });
    addresses[name] = address;
    return address;
  }
  async function write(name, method, args, wallet = visitor) {
    return submit(wallet, {
      kind: "write",
      to: addresses[name],
      method,
      args,
      abi: built[name + ".sol"][name].abi,
    });
  }
  const halo = await deploy("Halo", [], [], visitor);
  const lattice = await deploy("Lattice");
  const pulse = await deploy("Pulse");
  const meridian = await deploy("Meridian", [lattice], ["scale"]);
  const prism = await deploy("Prism", [halo], ["envelope"]);
  const main = await deploy("Afterimage", [lattice, pulse, prism], ["melody", "pulse", "timbre"]);
  await write("Afterimage", "perform(uint256)", [0]);
  await write("Afterimage", "setMelody(address)", [meridian], owner);
  await deploy("EchoRoom", [main], ["score"], visitor);
  await deploy("Nightfall", [main], ["score"], visitor);
  await write("EchoRoom", "ring(uint256)", [3]);
  await write("Afterimage", "perform(uint256)", [4]);
  await write("Nightfall", "render(uint256)", [1]);
  await write("Afterimage", "guest(address,uint256)", [halo, 2]);
  const final = await write("Afterimage", "perform(uint256)", [2]);
  return { addresses, final };
}

async function check(request, mirror, addresses, final) {
  const q = "?chain_id=" + chainId;
  const target = addresses.Afterimage;
  const api = "/dependencies/" + target + q + "&strict=true";
  const catalog = await request("/deployments" + q);
  const creations = await request("/creations" + q + "&strict=true");
  const links = await request(api + "&depth=2");
  const history = await request(api + "&history=true");
  const inbound = await request(api + "&direction=in");
  assert.equal(catalog.items.length, 7);
  assert.equal(creations.items.length, 8);
  assert(creations.items.some((x) => x.address.toLowerCase() === addresses.Halo));
  assert.equal(links.edges.length, 5);
  assert.equal(inbound.edges.length, 2);
  assert.equal(history.edges.filter((e) => e.role === "melody").length, 2);
  for (const [height, name] of [
    [7, "Lattice"],
    [8, "Meridian"],
  ]) {
    const snapshot = await request(api + "&at_block=" + height);
    assert(
      snapshot.edges.some((e) => e.role === "melody" && e.to.toLowerCase() === addresses[name]),
    );
  }
  const guest = await request(
    "/observations/" +
      target +
      q +
      "&direction=out&kind=call&strict=true&from_block=14&to_block=14",
  );
  assert(guest.complete && guest.items.some((x) => x.frame?.to?.toLowerCase() === addresses.Halo));
  const preview = await request("/call", {
    chain_id: chainId,
    to: target,
    method: "preview(uint256)",
    args: [2],
  });
  assert.deepEqual(preview.result.map(Number), [75, 5, 47]);
  const attempt = await request("/simulate", {
    chain_id: chainId,
    to: target,
    method: "perform(uint256)",
    args: [2],
  });
  assert(attempt.success && attempt.accesses.some((x) => x.op === "SSTORE"));
  const performances = await request("/call", {
    chain_id: chainId,
    to: target,
    method: "performances()",
  });
  assert.equal(Number(performances.result[0]), 4);
  const execution = await request("/execution" + q + "&tx_hash=" + final.tx_hash);
  assert(
    execution.success && execution.frames.some((f) => f.to?.toLowerCase() === addresses.Meridian),
  );
  const source = await fetch(mirror + "/v2/contract/31337/" + target, {
    redirect: "error",
    signal: AbortSignal.timeout(2500),
  });
  assert.equal((await source.json()).sources["Afterimage.sol"].content, sources["Afterimage.sol"]);
  const index = await request("/index" + q);
  assert(index.complete && index.indexed_through === final.block_number);
  console.log(
    "DCN demo ready",
    JSON.stringify({
      chainId,
      blocks: index.indexed_through,
      transactions: index.transactions,
      catalog: catalog.items.length,
      creations: creations.items.length,
      addresses,
    }),
  );
}

async function start() {
  const rpc = await nodeFixture();
  assert.equal(Number(await rpc("eth_chainId")), chainId);
  const key = randomBytes(32).toString("hex");
  const writeKey = randomBytes(32).toString("hex");
  let app, pt, services;
  const samples = new Map();
  const registry = demoFixtures(samples);
  let child;
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
    if (child && child.exitCode === null && !child.signalCode) child.kill("SIGTERM");
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    const companion = resolve(frontend, "../services-backend/scripts/explorer-services.mjs");
    if (!probe && existsSync(companion)) {
      const { startExplorerServices } = await import(pathToFileURL(companion).href);
      services = await startExplorerServices({ uiPort: port, Wallet });
      if (process.env.DCN_DEMO_PT_ROOT)
        await services.seed(services.walletFor("pt"), "PT Workshop");
      console.log("Local Services ready. Public profiles and account follows use SQLite.");
    }
    if (process.env.DCN_DEMO_PT_ROOT) {
      const { startPt } = await import("./demo-pt.mjs");
      pt = await startPt({
        root: process.env.DCN_DEMO_PT_ROOT,
        backend,
        nodeHTTP,
        Wallet,
        authorWallet: services?.walletFor("pt"),
        origin: "http://" + host + ":" + port,
        signal: controller.signal,
        onExit: () => {
          console.error("The local PT companion stopped.");
          process.exitCode = 1;
          stop();
        },
      });
    }
    app = await serverFor({
      chainId,
      ptURL: pt?.url,
      rpc,
      dbPath: ":memory:",
      interval: 0,
      compiler: "local",
      rpm: 6000,
      units: 10000,
      credentials: [
        { key, scopes: ["read", "simulate"] },
        { key: writeKey, scopes: ["read", "compile", "prepare", "send", "confirm", "admin"] },
      ],
    });

    const gateway = (await listen(app.server)) + "/chain";
    const url = gateway + "/contracts";
    if (pt) await pt.seed(gateway);
    const mirror = await listen(registry);
    const admin = connection(url, writeKey);
    const { addresses, final } = await seed(rpc, admin, samples, services);
    await admin("/index", { chain_id: chainId, max_blocks: 32 });
    await app.svc.sync();
    await check(connection(url, key), mirror, addresses, final);
    if (probe || controller.signal.aborted) return;
    const argv = dev
      ? [frontendEntry, "dev", "--host", host, "--port", String(port), "--strictPort"]
      : [frontendEntry];
    console.log("Once Studio has started, open http://" + host + ":" + port + "/");
    child = spawn(process.execPath, argv, {
      cwd: frontend,
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        PATH: process.env.PATH,
        LANG: "en_US.UTF-8",
        CI: "true",
        NODE_ENV: dev ? "development" : "production",
        HOST: host,
        PORT: String(port),
        ORIGIN: "http://" + host + ":" + port,
        BODY_SIZE_LIMIT: "2M",
        ...(pt ? { DCN_LOCAL_PT_URL: gateway } : {}),
        DCN_LOCAL_SERVICES_URL: services?.url ?? mirror + "/services",
        ...(services ? { DCN_DEMO_PUBLISHER: services.publisher, DCN_DEMO_SERVICES: "1" } : {}),
        DCN_CONTRACTS_URL: url,
        DCN_CONTRACTS_API_KEY: key,
        DCN_EVM_CHAIN_ID: String(chainId),
        DCN_EVM_PROJECT: "local",
        DCN_DEMO: "1",
        DCN_SOURCIFY_URL: mirror,
        VITE_CHAIN_API_BASE_URL: "/chain",
        VITE_SERVICES_API_BASE_URL: "/services",
      },
    });
    controller.signal.addEventListener(
      "abort",
      () => {
        const timer = setTimeout(() => {
          if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
        }, 5000);
        timer.unref();
      },
      { once: true },
    );
    const [exit, signal] = await once(child, "exit");
    if (!controller.signal.aborted && exit !== 0)
      throw Error("Studio exited with " + (signal || exit));
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    registry.closeAllConnections();
    registry.close();
    app?.server.closeAllConnections();
    try {
      await app?.close();
    } finally {
      try {
        await pt?.close();
      } finally {
        await services?.close();
      }
    }
  }
}

await start();
