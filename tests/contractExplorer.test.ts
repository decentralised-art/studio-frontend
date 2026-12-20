import { describe, expect, it } from "vitest";
import {
  abiFor,
  compose,
  eventLinks,
  mergeRows,
  parameter,
  parseAbi,
  signature,
  transactions,
  type EventItem,
  type Member,
  type Snapshot,
  type Trace,
} from "../src/lib/explorer/model";
const a = "0x" + "ab".repeat(20),
  b = "0x" + "cd".repeat(20);
const preview: Member = {
  type: "function",
  name: "preview",
  stateMutability: "view",
  inputs: [{ type: "uint256" }],
  outputs: [{ type: "uint8" }],
};
const s: Snapshot = {
  address: a,
  entry: { address: a, code_hash: "0x00", abi: [preview] },
  issues: [],
  source: {
    provider: "Local",
    abi: [preview],
    status: "verified",
    match: "exact_match",
    contractName: "Test",
    compiler: "test",
    files: [{ path: "test.sol", content: "// secret source text" }],
    message: "",
    url: "",
  },
};
const item: EventItem = {
  tx_hash: "0x01",
  block_hash: "0x02",
  block_number: 9,
  tx_index: 2,
  frame: { path: [0], op: "CALL", success: true, reverted: false, from: a, to: b },
};
describe("DCN explorer", () => {
  it("encodes nested tuple arrays as canonical signatures", () => {
    expect(
      signature({
        name: "set",
        type: "function",
        inputs: [{ type: "tuple[]", components: [{ type: "uint256" }, { type: "address[]" }] }],
      }),
    ).toBe("set((uint256,address[])[])");
  });
  it("preserves values above Number.MAX_SAFE_INTEGER", () => {
    const n = "123456789012345678901234567890";
    expect(parameter({ type: "uint256" }, n)).toBe(n);
    expect(parameter({ type: "uint256[]" }, JSON.stringify([n]))).toEqual([n]);
    expect(() => parameter({ type: "uint256[]" }, "[" + n + "]")).toThrow();
  });
  it("distinguishes false from an empty argument and validates addresses", () => {
    expect(parameter({ type: "bool" }, "false")).toBe(false);
    expect(parameter({ type: "string" }, "")).toBe("");
    expect(() => parameter({ type: "bool" }, "")).toThrow();
    expect(() => parameter({ type: "address" }, "x")).toThrow();
  });
  it("checks custom tuple ABIs before use", () => {
    expect(parseAbi(JSON.stringify([preview]))).toEqual([preview]);
    expect(() =>
      parseAbi('[{"type":"function","name":"x","inputs":[{"type":"tuple","components":1}]}]'),
    ).toThrow();
  });
  it("merges the catalogue with indexed creations by normalized address", () => {
    expect(
      mergeRows([{ address: a, name: "Test" }], [{ address: a.toUpperCase(), creator: b }]),
    ).toEqual([{ address: a, name: "Test", creator: b }]);
  });
  it("keeps a failed call visible in activity but excludes it from successful links", () => {
    const events = [
      { ...item, frame: { ...item.frame, reverted: true } },
      { ...item, frame: { ...item.frame, success: false } },
    ];
    expect(eventLinks(events)).toEqual([]);
    expect(transactions(events)).toHaveLength(1);
  });
  it("retains direction and ignores top-level transactions in the internal graph", () => {
    expect(
      eventLinks([item, item, { ...item, frame: { ...item.frame, op: "TX", from: b, to: a } }]),
    ).toEqual([{ from: a, to: b, label: "CALL" }]);
  });
  it("deduplicates transactions, preserving the root frame and latest block first", () => {
    const root = { ...item, frame: { ...item.frame, path: [], op: "TX" } };
    const later = { ...item, block_number: 10, tx_hash: "0x22" };
    expect(transactions([item, later, root])).toEqual([later, root]);
  });
  it("rejects a stale catalogue ABI without attaching a partial match", () => {
    const changed: Snapshot = {
      ...s,
      source: { ...s.source!, status: "partial" },
      discovery: {
        code_hash: "0x01",
        block_number: 10,
        findings: [],
        unresolved: [],
        truncated: false,
        dynamic_sites: [],
      },
    };
    expect(abiFor(changed)).toEqual([]);
    expect(abiFor({ ...changed, source: s.source })).toEqual([preview]);
  });
  it("exports the local handoff with deployment scope and a usable read example", () => {
    const result = compose(
      s,
      31337,
      null,
      [preview],
      false,
      undefined,
      true,
      false,
      "A piece for two voices",
      "http://127.0.0.1:5197/dcn",
    );
    expect(result.instructions).toContain("A piece for two voices");
    expect(result.instructions).not.toContain("secret source text");
    expect(result.metadata.read_template?.args).toEqual(["2"]);
    expect(result.metadata.local_readonly_api).toBe("http://127.0.0.1:5197/dcn");
    expect(result.metadata.address).toBe(a);
  });
  it("requires explicit source inclusion and labels custom interfaces", () => {
    const trace: Trace = {
      block_number: 9,
      block_hash: item.block_hash,
      frames: [item.frame],
      tx_hash: item.tx_hash,
    };
    const { metadata, instructions } = compose(s, 1, null, [preview], true, trace, false, true);
    expect(metadata.sampled_execution?.tx_hash).toBe(item.tx_hash);
    expect(metadata.source.files?.[0].content).toContain("secret source text");
    expect(metadata.abi_origin).toContain("user-supplied");
    expect(instructions).toContain("BEGIN UNTRUSTED CONTRACT DATA");
    expect(instructions).not.toContain("X-DCN-Contracts-Key");
  });
});
