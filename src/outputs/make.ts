import type { jsPDF } from "jspdf";
import { fmtDay, fmtTime } from "@/engine/dates";
import { fmtInt, fmtPct, fmtQty, fmtQu } from "@/engine/num";
import { must, type R } from "@/domain/core";
import { GRADE_LIMIT, GRADE_NAME } from "@/domain/production/inspect";
import { machineSpec } from "@/domain/production/machine";
import { limitsOf, outOf } from "@/domain/spinning/calc";
import { clothOf, countOf } from "@/domain/weaving/calc";
import { faultPoints, needleCount } from "@/domain/textile/calc";
import type { Fault } from "@/domain/schema";
import type { PdfDoc } from "./pdf";
import { FOOT, company, person } from "./docs";

/** Floor papers: what goes with the bales, the beam, the roll and the machine. */
const f2 = (v: number, dp = 2): string => (v / 100).toFixed(dp);
const file = (a: string, n: string): string => `${a} ${n.replaceAll("/", "-")}`;

export function laydownDoc(r: R, id: string): PdfDoc {
  const l = must(r, "laydowns", id);
  const mix = must(r, "items", l.mixItemId);
  const unit = must(r, "units", l.unitId);
  const limits = limitsOf(mix);
  return {
    file: file("Laydown", l.number),
    title: "Laydown sheet",
    number: l.number,
    from: company(must(r, "entities", l.entityId), unit),
    parties: [{ label: "Mixing", name: mix.name, lines: [mix.code, `Lot ${r.get("lots", l.lotId)?.code ?? ""}`] }],
    meta: [
      ["Date", fmtDay(l.date)],
      ["Bales", String(l.bales)],
      ["Weight", fmtQu(l.qty, "kg")],
      ["Micronaire spread", `${f2(l.micCvBp, 1)}% CV`],
    ],
    sections: [
      {
        kind: "table",
        title: "Bales by lot",
        head: ["Fibre and lot", "Bales", "Weight kg", "Staple", "Mic", "Strength", "Trash %"],
        right: [1, 2, 3, 4, 5, 6],
        rows: l.lines.map((k) => [`${r.get("items", k.itemId)?.name}, ${r.get("lots", k.lotId)?.code}`, String(k.bales), fmtQty(k.qty, 1), f2(k.fibre.staple, 1), f2(k.fibre.mic), f2(k.fibre.strength, 1), f2(k.fibre.trash)]),
        foot: ["Average", String(l.bales), fmtQty(l.qty, 1), f2(l.fibre.staple, 1), f2(l.fibre.mic), f2(l.fibre.strength, 1), f2(l.fibre.trash)],
      },
      {
        kind: "table",
        title: "Against the mixing's limits",
        head: ["Value", "This laydown", "Limit", "Result"],
        right: [1],
        rows: limits.map((k) => [k.name, `${f2(l.fibre[k.key])} ${k.unit}`.trim(), k.min !== undefined && k.max !== undefined ? `${f2(k.min)} to ${f2(k.max)}` : k.min !== undefined ? `at least ${f2(k.min)}` : k.max !== undefined ? `at most ${f2(k.max)}` : "none", outOf(k, l.fibre[k.key]) ? "Outside" : "Inside"]),
      },
      ...(l.note ? [{ kind: "text" as const, title: "Note", lines: [l.note] }] : []),
    ],
    sign: [`Planned by ${person(r, l.by)}`, "Blowroom", "Spinning manager"],
    footer: FOOT,
  };
}

export function setDoc(r: R, id: string): PdfDoc {
  const s = must(r, "warpSets", id);
  const sort = must(r, "items", s.itemId);
  const yarn = must(r, "items", s.yarnId);
  const unit = must(r, "units", s.unitId);
  const order = r.get("salesOrders", s.orderId);
  return {
    file: file("Set", s.number),
    title: "Warp set card",
    number: s.number,
    status: s.status === "cancelled" ? "Not valid" : undefined,
    from: company(must(r, "entities", s.entityId), unit),
    parties: [
      { label: "Cloth", name: sort.name, lines: [sort.code, `${sort.attrs.epi} × ${sort.attrs.ppi}, ${sort.attrs.warpNe}s × ${sort.attrs.weftNe}s, ${sort.attrs.widthIn} in`] },
      { label: "Warp yarn", name: yarn.name, lines: [`${countOf(yarn)}s, lot ${r.get("lots", s.lotId)?.code ?? ""}`, order ? `For ${order.buyerPo}` : "For stock"] },
    ],
    meta: [
      ["Date", fmtDay(s.date)],
      ["Ends", fmtInt(s.ends)],
      ["Length", fmtQu(s.metres, "m")],
      ["Weight", fmtQu(s.kg, "kg")],
    ],
    sections: [
      {
        kind: "facts",
        title: "Machines",
        rows: [
          ["Warping machine", r.get("machines", s.machineId)?.code ?? "–"],
          ["Sizing machine", s.sizeMachineId ? (r.get("machines", s.sizeMachineId)?.code ?? "–") : s.status === "ready" ? "Beamed without size" : "To be sized"],
          ["Size pick-up", s.pickupBp ? fmtPct(s.pickupBp) : "–"],
          ["Sized on", s.sizedOn ? fmtDay(s.sizedOn) : "–"],
        ],
      },
      {
        kind: "table",
        title: s.beams.length ? "Beams" : "Beams (none yet)",
        head: ["Beam", "Warp on it now kg", "Cloth it gives m", "Loom", "Started"],
        right: [1, 2],
        rows: s.beams.map((b) => {
          const k = r.get("pkgs", b);
          const run = r.by("loomRuns", "beam", b).find((x) => x.status !== "dropped");
          return [k?.code ?? "", fmtQty(k?.status === "open" ? k.qty : 0, 1), fmtQty(run?.metres ?? clothOf(sort, k?.qty ?? 0)), run ? (r.get("machines", run.loomId)?.code ?? "") : "In store", run?.startedAt ? `${fmtDay(run.startedAt.slice(0, 10))} ${fmtTime(run.startedAt)}` : "–"];
        }),
      },
    ],
    sign: [`Prepared by ${person(r, s.by)}`, "Sizing", "Weaving manager"],
    footer: FOOT,
  };
}

/** The roll from end to end, with its faults where they lie. */
function drawStrip(doc: jsPDF, faults: Fault[], metres: number, x: number, y: number, w: number): void {
  doc.setDrawColor(150, 163, 180).setFillColor(243, 246, 250).setLineWidth(0.2).rect(x, y + 4, w, 12, "FD");
  for (const [, at, size] of faults) {
    const p = faultPoints(size);
    const px = x + (at / Math.max(1, metres)) * w;
    doc.setFillColor(16, 27, 45).rect(Math.min(px, x + w - 0.8), y + 16 - p * 3, 0.8, p * 3, "F");
  }
  doc.setFontSize(7).setTextColor(84, 98, 120);
  doc.text("0 m", x, y + 20);
  doc.text(`${fmtQty(metres)} m`, x + w, y + 20, { align: "right" });
}
export function inspectionDoc(r: R, id: string): PdfDoc {
  const x = must(r, "inspections", id);
  const item = must(r, "items", x.itemId);
  const k = must(r, "pkgs", x.pkgId);
  return {
    file: file("Inspection", x.number),
    title: x.dept === "knitting" ? "Knitted roll inspection" : "Grey inspection report",
    number: x.number,
    status: x.grade === "hold" ? "On hold" : undefined,
    from: company(must(r, "entities", x.entityId), must(r, "units", x.unitId)),
    parties: [{ label: "Roll", name: k.code, lines: [item.name, `Lot ${r.get("lots", x.lotId)?.code ?? ""}`, x.machineId ? `From ${r.get("machines", x.machineId)?.code}` : ""].filter(Boolean) }],
    meta: [
      ["Date", `${fmtDay(x.date)}, shift ${x.shift}`],
      [item.uom === "m" ? "Length" : "Weight", fmtQu(x.qty, item.uom)],
      ["Width", `${x.widthIn} in`],
      ["Grade", GRADE_NAME[x.grade]],
    ],
    sections: [
      {
        kind: "facts",
        title: "Result",
        rows: [
          ["Length checked", `${fmtQty(x.metres, 1)} m`],
          ["Points", String(x.points)],
          ["Points per 100 square yards", f2(x.score, 1)],
          ["House limits", `A up to ${GRADE_LIMIT.A / 100}, B up to ${GRADE_LIMIT.B / 100}`],
        ],
      },
      { kind: "drawing", title: "Where the faults lie (taller is more points)", height: 24, draw: (doc, px, py, w) => drawStrip(doc, x.faults, x.metres, px, py, w) },
      {
        kind: "table",
        title: "Faults",
        head: ["At m", "Fault", "Length mm", "Points"],
        right: [0, 2, 3],
        widths: { 0: 24, 2: 30, 3: 24 },
        rows: [...x.faults].sort((a, b) => a[1] - b[1]).map(([d, at, size]) => [fmtQty(at, 1), r.get("defects", d)?.name ?? "", String(size), String(faultPoints(size))]),
      },
      ...(x.note ? [{ kind: "text" as const, title: "Note", lines: [x.note] }] : []),
    ],
    sign: [`Inspected by ${person(r, x.by)}`, "Quality"],
    footer: FOOT,
  };
}

export function programmeDoc(r: R, id: string): PdfDoc {
  const p = must(r, "knitRuns", id);
  const item = must(r, "items", p.itemId);
  const order = r.get("salesOrders", p.orderId);
  return {
    file: file("Programme", p.number),
    title: "Knitting programme",
    number: p.number,
    status: p.status === "cancelled" ? "Not valid" : p.status === "planned" ? "Planned" : undefined,
    from: company(must(r, "entities", p.entityId), must(r, "units", p.unitId)),
    parties: [{ label: "Fabric", name: item.name, lines: [item.code, `Lot ${r.get("lots", p.lotId)?.code ?? ""}`, order ? `For ${order.buyerPo}` : "For stock"] }],
    meta: [
      ["Date", fmtDay(p.date)],
      ["Due", fmtDay(p.dueOn)],
      ["Quantity", fmtQu(p.qty, "kg")],
      ["Roll weight", fmtQu(p.rollKg, "kg")],
    ],
    sections: [
      {
        kind: "facts",
        title: "Settings",
        rows: [
          ["Loop length", `${p.loopMm} mm`],
          ["Finished weight", `${p.gsm} gsm`],
          ["Rolls", String(Math.ceil(p.qty / p.rollKg))],
          ["Structure", String(item.attrs.structure ?? "–")],
        ],
      },
      { kind: "table", title: "Yarn", head: ["Yarn", "Share", "Weight kg"], right: [1, 2], rows: p.yarns.map((y) => [r.get("items", y.itemId)?.name ?? "", fmtPct(y.shareBp), fmtQty(Math.round((p.qty * y.shareBp) / 10_000), 1)]) },
      {
        kind: "table",
        title: "Machines",
        head: ["Machine", "Dia in", "Gauge", "Needles", "Feeders", "Speed rpm"],
        right: [1, 2, 3, 4, 5],
        rows: p.machineIds.map((m) => {
          const k = must(r, "machines", m);
          const s = machineSpec(k);
          return [k.code, String(s.dia), String(s.gauge), fmtInt(needleCount(s.dia, s.gauge)), String(s.feeders), String(s.rpm)];
        }),
      },
      ...(p.note ? [{ kind: "text" as const, title: "Note", lines: [p.note] }] : []),
    ],
    sign: [`Prepared by ${person(r, p.by)}`, "Knitting manager"],
    footer: FOOT,
  };
}
