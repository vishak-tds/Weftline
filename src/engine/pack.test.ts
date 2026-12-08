import { describe, expect, it } from "vitest";
import type { BaseRow } from "./db";
import { pack, unpack } from "./pack";

const rows = (x: unknown[]) => x as BaseRow[];
describe("packing the seed", () => {
  it("gives back exactly the same rows", () => {
    const data = {
      a: rows([
        { id: "1", tenantId: "t", qty: 5, tags: ["x"], gone: undefined },
        { id: "2", tenantId: "t", qty: 0, note: "", lines: [{ a: 1 }] },
        { id: "3", tenantId: "t", qty: null, note: "\u0002" },
      ]),
      empty: [],
      one: rows([{ id: "only", tenantId: "t" }]),
    };
    const back = unpack(JSON.parse(JSON.stringify(pack(data))));
    expect(back).toEqual(JSON.parse(JSON.stringify(data)));
    expect(Object.keys(back.a![1]!)).not.toContain("tags");
  });
  it("writes a column that never changes once", () => {
    const p = pack({ a: rows(Array.from({ length: 50 }, (_, n) => ({ id: `${n}`, tenantId: "t_nilvaya" }))) });
    expect(JSON.stringify(p).split("t_nilvaya").length - 1).toBe(1);
  });
});
