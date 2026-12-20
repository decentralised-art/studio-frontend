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
    expect(matches(works[1], "PRISM    preview TIMBRE")).toBe(true);
    expect(matches(works[1], "PRISM midi")).toBe(false);
    const accounts = accountsFor(works);
    expect(accounts).toHaveLength(3);
    expect(accounts[0].role).toBe("Deployer");
    expect(accounts[0].total).toBe(2);
    expect(works[1].account?.id).not.toBe(works[2].account?.id);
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
