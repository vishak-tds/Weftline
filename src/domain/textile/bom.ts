import { milli, mulDiv, type BasisPoints, type Milli } from "@/engine/num";
import type { Dept } from "@/config/modules";
import type { R } from "../core";
import { lineAmount } from "../money";
import * as calc from "./calc";
import type { Item } from "../schema";

/** What one step down needs, and why. */
export interface Need {
  itemId: string;
  qty: Milli;
  why: string;
}

/** Allowances for loss on the way: process loss on cloth, yarn waste in weaving and knitting. */
export const EXTRA_BP = { processing: 300, weaving: 400, knitting: 200 };
const plus = (q: Milli, bp: BasisPoints): Milli => mulDiv(q, 10_000 + bp, 10_000);

/** The latest tech pack released for a style. */
export const issuedPack = (r: R, itemId: string) =>
  r
    .by("techPacks", "item", itemId)
    .filter((t) => t.status === "issued")
    .sort((a, b) => b.version - a.version)[0];

const byCode = (r: R, tenantId: string, code: unknown): Item | undefined => r.all("items").find((i) => i.tenantId === tenantId && i.code === code);
const yarnFor = (r: R, tenantId: string, ne: number, use: string): Item | undefined =>
  r.by("items", "kind", "yarn").find((y) => y.tenantId === tenantId && y.active && Number(y.attrs.ne) === ne && y.attrs.use === use);

/** A blend such as "60% MCU-5, 40% S-6" read as cotton items and shares in basis points. */
export function blendOf(r: R, tenantId: string, blend: string): { itemId: string; bp: BasisPoints }[] {
  const fibres = r.all("items").filter((i) => i.tenantId === tenantId && i.kind === "cotton");
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  return blend
    .split(",")
    .map((part) => /(\d+)%\s*(.+)/.exec(part.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => {
      const name = key(m[2]!);
      const hit = fibres.find((f) => key(f.code.replace(/^(CT|FB)-/, "")) === name) ?? fibres.find((f) => key(f.name).includes(name) || name.includes(key(f.code.replace(/^(CT|FB)-/, ""))));
      return { itemId: hit?.id ?? "", bp: Number(m[1]) * 100 };
    })
    .filter((x) => x.itemId);
}

/**
 * The next step down for one item: cloth and trims for a garment, grey for finished cloth, yarn for grey, the
 * mixing for spun yarn and cotton for a mixing. Bought items have nothing below them.
 */
export function nextLevel(r: R, tenantId: string, item: Item, qty: Milli, opts: { spin?: boolean } = {}): Need[] {
  const out: Need[] = [];
  const add = (it: Item | undefined, q: Milli, why: string) => {
    if (it && q > 0) out.push({ itemId: it.id, qty: q, why });
  };
  const n = (k: string) => Number(item.attrs[k] ?? 0);
  if (item.kind === "garment") {
    const pack = issuedPack(r, item.id);
    if (pack) for (const b of pack.bom) add(r.get("items", b.itemId), plus(lineAmount(qty, b.perPc), b.wastageBp), `Tech pack, version ${pack.version}`);
    else add(byCode(r, tenantId, item.attrs.fabricCode), lineAmount(qty, milli(n("consumption"))), "Style consumption");
  } else if (item.kind === "finished") {
    add(byCode(r, tenantId, item.attrs.greyCode), plus(qty, EXTRA_BP.processing), "Order plus 3% process loss");
  } else if (item.kind === "grey") {
    if (n("epi") > 0) {
      const s = { warpNe: n("warpNe"), weftNe: n("weftNe"), epi: n("epi"), ppi: n("ppi"), widthIn: n("widthIn"), warpCrimp: n("warpCrimp"), weftCrimp: n("weftCrimp") };
      add(yarnFor(r, tenantId, s.warpNe, "Warp"), plus(Math.round((qty * calc.warpGramsPerMetre(s)) / 1000), EXTRA_BP.weaving), "Warp weight plus 4% waste");
      add(yarnFor(r, tenantId, s.weftNe, "Weft"), plus(Math.round((qty * calc.weftGramsPerMetre(s)) / 1000), EXTRA_BP.weaving), "Weft weight plus 4% waste");
    } else {
      add(yarnFor(r, tenantId, n("weftNe"), "Knitting"), plus(qty, EXTRA_BP.knitting), "Order weight plus 2% waste");
    }
  } else if (opts.spin && item.kind === "yarn" && item.attrs.mixing) {
    const mix = byCode(r, tenantId, item.attrs.mixing);
    const real = Number(mix?.attrs.realisation ?? 0);
    if (mix && real > 0) add(mix, Math.round((qty * 100) / real), `Yarn at ${real}% realisation`);
  } else if (opts.spin && item.kind === "mixing") {
    for (const b of blendOf(r, tenantId, String(item.attrs.blend ?? ""))) add(r.get("items", b.itemId), mulDiv(qty, b.bp, 10_000), `${b.bp / 100}% of the mixing`);
  }
  return out;
}

/** The department that makes an item, or "" when it is bought. */
export function makerOf(item: Item): Dept | "" {
  if (item.kind === "garment") return "garments";
  if (item.kind === "finished") return "processing";
  if (item.kind === "grey") return Number(item.attrs.epi ?? 0) > 0 ? "weaving" : "knitting";
  if (item.kind === "yarn") return item.attrs.mixing ? "spinning" : "";
  if (item.kind === "mixing") return "spinning";
  return "";
}

export interface BomNode {
  itemId: string;
  qty: Milli;
  why: string;
  level: number;
  maker: Dept | "";
  /** Taken from stock instead of being made or bought, when the explosion was netted. */
  fromStock: Milli;
  children: BomNode[];
}
/**
 * Every level down from one item. With `take`, each level first draws what it can from stock and only the rest is
 * exploded further, so the tree says what must still be made or bought.
 */
export function explode(r: R, tenantId: string, item: Item, qty: Milli, opts: { take?: (itemId: string, qty: Milli) => Milli; why?: string } = {}, level = 0): BomNode {
  const fromStock = opts.take ? Math.min(qty, Math.max(0, opts.take(item.id, qty))) : 0;
  const rest = qty - fromStock;
  const maker = makerOf(item);
  const children =
    rest > 0 && level < 8
      ? nextLevel(r, tenantId, item, rest, { spin: true }).flatMap((nd) => {
          const it = r.get("items", nd.itemId);
          return it ? [explode(r, tenantId, it, nd.qty, { take: opts.take, why: nd.why }, level + 1)] : [];
        })
      : [];
  return { itemId: item.id, qty, why: opts.why ?? "", level, maker, fromStock, children };
}
/** The tree as a flat list, parents first. */
export const flatten = (n: BomNode): BomNode[] => [n, ...n.children.flatMap(flatten)];
