import { describe, expect, it } from "vitest";
import { mainFile, renderRows, sourceFocus } from "../src/lib/explorer/sourceText";

describe("Explorer source navigation", () => {
  const lines = [
    "contract Instrument {",
    "  function play() public {}",
    "}",
    "contract Canon {",
    "  // instrument.play()",
    "  function perform() public {",
    "    instrument.play();",
    "  }",
    "}",
    "contract Unrelated { function perform() public {} }",
  ];
  it("finds the declaring file when a source unit holds multiple contracts", () => {
    const file = mainFile({
      contractName: "Canon",
      match: "exact_match",
      compiler: "test",
      status: "verified",
      provider: "Local",
      abi: [],
      url: "",
      message: "",
      files: [
        { path: "Clock.sol", content: "contract Clock {}" },
        { path: "src/Score.sol", content: lines.join("\n") },
      ],
    });
    expect(file?.path).toBe("src/Score.sol");
  });
  it("locates a call in the selected contract instead of its definition or a comment", () => {
    expect(sourceFocus(lines, "Canon", "play()")).toBe(6);
    expect(sourceFocus(lines, "Canon", "perform()")).toBe(5);
    expect(sourceFocus(lines, "Instrument", "play()")).toBe(1);
  });
  it("preserves line numbers, source and comment state through a search", () => {
    const code = ["/* start", "function play();", "*/", 'string s = "<script>";', "x".repeat(9000)];
    const rows = renderRows(code, [1, 3, 4]);
    expect(rows.map((r) => r.number)).toEqual([2, 4, 5]);
    expect(rows[0].parts[0].kind).toBe("comment");
    expect(rows.map((r) => r.parts.map((p) => p.text).join(""))).toEqual([
      code[1],
      code[3],
      code[4],
    ]);
    expect(rows.at(-1)?.parts).toHaveLength(1);
    expect(renderRows(code, [])).toEqual([]);
  });
});
