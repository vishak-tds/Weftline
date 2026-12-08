import type { BaseRow } from "./db";

/**
 * The seed file keeps each table by column: names are written once, and a column that never
 * changes is written once for the whole table. It is about half the size of plain rows.
 */
export interface Packed {
  same: Record<string, unknown>;
  cols: string[];
  rows: unknown[][];
}
/** Stands for "this row has no such field". */
const NONE = "\u0001";
const plain = (v: unknown): boolean => v === null || typeof v !== "object";

export function packTable(rows: BaseRow[]): Packed {
  const cols = new Set<string>();
  for (const row of rows) for (const k of Object.keys(row)) if ((row as unknown as Record<string, unknown>)[k] !== undefined) cols.add(k);
  const same: Record<string, unknown> = {};
  const vary: string[] = [];
  for (const c of cols) {
    const first = (rows[0] as unknown as Record<string, unknown>)[c];
    if (rows.length > 1 && first !== undefined && plain(first) && rows.every((r) => (r as unknown as Record<string, unknown>)[c] === first)) same[c] = first;
    else vary.push(c);
  }
  return {
    same,
    cols: vary,
    rows: rows.map((r) =>
      vary.map((c) => {
        const v = (r as unknown as Record<string, unknown>)[c];
        return v === undefined ? NONE : v;
      }),
    ),
  };
}
export function unpackTable(p: Packed): BaseRow[] {
  return p.rows.map((values) => {
    const row: Record<string, unknown> = { ...p.same };
    p.cols.forEach((c, n) => {
      if (values[n] !== NONE) row[c] = values[n];
    });
    return row as unknown as BaseRow;
  });
}
export const pack = (data: Record<string, BaseRow[]>): Record<string, Packed> => Object.fromEntries(Object.entries(data).map(([t, rows]) => [t, packTable(rows)]));
export const unpack = (data: Record<string, Packed>): Record<string, BaseRow[]> => Object.fromEntries(Object.entries(data).map(([t, p]) => [t, unpackTable(p)]));
