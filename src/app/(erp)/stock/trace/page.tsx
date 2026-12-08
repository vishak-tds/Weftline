"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Search, Waypoints } from "lucide-react";
import { fmtQty, fmtQu } from "@/engine/num";
import { PKG_NAME, STAGES, attrFacts, findPkg, stageOf, traceGraph, type Stage, type TraceLink } from "@/domain/inventory/packages";
import type { Pkg } from "@/domain/schema";
import { FigureTable, useTableView } from "@/ui/charts";
import { Button, ButtonLink, Card, CardHead, Empty, cx } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { Facts, useParam } from "@/ui/parts";
import { useMe, useQuery } from "@/ui/provider";
import { Status } from "@/ui/status";

/** Rows drawn in one column before the rest are folded away. */
const MOST = 14;
/** Across, positions are parts of one column (100), so the chain fits the width there is. */
const COL = 100;
const NODE_W = 78;
const NODE_H = 54;
const ROW = 66;
const TOP = 34;

interface Node {
  k: Pkg;
  item: string;
  uom: string;
  lot: string;
  stage: Stage;
  /** Before the traced package, after it, or the package itself. */
  side: "before" | "after" | "self";
}

export default function TracePage() {
  const { tenant } = useMe();
  const [code, setCode] = useParam("code");
  const [text, setText] = useState(code);
  const [miss, setMiss] = useState("");
  const { found, ideas } = useQuery(
    (r) => {
      const all = r.all("pkgs").filter((k) => k.tenantId === tenant.id);
      const linked = (k: Pkg) => r.by("pkgLinks", "to", k.id).length > 0 || r.by("pkgLinks", "from", k.id).length > 0;
      const pick = (kind: Pkg["kind"]) => all.find((k) => k.kind === kind && linked(k));
      // The roll on offer is the newest inspected one woven from beams that lead back to bales, looking at no more than 200.
      const rolls = all.filter((k) => k.kind === "roll" && linked(k));
      const woven = rolls.filter((k) => k.attrs.grade !== undefined && r.by("pkgLinks", "to", k.id).some((l) => r.get("pkgs", l.fromId)?.kind === "beam"));
      const deep = woven.slice(-200).reverse().find((k) => traceGraph(r, k.id).pkgs.some((x) => x.kind === "bale")) ?? rolls[0];
      return { found: code ? findPkg(r, tenant.id, code) : undefined, ideas: [pick("carton"), pick("bundle"), deep, pick("bag"), pick("bale")].filter((k): k is Pkg => !!k) };
    },
    [code, tenant.id],
  );
  const known = useQuery((r) => !!findPkg(r, tenant.id, text), [text, tenant.id]);
  const go = (c: string) => {
    const t = c.trim().toUpperCase();
    if (!t) return;
    setText(t);
    setMiss("");
    setCode(t);
  };
  return (
    <AreaPage
      area="stock"
      title="Trace"
      sub="From a carton back to the bales it was spun from, or from a bale forward to everything made with it."
      access={{ module: "inventory" }}
      tools={
        <ButtonLink href="/stock/scan">
          <Camera size={15} aria-hidden /> Scan instead
        </ButtonLink>
      }
    >
      <div className="space-y-4 md:space-y-5">
        <Card>
          <form
            className="flex flex-wrap items-center gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (known) go(text);
              else setMiss(text.trim() ? `There is no package with the code ${text.trim().toUpperCase()}.` : "Type the code on the label.");
            }}
          >
            <label className="relative min-w-0 flex-1 sm:max-w-sm">
              <span className="sr-only">Code on the label</span>
              <Search size={16} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted" aria-hidden />
              <input className="input tnum !pl-10 uppercase" placeholder="Code, such as CN005101" value={text} onChange={(e) => (setText(e.target.value), setMiss(""))} />
            </label>
            {/* Off while the code in the box is the one already traced below. */}
            <Button variant="dark" type="submit" disabled={!!found && text.trim().toUpperCase() === found.code}>
              <Waypoints size={15} aria-hidden /> Trace
            </Button>
            <span className="flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
              Try
              {ideas.map((k) => (
                <button key={k.id} type="button" aria-current={found?.id === k.id ? "true" : undefined} onClick={() => go(k.code)} className="tnum h-8 rounded-full border border-line-2 bg-white px-3 text-ink hover:border-mid aria-[current=true]:border-ink aria-[current=true]:font-medium">
                  {k.code}
                </button>
              ))}
            </span>
          </form>
          {miss && (
            <p role="alert" className="mt-3 text-bad-ink">
              {miss}
            </p>
          )}
        </Card>
        {code && !found ? (
          <div className="card">
            <Empty title={`Nothing has the code ${code}`}>Check the letters and numbers on the label.</Empty>
          </div>
        ) : found ? (
          <Graph key={found.id} pkg={found} onTrace={go} />
        ) : (
          <div className="card">
            <Empty title="Type or scan a code">Every bale, bag, beam, roll, bundle and carton can be traced both ways.</Empty>
          </div>
        )}
      </div>
    </AreaPage>
  );
}

function Graph({ pkg, onTrace }: { pkg: Pkg; onTrace: (code: string) => void }) {
  const router = useRouter();
  const table = useTableView("the trace");
  const [sel, setSel] = useState(pkg.id);
  const { nodes, links } = useQuery(
    (r) => {
      const g = traceGraph(r, pkg.id);
      const before = new Set<string>();
      const walk = (id: string) => {
        for (const l of g.links) {
          if (l.to !== id || before.has(l.from)) continue;
          before.add(l.from);
          walk(l.from);
        }
      };
      walk(pkg.id);
      const nodes = g.pkgs.map((k): Node => {
        const item = r.get("items", k.itemId);
        return { k, item: item?.name ?? "", uom: item?.uom ?? "", lot: r.get("lots", k.lotId)?.code ?? "", stage: stageOf(r, k), side: k.id === pkg.id ? "self" : before.has(k.id) ? "before" : "after" };
      });
      return { nodes, links: g.links };
    },
    [pkg.id],
  );
  const layout = useMemo(() => place(nodes, links), [nodes, links]);
  const now = nodes.find((n) => n.k.id === sel) ?? nodes[0]!;
  const count = (s: Stage) => nodes.filter((n) => n.stage === s).length;
  const bales = nodes.filter((n) => n.stage === "Bales");
  const stations = [...new Set(bales.map((n) => [n.k.attrs.station, n.k.attrs.supplier].filter(Boolean).join(", ")).filter(Boolean))];
  const cartons = nodes.filter((n) => n.stage === "Cartons");
  const alone = nodes.length === 1;
  const said = alone
    ? "No links are recorded for this package yet."
    : pkg.kind === "bale"
      ? `This bale is in ${cartons.length} ${cartons.length === 1 ? "carton" : "cartons"}${cartons.length ? `: ${cartons.slice(0, 6).map((n) => n.k.code).join(", ")}${cartons.length > 6 ? " and more" : ""}` : ""}.`
      : `${bales.length ? `Made from ${bales.length} ${bales.length === 1 ? "bale" : "bales"}${stations.length ? ` from ${stations.join("; ")}` : ""}` : "Where it came from is not recorded"}${cartons.length && pkg.kind !== "carton" ? `, and packed in ${cartons.length} ${cartons.length === 1 ? "carton" : "cartons"}` : ""}.`;
  const pc = (x: number) => `${(x * 100) / layout.width}%`;
  const touching = new Set(links.filter((l) => l.from === sel || l.to === sel).flatMap((l) => [l.from, l.to]));
  return (
    <div className="grid grid-cols-1 items-start gap-4 md:gap-5 min-[87rem]:grid-cols-[minmax(0,1fr)_272px] 2xl:grid-cols-[minmax(0,1fr)_320px]">
      <Card className="min-w-0">
        <CardHead icon={<Waypoints />} title={`${PKG_NAME[pkg.kind]} ${pkg.code}`} sub={said} action={!alone && table.toggle} />
        {table.asTable ? (
          <FigureTable label="Trace" head={["Code", "Stage", "Item", "Lot", "Quantity", "Place in the chain"]} rows={STAGES.flatMap((s) => nodes.filter((n) => n.stage === s).map((n) => [n.k.code, s, n.item, n.lot, fmtQu(n.k.qty, n.uom), n.side === "self" ? "This one" : n.side === "before" ? "Went into it" : "Made from it"]))} />
        ) : (
          <div className="-mx-1 overflow-x-auto px-1 pb-2" tabIndex={0} role="region" aria-label="Trace drawing. The same is in the table.">
            <div className="relative [--col:136px] md:[--col:108px]" style={{ minWidth: `calc(var(--col) * ${layout.cols.length})`, maxWidth: layout.cols.length * 210, height: layout.height }}>
              <svg viewBox={`0 0 ${layout.width} ${layout.height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
                {links.map((l) => {
                  const a = layout.at.get(l.from);
                  const b = layout.at.get(l.to);
                  if (!a || !b) return null;
                  const hot = l.from === sel || l.to === sel;
                  const x1 = a.x + NODE_W;
                  const y1 = a.y + NODE_H / 2;
                  const x2 = b.x;
                  const y2 = b.y + NODE_H / 2;
                  const mid = (x1 + x2) / 2;
                  return <path key={`${l.from}-${l.to}`} d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`} fill="none" stroke={hot ? "var(--deep)" : "#b9c7d9"} strokeWidth={hot ? 2.2 : 1.4} vectorEffect="non-scaling-stroke" />;
                })}
              </svg>
              {layout.cols.map((c) => (
                <p key={c.stage} className="absolute truncate text-[13px] text-muted" style={{ left: pc(c.x), top: 0, width: pc(NODE_W) }}>
                  {c.stage} <span className="tnum">({count(c.stage)})</span>
                </p>
              ))}
              {layout.shown.map((n) => {
                const p = layout.at.get(n.k.id)!;
                const on = n.k.id === sel;
                return (
                  <button
                    key={n.k.id}
                    type="button"
                    aria-current={on ? "true" : undefined}
                    onClick={() => setSel(n.k.id)}
                    onDoubleClick={() => onTrace(n.k.code)}
                    className={cx("absolute rounded-2xl border px-2.5 py-1.5 text-left transition-colors", n.side === "self" ? "border-deep bg-deep text-white" : on ? "border-deep bg-info-bg" : touching.has(n.k.id) ? "border-mid bg-white" : "border-line-2 bg-white hover:border-mid")}
                    style={{ left: pc(p.x), top: p.y, width: pc(NODE_W), height: NODE_H }}
                  >
                    <span className="tnum block truncate text-[13.5px] leading-5 font-medium">{n.k.code}</span>
                    <span className={cx("block truncate text-[12px]", n.side === "self" ? "text-white/90" : "text-muted")}>
                      {fmtQty(n.k.qty, n.k.qty % 1000 === 0 ? 0 : 1)} {n.uom}
                      {tag(n) ? ` · ${tag(n)}` : ""}
                    </span>
                  </button>
                );
              })}
              {layout.cols
                .filter((c) => c.more > 0)
                .map((c) => (
                  <button key={c.stage} type="button" onClick={() => router.push("/stock/packages")} className="absolute rounded-full px-3 py-1 text-[13px] text-muted underline underline-offset-2 hover:text-ink" style={{ left: pc(c.x), top: TOP + MOST * ROW, width: pc(NODE_W) }}>
                    and {c.more} more
                  </button>
                ))}
            </div>
          </div>
        )}
      </Card>
      <Card className="min-[87rem]:sticky min-[87rem]:top-5">
        <CardHead title={now.k.code} sub={PKG_NAME[now.k.kind]} action={<Status of="pkg" value={now.k.status} />} />
        <Facts
          rows={[
            ["Item", now.item],
            ["Lot", now.lot],
            ["Quantity", fmtQu(now.k.qty, now.uom)],
            ...attrFacts(now.k.attrs),
          ]}
        />
        <div className="mt-4 flex flex-wrap gap-2">
          {now.k.id !== pkg.id && (
            <Button small variant="dark" onClick={() => onTrace(now.k.code)}>
              Trace this one
            </Button>
          )}
          <ButtonLink small href={`/stock/packages?id=${now.k.id}`}>
            Open the package
          </ButtonLink>
          <ButtonLink small href={`/stock/labels?code=${now.k.code}`}>
            Label
          </ButtonLink>
        </div>
      </Card>
    </div>
  );
}

const tag = (n: Node): string => String(n.k.attrs.shade ?? n.k.attrs.group ?? n.k.attrs.loom ?? n.k.attrs.frame ?? n.k.attrs.station ?? "");

/** One column for each stage that is used; inside a column, rows follow what they are linked to. */
function place(nodes: Node[], links: TraceLink[]) {
  const at = new Map<string, { x: number; y: number }>();
  const shown: Node[] = [];
  const cols: { stage: Stage; x: number; more: number }[] = [];
  const used = STAGES.filter((s) => nodes.some((n) => n.stage === s));
  const rank = new Map<string, number>();
  used.forEach((stage) => {
    const mine = nodes.filter((n) => n.stage === stage);
    const weight = (n: Node) => {
      const from = links.filter((l) => l.to === n.k.id && rank.has(l.from)).map((l) => rank.get(l.from)!);
      return from.length ? from.reduce((a, b) => a + b, 0) / from.length : 0;
    };
    mine.sort((a, b) => weight(a) - weight(b) || (a.k.code < b.k.code ? -1 : 1));
    mine.forEach((n, i) => rank.set(n.k.id, i));
  });
  const most = Math.max(...used.map((s) => Math.min(MOST, nodes.filter((n) => n.stage === s).length)));
  used.forEach((stage, c) => {
    const mine = nodes.filter((n) => n.stage === stage).sort((a, b) => rank.get(a.k.id)! - rank.get(b.k.id)!);
    const fit = mine.slice(0, MOST);
    const gap = ((most - fit.length) * ROW) / 2;
    fit.forEach((n, i) => {
      at.set(n.k.id, { x: c * COL, y: TOP + gap + i * ROW });
      shown.push(n);
    });
    cols.push({ stage, x: c * COL, more: mine.length - fit.length });
  });
  return { at, shown, cols, width: used.length * COL - (COL - NODE_W), height: TOP + most * ROW + (cols.some((c) => c.more > 0) ? 30 : 0) };
}
