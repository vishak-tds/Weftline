import { fmtDay, isDay } from "@/engine/dates";
import { fmtQty, type Milli } from "@/engine/num";
import { must, newId, rule, type Ctx, type R, type T } from "../core";
import { OWN, balId, linkPkgs } from "../ledgers/stock";
import type { Pkg } from "../schema";

/** Where a package sits. Packages are labels on stock: their open quantities never exceed the balance. */
export interface Place {
  itemId: string;
  lotId: string;
  locationId: string;
  ownerId?: string;
}
export const PKG_NAME: Record<Pkg["kind"], string> = { bale: "Bale", mix: "Laydown", bag: "Cone bag", pallet: "Cone pallet", set: "Warp set", beam: "Beam", roll: "Roll", batch: "Dye batch", bundle: "Bundle", carton: "Carton", drum: "Drum", box: "Box" };
export const PKG_PREFIX: Record<Pkg["kind"], string> = { bale: "BL", mix: "MX", bag: "BG", pallet: "PL", set: "WS", beam: "BM", roll: "RL", batch: "BT", bundle: "BN", carton: "CN", drum: "DR", box: "BX" };

/** "BL000123": the letters say what it is, so a torn label can still be read. */
export function pkgCode(tx: T, kind: Pkg["kind"]): string {
  const key = `pkg.${kind}`;
  let n = tx.get("counters", key)?.n ?? 0;
  let code = "";
  // Imported packages keep their own codes, so the next free one is found.
  do code = `${PKG_PREFIX[kind]}${String(++n).padStart(6, "0")}`;
  while (tx.by("pkgs", "code", code).length > 0);
  tx.put("counters", { id: key, n });
  return code;
}

/** Open packages at a place, oldest code first. */
export function pkgsAt(r: R, p: Place): Pkg[] {
  const owner = p.ownerId ?? OWN;
  return r
    .by("pkgs", "lot", p.lotId)
    .filter((k) => k.itemId === p.itemId && k.locationId === p.locationId && k.ownerId === owner && k.status === "open")
    .sort((a, b) => (a.code < b.code ? -1 : 1));
}
export const balanceAt = (r: R, p: Place): Milli => r.get("stockBals", balId({ ...p, ownerId: p.ownerId ?? OWN }))?.qty ?? 0;
/** Stock at a place that carries no label. */
export const looseAt = (r: R, p: Place): Milli => balanceAt(r, p) - pkgsAt(r, p).reduce((a, k) => a + k.qty, 0);

/** Labels stock that is already in the ledger at this place. */
export function makePkg(tx: T, ctx: Ctx, p: Place, kind: Pkg["kind"], qty: Milli, attrs: Pkg["attrs"] = {}, code?: string): Pkg {
  rule(qty > 0, "A package needs a quantity.");
  const c = (code ?? pkgCode(tx, kind)).toUpperCase();
  rule(!tx.by("pkgs", "code", c).some((k) => k.tenantId === ctx.tenantId), `Package ${c} already exists.`);
  return tx.insert("pkgs", { id: newId(tx, "pkg"), tenantId: ctx.tenantId, kind, code: c, itemId: p.itemId, lotId: p.lotId, locationId: p.locationId, ownerId: p.ownerId ?? OWN, qty, status: "open", attrs });
}

export interface Draw {
  pkgId: string;
  qty: Milli;
}
/**
 * Takes a quantity from the packages at a place. Call it before the ledger movement.
 * Chosen packages go first; otherwise loose stock goes first, then the oldest package. A part-taken
 * package keeps the rest. `moveTo` carries the packages to another location instead of using them up.
 */
export function drawPkgs(tx: T, ctx: Ctx, p: Place, qty: Milli, opts: { pkgIds?: string[]; moveTo?: string; status?: Pkg["status"] } = {}): Draw[] {
  const here = pkgsAt(tx, p);
  const loose = looseAt(tx, p);
  const picked = opts.pkgIds?.length ? opts.pkgIds.map((id) => here.find((k) => k.id === id) ?? badPkg(tx, id)) : [];
  let left = qty;
  const out: Draw[] = [];
  const take = (k: Pkg, n: Milli) => {
    out.push(move(tx, ctx, k, n, opts));
    left -= n;
  };
  for (const k of picked) {
    rule(left > 0, `The chosen packages hold more than ${fmtQty(qty, 2)}.`, "pkgIds");
    take(k, Math.min(k.qty, left));
  }
  left = Math.max(0, left - Math.max(0, loose));
  for (const k of here) {
    if (left <= 0) break;
    if (picked.some((x) => x.id === k.id)) continue;
    take(k, Math.min(k.qty, left));
  }
  rule(left === 0, "The packages here do not hold that much.");
  return out;
}
function badPkg(tx: T, id: string): never {
  const k = tx.get("pkgs", id);
  rule(false, `${k?.code ?? "That package"} is not at this place any more.`, "pkgIds");
}
function move(tx: T, ctx: Ctx, k: Pkg, n: Milli, opts: { moveTo?: string; status?: Pkg["status"] }): Draw {
  if (n === k.qty) {
    tx.update("pkgs", k.id, opts.moveTo ? { locationId: opts.moveTo } : { status: opts.status ?? "used" });
    return { pkgId: k.id, qty: n };
  }
  tx.update("pkgs", k.id, { qty: k.qty - n });
  if (!opts.moveTo) return { pkgId: k.id, qty: n };
  const part = makePkg(tx, ctx, { itemId: k.itemId, lotId: k.lotId, locationId: opts.moveTo, ownerId: k.ownerId }, k.kind, n, { ...k.attrs, splitFrom: k.code });
  linkPkgs(tx, ctx, k.id, part.id, n);
  return { pkgId: part.id, qty: n };
}

/** A package by the code printed on its label. */
export function findPkg(r: R, tenantId: string, code: string): Pkg | undefined {
  return r.by("pkgs", "code", code.trim().toUpperCase()).find((k) => k.tenantId === tenantId);
}

/* ---------- trace ---------- */
export const STAGES = ["Bales", "Laydowns", "Yarn", "Beams", "Grey rolls", "Dye batches", "Finished rolls", "Cut bundles", "Cartons", "Other"] as const;
export type Stage = (typeof STAGES)[number];
export function stageOf(r: R, k: Pkg): Stage {
  switch (k.kind) {
    case "bale":
      return "Bales";
    case "mix":
      return "Laydowns";
    case "bag":
    case "pallet":
      return "Yarn";
    case "set":
    case "beam":
      return "Beams";
    case "roll":
      return r.get("items", k.itemId)?.kind === "finished" ? "Finished rolls" : "Grey rolls";
    case "batch":
      return "Dye batches";
    case "bundle":
      return "Cut bundles";
    case "carton":
      return "Cartons";
    default:
      return "Other";
  }
}
export interface TraceLink {
  from: string;
  to: string;
  qty: Milli;
}
/** Everything before and after a package, with the links between them. */
export function traceGraph(r: R, pkgId: string): { pkgs: Pkg[]; links: TraceLink[] } {
  const ids = new Set([pkgId]);
  const links = new Map<string, TraceLink>();
  for (const back of [true, false]) {
    let edge = [pkgId];
    const seen = new Set(edge);
    while (edge.length) {
      const next: string[] = [];
      for (const id of edge) {
        for (const l of back ? r.by("pkgLinks", "to", id) : r.by("pkgLinks", "from", id)) {
          links.set(l.id, { from: l.fromId, to: l.toId, qty: l.qty });
          const other = back ? l.fromId : l.toId;
          ids.add(other);
          if (!seen.has(other)) {
            seen.add(other);
            next.push(other);
          }
        }
      }
      edge = next;
    }
  }
  return { pkgs: [...ids].map((id) => must(r, "pkgs", id)), links: [...links.values()] };
}

/* ---------- details on a lot or package ---------- */
const ATTR_NAME: Record<string, string> = {
  staple: "Staple, mm",
  mic: "Micronaire",
  strength: "Strength, g/tex",
  trash: "Trash, %",
  moisture: "Moisture, %",
  count: "Count, Ne",
  csp: "Count strength product",
  uster: "Unevenness",
  width: "Width, in",
  gsm: "Weight, g/m²",
  deltaE: "Colour difference ΔE",
  shrinkWarp: "Warp shrinkage",
  shrinkWeft: "Weft shrinkage",
  splitFrom: "Split from",
  grn: "Goods receipt",
};
/** Details in words a label or a screen can show. */
export const attrFacts = (attrs: Record<string, string | number>): [string, string][] => Object.entries(attrs).map(([k, v]) => [ATTR_NAME[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/([A-Z])/g, " $1").toLowerCase(), isDay(String(v)) ? fmtDay(String(v)) : String(v)]);
