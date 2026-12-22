export const maxBlocks = 64;
export const pageSize = 50;
export type Direction = "in" | "out";
export type Search = {
  address: string;
  direction: Direction;
  from_block: number;
  to_block: number;
};

export function blockNumber(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") return;
  if (!/^(0|[1-9]\d*)$/.test(String(value))) return;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : undefined;
}

export function search(input: Record<string, unknown>): Search | undefined {
  const { address, direction, height } = input;
  if (typeof address !== "string" || !/^0x[0-9a-f]{40}$/i.test(address)) return;
  if (direction !== "in" && direction !== "out") return;
  if (height !== undefined && ("from_block" in input || "to_block" in input)) return;
  const first = blockNumber(height === undefined ? input.from_block : height);
  const last = blockNumber(height === undefined ? input.to_block : height);
  if (first === undefined || last === undefined || last < first || last - first >= maxBlocks)
    return;
  return { address: address.toLowerCase(), direction, from_block: first, to_block: last };
}

export function evidenceLocation(range: Search) {
  return new URLSearchParams({
    chain: "1",
    tab: "connections",
    address: range.address,
    direction: range.direction,
    from_block: String(range.from_block),
    to_block: String(range.to_block),
  }).toString();
}
