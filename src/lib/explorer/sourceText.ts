import type { Snapshot, Source } from "./model";

const keywords = new Set(
  "pragma solidity import from as contract library interface abstract is function constructor returns return public external internal private view pure payable override virtual constant immutable storage memory calldata event indexed emit error modifier mapping using for if else while do continue break new delete try catch throw revert require assert unchecked assembly struct enum anonymous receive fallback type global".split(
    " ",
  ),
);
const primitive = /^(?:u?int\d*|bytes\d*|u?fixed\d*x?\d*|bool|string|address|byte)$/;

type Part = { text: string; kind: string };
export type Row = { number: number; parts: Part[] };

export function renderRows(lines: string[], indices: number[]): Row[] {
  const rows: Row[] = [];
  let inComment = false;
  const pattern =
    /\/\/.*|\/\*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:0x[\da-fA-F_]+|[\d_]+(?:\.[\d_]+)?(?:e[+-]?\d+)?)\b|[A-Za-z_$][\w$]*/g;
  // Scan comments in context across pagination and filtered-out lines. Do not
  // create a DOM node per token for very long lines or minified contracts.
  let visible = 0,
    budget = 15000;
  for (let n = 0; n <= indices[indices.length - 1]; n++) {
    const line = lines[n];
    const show = n === indices[visible];
    const highlight = show && line.length <= 4096 && budget > 0;
    const parts: Part[] = [];
    const push = (text: string, kind = "") => {
      if (!highlight || !text) return;
      const prev = parts.at(-1);
      if (!kind && prev?.kind === "") prev.text += text;
      else parts.push({ text, kind });
    };
    let i = 0;
    if (highlight || inComment || line.includes("/*")) {
      while (i < line.length) {
        if (inComment) {
          const end = line.indexOf("*/", i);
          const next = end < 0 ? line.length : end + 2;
          push(line.slice(i, next), "comment");
          inComment = end < 0;
          i = next;
          continue;
        }
        pattern.lastIndex = i;
        const m = pattern.exec(line);
        if (!m) {
          push(line.slice(i));
          break;
        }
        push(line.slice(i, m.index));
        const word = m[0];
        i = pattern.lastIndex;
        if (word === "/*") inComment = true;
        const kind = word.startsWith("/")
          ? "comment"
          : word[0] === '"' || word[0] === "'"
            ? "str"
            : /^\d/.test(word) || word === "true" || word === "false"
              ? "value"
              : keywords.has(word)
                ? "kw"
                : primitive.test(word) || /^[A-Z]/.test(word)
                  ? "type"
                  : /^\s*\(/.test(line.slice(i))
                    ? "fn"
                    : "";
        push(word, kind);
      }
    }
    if (!show) continue;
    budget -= parts.length;
    rows.push({ number: n + 1, parts: highlight ? parts : [{ text: line, kind: "" }] });
    visible++;
  }
  return rows;
}

function declaration(line: string) {
  return /^\s*(?:abstract\s+)?(?:contract|interface|library)\s+([\w$]+)/.exec(line)?.[1];
}

export function mainFile(source?: Source) {
  const files = source?.files || [];
  const name = source?.contractName;
  if (name) {
    const named = files.find((f) => f.path.split("/").pop() === name + ".sol");
    if (named) return named;
    const match = files.find((f) => f.content.split("\n").some((l) => declaration(l) === name));
    if (match) return match;
  }
  return files[0];
}

function bareName(term: string) {
  return term.split("(")[0].trim().split(".").at(-1) || "";
}

export function sourceFocus(lines: string[], name?: string, term = "", snapshot?: Snapshot) {
  const root = name ? lines.findIndex((l) => declaration(l) === name) : -1;
  const first = Math.max(0, root);
  const target = bareName(term);
  const outgoing =
    snapshot?.sent?.items.map((f) => bareName(f.frame.method || "")).filter(Boolean) || [];
  const getters =
    snapshot?.discovery?.findings
      .filter((f) => f.source === "getter" && f.contract !== false)
      .map((f) => bareName(f.evidence)) || [];
  const receivers = new Set([...getters, ...(snapshot?.outgoing?.edges.map((e) => e.role) || [])]);
  let best = -1,
    score = 0;
  for (let i = first; i < lines.length; i++) {
    const text = lines[i].trim();
    if (root >= 0 && i !== first && declaration(text)) break;
    // Bound the heuristic on long generated lines. The editor keeps the raw text.
    if (!text || text.length > 4096 || /^(\/\/|\/\*|\*)/.test(text)) continue;
    const def = /^function\s+([\w$]+)/.exec(text)?.[1];
    let rank = 0;
    if (def === target && target) return i;
    if (target && text.includes(target)) rank = 6;
    if (!target && snapshot && def) rank = 1;
    for (const m of text.matchAll(/(?<![\w$])([\w$]+)\s*\.\s*([\w$]+)\s*\(/g)) {
      const [, object, method] = m;
      if (target) {
        if (target === method || target === object) return i;
      } else if (snapshot) {
        if (outgoing.includes(method)) return i;
        if (receivers.has(object)) rank = Math.max(rank, 5);
        else if (
          /^[a-z]/.test(object) &&
          !["abi", "bytes", "string", "msg", "block", "tx"].includes(object)
        )
          rank = Math.max(rank, 3);
      }
    }
    if (rank > score) {
      score = rank;
      best = i;
    }
  }
  return best >= 0 ? best : root;
}
