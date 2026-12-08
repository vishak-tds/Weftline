"use client";

import { useMemo, useState } from "react";
import { Barcode, Printer, ScanLine } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtQu } from "@/engine/num";
import { PKG_NAME, attrFacts, findPkg } from "@/domain/inventory/packages";
import { KIND_NAME } from "@/domain/production/post";
import type { Pkg, Production } from "@/domain/schema";
import { code128, qrCode } from "@/outputs/codes";
import { download } from "@/outputs/csv";
import { LABEL_SIZES, type Label, type LabelSize } from "@/outputs/labels";
import { Button, ButtonLink, Card, CardHead, Empty, Segmented, cx } from "@/ui/kit";
import { FArea, FPick, FSelect } from "@/ui/fields";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useMe, useQuery, useToast } from "@/ui/provider";

type By = "grn" | "made" | "lot" | "code";
const PREVIEWS = 6;

export default function LabelsPage() {
  const { tenant } = useMe();
  const toast = useToast();
  const [grn, setGrn] = useParam("grn");
  const [lot, setLot] = useParam("lot");
  const [code] = useParam("code");
  const [made, setMade] = useParam("made");
  const [by, setBy] = useState<By>(code ? "code" : made ? "made" : lot ? "lot" : "grn");
  const [codes, setCodes] = useState(code);
  const [off, setOff] = useState<string[]>([]);
  const [size, setSize] = useState<LabelSize>("sheet");
  const [busy, setBusy] = useState(false);
  const typed = useMemo(() => codes.split(/[\s,;]+/).filter(Boolean), [codes]);
  const { grns, grnId, mades, madeId, lots, pkgs, missing } = useQuery(
    (r) => {
      const open = r.all("pkgs").filter((k) => k.tenantId === tenant.id && k.status === "open");
      const perLot = new Map<string, number>();
      const perGrn = new Map<string, number>();
      const perMade = new Map<string, number>();
      for (const k of open) {
        perLot.set(k.lotId, (perLot.get(k.lotId) ?? 0) + 1);
        if (k.madeIn) perMade.set(k.madeIn, (perMade.get(k.madeIn) ?? 0) + 1);
        const g = String(k.attrs.grn ?? "");
        if (g) perGrn.set(g, (perGrn.get(g) ?? 0) + 1);
      }
      const grns = r.all("grns").filter((g) => g.tenantId === tenant.id && perGrn.has(g.number)).sort((a, b) => (a.number < b.number ? 1 : -1));
      // Nothing asked for: the newest receipt is the likeliest.
      const chosen = r.get("grns", grn) ?? grns[0];
      // Production entries that left labelled packages, newest first.
      const entries = [...perMade.keys()]
        .map((id) => r.get("productions", id))
        .filter((p): p is Production => !!p && p.status === "posted")
        .sort((a, b) => (a.date === b.date ? (a.number < b.number ? 1 : -1) : a.date < b.date ? 1 : -1))
        .slice(0, 80);
      const entry = r.get("productions", made) ?? entries[0];
      const found = typed.map((t) => findPkg(r, tenant.id, t));
      const pkgs = by === "grn" ? (chosen ? open.filter((k) => k.attrs.grn === chosen.number) : []) : by === "made" ? (entry ? open.filter((k) => k.madeIn === entry.id) : []) : by === "lot" ? (lot ? open.filter((k) => k.lotId === lot) : []) : [...new Map(found.filter((k): k is Pkg => !!k).map((k) => [k.id, k])).values()];
      return {
        grnId: chosen?.id ?? "",
        madeId: entry?.id ?? "",
        mades: entries.map((p) => ({ value: p.id, label: p.number, note: `${KIND_NAME[p.kind]}, ${perMade.get(p.id)} packages, ${fmtDay(p.date)} shift ${p.shift}` })),
        grns: grns.map((g) => ({ value: g.id, label: g.number, note: `${perGrn.get(g.number)} packages, ${fmtDay(g.date)}, ${r.get("parties", g.partyId)?.name}` })),
        lots: r
          .all("lots")
          .filter((l) => l.tenantId === tenant.id && perLot.has(l.id))
          .map((l) => ({ value: l.id, label: `${l.code} · ${r.get("items", l.itemId)?.name}`, note: `${perLot.get(l.id)} packages` })),
        pkgs: pkgs
          .sort((a, b) => (a.code < b.code ? -1 : 1))
          .map((k) => {
            const item = r.get("items", k.itemId);
            const unit = r.get("units", r.get("locations", k.locationId)?.unitId ?? "");
            return { k, from: r.get("entities", unit?.entityId ?? "")?.name ?? "", label: { code: k.code, kind: PKG_NAME[k.kind], title: item?.name ?? "", facts: ([["Lot", r.get("lots", k.lotId)?.code ?? "–"], ["Quantity", fmtQu(k.qty, item?.uom)], ...attrFacts(k.attrs).filter(([n, v]) => n.length <= 14 && v.length <= 24)] as [string, string][]).slice(0, 4) } satisfies Label };
          }),
        missing: by === "code" ? typed.filter((_, i) => !found[i]) : [],
      };
    },
    [tenant.id, by, grn, made, lot, typed],
  );
  const on = pkgs.filter((x) => !off.includes(x.k.id));
  const make = async () => {
    setBusy(true);
    try {
      const [{ renderLabels }, { loadFonts }] = await Promise.all([import("@/outputs/labels"), import("@/outputs/pdf")]);
      const doc = renderLabels(on.map((x) => x.label), size, await loadFonts(), on[0]?.from ?? "");
      download(`Labels ${on[0]?.k.code}${on.length > 1 ? ` and ${on.length - 1} more` : ""}.pdf`, doc.output("blob"), "application/pdf");
      toast("good", `${on.length} ${on.length === 1 ? "label" : "labels"} made.`);
    } catch (e) {
      console.error(e);
      toast("bad", "The labels could not be made.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AreaPage
      area="stock"
      title="Labels"
      sub="A label carries a barcode and a QR code with the package number, so either kind of scanner reads it."
      access={{ module: "inventory" }}
      tools={
        <ButtonLink href="/stock/scan">
          <ScanLine size={15} aria-hidden /> Scan a label
        </ButtonLink>
      }
    >
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Card className="xl:sticky xl:top-5">
          <CardHead icon={<Barcode />} title="Which packages" />
          <div className="space-y-4">
            <Segmented label="Choose packages by" value={by} onChange={(x) => (setBy(x), setOff([]))} options={[{ value: "grn", label: "Receipt" }, { value: "made", label: "Made" }, { value: "lot", label: "Lot" }, { value: "code", label: "Codes" }]} />
            {by === "grn" && <FPick label="Goods receipt" options={grns} value={grnId} onChange={(x) => (setGrn(x), setOff([]))} />}
            {by === "made" && <FPick label="Production entry" options={mades} value={madeId} onChange={(x) => (setMade(x), setOff([]))} />}
            {by === "lot" && <FPick label="Lot" options={lots} value={lot} onChange={(x) => (setLot(x), setOff([]))} />}
            {by === "code" && <FArea label="Codes" hint="One or more, with spaces or commas between" rows={3} value={codes} error={missing.length ? `Not found: ${missing.slice(0, 5).join(", ")}` : undefined} onChange={(x) => (setCodes(x.toUpperCase()), setOff([]))} />}
            <FSelect label="Size" options={Object.entries(LABEL_SIZES).map(([value, s]) => ({ value, label: s.name }))} value={size} onChange={(x) => setSize(x as LabelSize)} />
            <Button variant="dark" className="w-full" disabled={on.length === 0 || busy} onClick={() => void make()}>
              <Printer size={15} aria-hidden /> {on.length === 0 ? "Make labels" : `Make ${on.length} ${on.length === 1 ? "label" : "labels"}`}
            </Button>
            <p className="text-[13px] text-muted">
              {size === "sheet" && on.length > 0 ? `${Math.ceil(on.length / LABEL_SIZES.sheet.perPage)} A4 ${on.length > LABEL_SIZES.sheet.perPage ? "pages" : "page"}. ` : ""}Print at 100%, without scaling.
            </p>
          </div>
        </Card>
        <div className="min-w-0 space-y-4 md:space-y-5">
          {pkgs.length === 0 ? (
            <div className="card">
              <Empty title="Choose packages to see their labels" action={<ButtonLink href="/stock/packages?new=1">Label loose stock</ButtonLink>}>
                Stock that has no package yet can be split into labelled packages first.
              </Empty>
            </div>
          ) : (
            <>
              <Card>
                <CardHead
                  title={`${on.length} of ${pkgs.length} chosen`}
                  action={
                    pkgs.length > 1 && (
                      <Button small onClick={() => setOff(on.length ? pkgs.map((x) => x.k.id) : [])}>
                        {on.length ? "Choose none" : "Choose all"}
                      </Button>
                    )
                  }
                />
                <div className="flex max-h-[168px] flex-wrap gap-1.5 overflow-y-auto" tabIndex={0} role="group" aria-label="Packages">
                  {pkgs.map(({ k }) => {
                    const yes = !off.includes(k.id);
                    return (
                      <button key={k.id} type="button" aria-pressed={yes} onClick={() => setOff(yes ? [...off, k.id] : off.filter((y) => y !== k.id))} className={cx("tnum h-8 rounded-full border px-3 text-[13px]", yes ? "border-deep bg-deep text-white" : "border-line-2 bg-white hover:border-mid")}>
                        {k.code}
                      </button>
                    );
                  })}
                </div>
              </Card>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {on.slice(0, PREVIEWS).map((x) => (
                  <Preview key={x.k.id} l={x.label} from={x.from} />
                ))}
              </div>
              {on.length > PREVIEWS && <p className="px-1 text-muted">and {on.length - PREVIEWS} more in the file</p>}
            </>
          )}
        </div>
      </div>
    </AreaPage>
  );
}

function Preview({ l, from }: { l: Label; from: string }) {
  const qr = useMemo(() => qrCode(l.code), [l.code]);
  const bars = useMemo(() => code128(l.code), [l.code]);
  return (
    <figure className="rounded-2xl border border-line-2 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[12px] text-muted">{from}</p>
          <p className="tnum text-[24px] leading-8 font-semibold">{l.code}</p>
          <p className="leading-snug font-medium">{l.title}</p>
          <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-[12.5px]">
            {l.facts.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="truncate font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="shrink-0 text-right">
          <svg viewBox={`0 0 ${qr.length} ${qr.length}`} width={92} height={92} shapeRendering="crispEdges" role="img" aria-label={`QR code of ${l.code}`}>
            <path d={qr.map((row, y) => row.map((v, x) => (v ? `M${x},${y}h1v1h-1z` : "")).join("")).join("")} />
          </svg>
          <p className="mt-1 text-[12px] text-muted">{l.kind}</p>
        </div>
      </div>
      <svg viewBox={`0 0 ${bars.width} 24`} className="mt-3 h-9 w-full" preserveAspectRatio="none" shapeRendering="crispEdges" role="img" aria-label={`Barcode of ${l.code}`}>
        {bars.bars.map(([x, w]) => (
          <rect key={x} x={x} width={w} height={24} />
        ))}
      </svg>
    </figure>
  );
}
