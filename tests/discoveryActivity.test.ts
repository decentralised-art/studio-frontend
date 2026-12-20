// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { contractHref, loadActivity, SEPOLIA_CANON } from "../src/lib/discovery/activity";
import { discover } from "../src/lib/discovery/network";
vi.mock("$app/paths", () => ({ base: "" }));

const a = "0x" + "ab".repeat(20),
  b = "0x" + "cd".repeat(20),
  owner = "0x" + "f0".repeat(20);
const tx = "0x" + "ef".repeat(32);
const demo = { chain_id: 31337, demo: true };
const live = { chain_id: 11155111, demo: false, live: true };
const signal = () => new AbortController().signal;
const connector = {
  status: "finalized",
  visible: true,
  feed_id: "eip155:31337:31337:connector_added:line",
  payload: { name: "line", owner, type: "connector" },
  event_type: "connector_added",
  block_number: 6,
  tx_hash: tx,
  created_at_ms: 1797807953218,
};
const abi = [{ type: "function", name: "tone", inputs: [{ type: "uint" }] }];
const snapshot = {
  ...live,
  address: SEPOLIA_CANON,
  entry: { address: SEPOLIA_CANON, name: "Canon", creator: owner, tx_hash: tx, block_number: 80 },
  discovery: {
    findings: [
      { address: b, contract: true, evidence: "source()" },
      { address: a, contract: false },
    ],
  },
  source: {
    contractName: "Canon",
    status: "verified",
    match: "exact_match",
    abi,
    files: [
      {
        content:
          "/// @title Afterimage I\ncontract Melody {}\n/// @title Afterimage II\n/// @notice Notes\ncontract Canon {}",
      },
    ],
  },
  related: [{ address: b, name: "Melody" }],
  execution: {
    success: true,
    tx_hash: tx,
    frames: [{ success: true, reverted: false, op: "CREATE", from: SEPOLIA_CANON, to: b }],
  },
};

function responses(routes: Record<string, unknown>) {
  const mock = vi.fn(async (path: string, opts: RequestInit) => {
    const data = routes[path.split("?")[0]];
    opts.signal?.throwIfAborted();
    return data ? Response.json(data) : Response.json({ message: "offline" }, { status: 503 });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
afterEach(() => vi.unstubAllGlobals());

describe("social discovery", () => {
  it("merges deployments and creations with outgoing links, including local mirror names", async () => {
    const detail = {
      address: a,
      name: "Prism",
      owner,
      metadata: { description: "Tone" },
      abi,
      dependencies: [{}],
    };
    const get = responses({
      "/dcn/config": demo,
      "/dcn/deployments": { items: [{ address: a, name: "Prism", owner }] },
      "/dcn/creations": {
        items: [
          { address: a, block_number: 10, creator: owner },
          { address: b, block_number: 2 },
        ],
      },
      ["/dcn/deployments/" + a]: detail,
      ["/dcn/dependencies/" + a]: {
        edges: [
          { from: a, to: b, role: "envelope" },
          { from: b, to: a, role: "unused" },
        ],
      },
      ["/dcn/source/" + b]: { status: "verified", match: "exact_match", contractName: "Halo", abi },
    });
    const feed = await loadActivity(signal());
    expect(feed.issues).toEqual(["PT feed unavailable."]);
    expect(feed.items).toHaveLength(2);
    expect(feed.items[0]).toMatchObject({
      kind: "contract",
      id: "contract:31337:" + a,
      name: "Prism",
      description: "Tone",
      creator: owner,
      creatorRole: "deployer",
      block: 10,
      methods: ["tone(uint256)"],
      links: [{ role: "envelope", address: b, name: "Halo", href: contractHref(31337, b) }],
    });
    expect(feed.items[1]).toMatchObject({ name: "Halo", verified: false, links: [] });
    for (const [url, opts] of get.mock.calls) {
      expect(url).toMatch(/^\/(chain|dcn)\//);
      expect(opts).toMatchObject({ redirect: "error", cache: "no-store", credentials: "omit" });
      expect(opts.method ?? "GET").toBe("GET");
    }
  });

  it("preserves PT when the index fails, ignores unsafe/removed PTs and groups duplicate projector IDs", async () => {
    const get = responses({
      "/dcn/config": demo,
      "/chain/feed": {
        items: [
          {
            ...connector,
            feed_id: "local:31337:connector_added:line",
            tx_hash: "0x" + "33".repeat(32),
          },
          connector,
          { ...connector, status: "removed", payload: { ...connector.payload, name: "removed" } },
          { ...connector, payload: { ...connector.payload, name: "../secret" } },
          {
            ...connector,
            feed_id: "eip155:1:1:connector_added:other",
            payload: { ...connector.payload, name: "other" },
          },
          { ...connector, visible: false, payload: { ...connector.payload, name: "hidden" } },
        ],
      },
      "/chain/connector/line": {
        name: "line",
        owner: owner.slice(2),
        address: a,
        condition_name: "gate",
        dimensions: [{ transformations: [{ name: "add" }, { name: "add" }], composite: "loop" }],
      },
    });
    const feed = await loadActivity(signal());
    expect(feed.issues).toEqual(["Contract index unavailable."]);
    expect(feed.items).toHaveLength(1);
    expect(feed.items[0]).toMatchObject({
      id: "pt:31337:connector:line:" + tx,
      kind: "pt",
      type: "connector",
      name: "line",
      creator: owner,
      creatorRole: "owner",
      href: "/studio?network_kind=connector&network_id=line",
      timestamp: connector.created_at_ms,
      block: 6,
      address: a,
      tx,
      links: [
        { role: "condition", name: "gate" },
        { role: "connector", name: "loop" },
        {
          role: "transformation",
          name: "add",
          href: "/studio?network_kind=transformation&network_id=add",
        },
      ],
    });
    expect(get).toHaveBeenCalledTimes(5);
  });

  it("retains publications if details have a different owner or a catalogue request is unavailable", async () => {
    responses({
      "/dcn/config": demo,
      "/dcn/deployments": { items: [{ address: b, name: "Work" }] },
      "/chain/feed": { items: [connector] },
      "/chain/connector/line": { name: "line", owner: b, address: a, condition_name: "ignored" },
    });
    const feed = await loadActivity(signal());
    expect(feed.items.map((item) => item.name)).toEqual(["Work", "line"]);
    expect(feed.items[1].address).toBeUndefined();
    expect(feed.items[1].links).toEqual([]);
    expect(feed.issues).toContain("Some PT details are unavailable.");
  });

  it("uses the registered address and canonical PT event to match one EVM creation", async () => {
    responses({
      "/dcn/config": { ...demo, demo: false },
      "/dcn/deployments": { items: [] },
      "/dcn/creations": { items: [{ address: a, creator: b, tx_hash: tx, block_number: 6 }] },
      "/chain/feed": {
        items: [
          {
            ...connector,
            feed_id: "local:31337:connector_added:line",
            tx_hash: "0x" + "7".repeat(64),
          },
          connector,
        ],
      },
      "/chain/connector/line": { name: "line", owner, address: a.slice(2) },
    });
    const feed = await loadActivity(signal());
    expect(feed.issues).toEqual([]);
    expect(feed.items).toHaveLength(2);
    const works = discover([], feed.items, true, feed.demo);
    expect(works).toHaveLength(1);
    expect(works[0]).toMatchObject({
      account: { role: "PT owner", identity: owner },
      item: { kind: "contract", creator: b, creatorRole: "deployer", href: contractHref(31337, a) },
      pt: {
        kind: "pt",
        address: a,
        tx,
        ptNamespace: "eip155",
        href: "/studio?network_kind=connector&network_id=line",
      },
    });
  });

  it("keeps PT entries without a trusted address and never guesses a deployed contract from owner or transaction", async () => {
    for (const address of [undefined, "0x0", "0x" + "0".repeat(40), "not-an-address"]) {
      responses({
        "/dcn/config": { ...demo, demo: false },
        "/dcn/deployments": { items: [{ address: owner, owner, tx_hash: tx }] },
        ["/dcn/deployments/" + owner]: { address: owner, owner, tx_hash: tx },
        "/dcn/creations": { items: [] },
        "/chain/feed": { items: [connector] },
        "/chain/connector/line": { name: "line", owner, address, condition_name: "gate" },
      });
      const feed = await loadActivity(signal());
      const works = discover([], feed.items, true, feed.demo);
      expect(works).toHaveLength(2);
      expect(works[0].account).toMatchObject({ role: "Deployer", identity: owner });
      expect(works[1].pt?.address).toBeUndefined();
      expect(works[1].links[0].name).toBe("gate");
    }
  });

  it("does not mistake a local projector record for a chain deployment", async () => {
    responses({
      "/dcn/config": { ...demo, demo: false },
      "/dcn/deployments": { items: [] },
      "/dcn/creations": { items: [{ address: a, creator: b, tx_hash: tx }] },
      "/chain/feed": {
        items: [
          { ...connector, feed_id: "local:31337:connector_added:line" },
          { ...connector, feed_id: "eip155:31337:1:connector_added:line" },
        ],
      },
      "/chain/connector/line": { name: "line", owner, address: a },
    });
    const feed = await loadActivity(signal());
    const works = discover([], feed.items, true, feed.demo);
    expect(works).toHaveLength(2);
    expect(works[1].pt?.ptNamespace).toBe("local");
  });
  it("does not match another network's creation page or deployment row to a PT", async () => {
    const record = { address: a, creator: b, tx_hash: tx };
    responses({
      "/dcn/config": { ...demo, demo: false },
      "/dcn/deployments": { items: [{ ...record, chain_id: 1 }] },
      "/dcn/creations": { chain_id: 2, items: [record] },
      "/chain/feed": { items: [connector] },
      "/chain/connector/line": { name: "line", owner, address: a },
    });
    const feed = await loadActivity(signal());
    expect(feed.issues).toEqual(["Skipped contract data from a different network."]);
    expect(feed.items).toMatchObject([{ kind: "pt", address: a }]);
  });

  it("only requests one scoped Sepolia snapshot and distinguishes a nested deployment from its author", async () => {
    const target = "/dcn/sepolia/" + SEPOLIA_CANON;
    const get = responses({ "/dcn/config": live, [target]: snapshot });
    const feed = await loadActivity(signal());
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      "/dcn/config",
      target + "?chain_id=11155111",
    ]);
    expect(feed.issues).toEqual([]);
    expect(feed.items).toMatchObject([
      {
        name: "Canon",
        description: "Afterimage II",
        verified: true,
        creator: owner,
        creatorRole: "deployer",
        links: [{ address: b, name: "Melody", role: "source()", href: contractHref(11155111, b) }],
      },
      {
        name: "Melody",
        description: "Afterimage I",
        verified: false,
        creator: SEPOLIA_CANON,
        creatorRole: "deployer",
        block: 80,
        tx,
      },
    ]);
  });

  it("does not attribute a related contract without creation evidence or reuse partial source titles", async () => {
    responses({
      "/dcn/config": live,
      ["/dcn/sepolia/" + a]: {
        ...snapshot,
        address: a,
        entry: { ...snapshot.entry, address: a },
        source: { ...snapshot.source, status: "partial" },
        execution: undefined,
      },
    });
    const feed = await loadActivity(signal(), a);
    expect(feed.items[0]).toMatchObject({ address: a, verified: false, description: "" });
    expect(feed.items[1].creator).toBeUndefined();
    expect(feed.items[1].block).toBeUndefined();
  });

  it("limits the number of row lookups even when an upstream ignores the requested limit", async () => {
    const get = responses({
      "/dcn/config": demo,
      "/dcn/deployments": {
        items: Array.from({ length: 50 }, (_, i) => ({
          address: "0x" + (i + 1).toString(16).padStart(40, "0"),
        })),
      },
      "/chain/feed": {
        items: Array.from({ length: 50 }, (_, i) => ({
          ...connector,
          payload: { ...connector.payload, name: "item" + i },
        })),
      },
    });
    const feed = await loadActivity(signal());
    expect(feed.items).toHaveLength(16);
    expect(get).toHaveBeenCalledTimes(20);
  });

  it("rejects mismatched snapshots and unsanitized address paths, and honors cancellation", async () => {
    const get = responses({ "/dcn/config": live, ["/dcn/sepolia/" + a]: snapshot });
    expect((await loadActivity(signal(), a)).items).toEqual([]);
    expect((await loadActivity(signal(), "../other")).items).toEqual([]);
    const controller = new AbortController();
    controller.abort();
    await expect(loadActivity(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(get).toHaveBeenCalledTimes(3);
  });
});
