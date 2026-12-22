import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActivityItem } from "../src/lib/discovery/activity";
import { accountsFor, discover, matches, readList, toggleList } from "../src/lib/discovery/network";
import { TONE_WORLD } from "../src/lib/worlds/registry";

const account = "0x" + "cd".repeat(20);
const evm: ActivityItem = {
  id: "a",
  name: "A",
  kind: "contract",
  type: "contract",
  creator: account,
  creatorRole: "deployer",
  chainId: 31337,
  href: "/explore?address=" + account,
  verified: false,
  links: [],
  methods: [],
  description: "",
};
const pt: ActivityItem = {
  ...evm,
  id: "c",
  name: "C",
  kind: "pt",
  type: "transformation",
  creatorRole: "owner",
  href: "/studio",
};
const deployment = {
  address: "0x" + "ef".repeat(20),
  tx: "0x" + "aa".repeat(32),
};
afterEach(() => vi.unstubAllGlobals());
describe("social discovery", () => {
  it("interleaves the most connected item and keeps the demo account roles distinct", () => {
    const b = {
      ...evm,
      id: "b",
      name: "B",
      methods: ["preview(uint256)"],
      links: [{ name: "Prism", role: "timbre", href: evm.href }],
    };
    const works = discover([TONE_WORLD], [evm, b, pt], true);
    expect(works.map((w) => w.name)).toEqual(["Tone World", "B", "C", "A"]);
    expect(works.map((w) => w.kind)).toEqual(["worlds", "contract", "contract", "contract"]);
    expect(works[2]).toMatchObject({ id: pt.id, href: pt.href, item: pt, pt });
    expect(matches(works[1], "PRISM    preview TIMBRE")).toBe(true);
    expect(matches(works[1], "PRISM midi")).toBe(false);
    const accounts = accountsFor(works);
    expect(accounts).toHaveLength(3);
    expect(accounts[0].role).toBe("Deployer");
    expect(accounts[0].total).toBe(2);
    expect(works[1].account?.id).not.toBe(works[2].account?.id);
  });
  it("shows a verified shared deployment once, with owner attribution and both views", () => {
    const registry = "0x" + "ab".repeat(20);
    const shared = {
      name: "tuning",
      href: "/studio?network_kind=connector&network_id=tuning",
      role: "connector",
    };
    const inspected = {
      ...evm,
      ...deployment,
      creator: registry,
      name: "FactoryOutput",
      description: "Study",
      methods: ["transform(uint32)"],
      links: [shared, { name: "Source", role: "clock", href: "/explore?address=" + account }],
    };
    const operation = {
      ...pt,
      address: deployment.address.toUpperCase(),
      tx: deployment.tx.toUpperCase(),
      name: "render",
      links: [
        shared,
        {
          name: "tempo",
          role: "condition",
          href: "/studio?network_kind=condition&network_id=tempo",
        },
      ],
    };
    const works = discover([], [operation, inspected], true, false);
    expect(works).toHaveLength(1);
    expect(works[0]).toMatchObject({
      id: inspected.id,
      kind: "contract",
      item: inspected,
      pt: operation,
      href: inspected.href,
      account: { role: "PT owner", identity: account },
      name: "render",
      detail: "Study",
    });
    expect(works[0].links.map((l) => l.name)).toEqual(["tuning", "tempo", "Source"]);
    expect(
      matches(
        works[0],
        "PT render FactoryOutput study transform clock tempo " + registry + " " + account,
      ),
    ).toBe(true);
    expect(accountsFor(works)).toHaveLength(1);
  });
  it("never joins isolated demo chains, even if they reuse address, chain and transaction", () => {
    const pair = [
      { ...evm, ...deployment },
      { ...pt, ...deployment },
    ];
    expect(discover([], pair, true)).toHaveLength(2);
    expect(discover([], pair, true, true)).toHaveLength(2);
    expect(discover([], pair, true, false)).toHaveLength(1);
  });
  it("does not infer deployment identity from a name, owner, transaction or address alone", () => {
    const other: Partial<ActivityItem>[] = [
      { chainId: 1 },
      { address: account },
      { tx: "0x" + "cd".repeat(32) },
      { address: undefined },
      { tx: undefined },
      { ptNamespace: "local" },
      { ptNamespace: "unknown" },
    ];
    for (const fields of other) {
      const works = discover(
        [],
        [
          { ...evm, ...deployment },
          { ...pt, name: evm.name, ...deployment, ...fields },
        ],
        true,
        false,
      );
      expect(works).toHaveLength(2);
      expect(works[0].pt).toBeUndefined();
      expect(works[1].pt?.href).toBe(pt.href);
    }
    for (const bad of [
      { address: "0x0" },
      { address: "0x" + "0".repeat(40) },
      { tx: "0x" + "0".repeat(64) },
      { tx: "bad" },
      { chainId: 0 },
    ]) {
      const pair = [
        { ...evm, ...deployment, ...bad },
        { ...pt, ...deployment, ...bad },
      ];
      expect(discover([], pair, true, false)).toHaveLength(2);
    }
  });
  it("retains the deploying account when no PT owner was supplied", () => {
    const [work] = discover(
      [],
      [
        { ...evm, ...deployment },
        { ...pt, ...deployment, creator: undefined },
      ],
      true,
      false,
    );
    expect(work.account).toMatchObject({ role: "Deployer", identity: account });
  });
  it("does not label a remote world as a local publisher or build links to PT on a read-only network", () => {
    const [work] = discover(
      [
        {
          ...TONE_WORLD,
          source: "backend",
          id: "w&score=1",
          acceptedConnectorSets: [{ connectors: ["a"], optionalConnectors: [] }],
        },
      ],
      [],
      false,
    );
    expect(work.account).toBeUndefined();
    expect(work.href).toContain("?world=w%26score%3D1");
    expect(work.links).toHaveLength(0);
  });
  it("ignores malformed browser records and reads fresh changes between tabs", () => {
    let value = "invalid";
    vi.stubGlobal("localStorage", {
      getItem: () => value,
      setItem: (_: string, s: string) => {
        value = s;
      },
    });
    expect(readList("feed")).toEqual([]);
    expect(toggleList("feed", "abc")).toEqual(["abc"]);
    value = JSON.stringify(["abc", 3, "abc", "def", null]);
    expect(toggleList("feed", "abc")).toEqual(["def"]);
    expect(readList("feed")).toEqual(["def"]);
  });
});
