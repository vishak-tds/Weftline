"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Barcode, ChevronLeft, ChevronRight, Undo2 } from "lucide-react";
import type { Dept } from "@/config/modules";
import { addDays, fmtDay, fmtDayShort, type Day } from "@/engine/dates";
import { fmtMoney0, fmtPct, fmtQ, fmtQu, ratioBp, type Milli } from "@/engine/num";
import { inScope } from "@/domain/core";
import { PKG_NAME } from "@/domain/inventory/packages";
import { undoKnitting } from "@/domain/knitting/commands";
import { undoProcessing } from "@/domain/processing/commands";
import { undoGarments } from "@/domain/garments/commands";
import { KIND_NAME, kgIn, kgOut, kgWaste } from "@/domain/production/post";
import { canUndo } from "@/domain/production/queries";
import { shiftAt } from "@/domain/production/shift";
import { undoSpinning } from "@/domain/spinning/commands";
import { undoWeaving } from "@/domain/weaving/commands";
import type { Machine, ProdKind, Production, Unit } from "@/domain/schema";
import { MovesCard, VoucherCard } from "./docs";
import { ButtonLink, Drawer, Empty, Round, cx } from "./kit";
import { List, type Column, type Filter } from "./list";
import { Facts, History, Lines, ReasonButton, type Opt } from "./parts";
import { useCan, useMe, useNow, useQuery, useRun } from "./provider";
import { Status, statusOptions, statusText } from "./status";

/* ---------- where and when ---------- */
export interface UnitChoice {
  unit: Unit;
  /** Units of the department, for a choice when there is more than one. */
  options: Opt[];
  setUnit: (id: string) => void;
  /** Whether this person works in the unit. */
  mine: boolean;
}
export function useUnit(dept: Dept): UnitChoice | undefined {
  const { user, tenant } = useMe();
  const units = useQuery((r) => r.all("units").filter((u) => u.tenantId === tenant.id && u.active && u.dept === dept), [tenant.id, dept]);
  const [picked, setUnit] = useState("");
  const unit = units.find((u) => u.id === picked) ?? units.find((u) => inScope(user, u.id)) ?? units[0];
  return unit && { unit, options: units.map((u) => ({ value: u.id, label: u.name })), setUnit, mine: inScope(user, unit.id) };
}
export function useShiftNow(unit: Unit): { date: Day; shift: string } {
  const now = useNow();
  return useMemo(() => shiftAt(now, unit.shifts), [now, unit.shifts]);
}
export const shiftOptions = (unit: Unit): Opt[] => unit.shifts.map((s) => ({ value: s, label: `Shift ${s}` }));
export const machineOptions = (ms: Machine[]): Opt[] => ms.map((m) => ({ value: m.id, label: m.code, note: m.name }));

/** Steps through days, with the date written between the arrows. */
export function DayStep({ day, onDay, max }: { day: Day; onDay: (d: Day) => void; max: Day }) {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label="Day">
      <Round label="Day before" onClick={() => onDay(addDays(day, -1))}>
        <ChevronLeft size={16} />
      </Round>
      <span className="min-w-[96px] text-center text-[14px] font-medium" aria-live="polite">
        {fmtDay(day)}
      </span>
      <Round label="Day after" disabled={day >= max} className="disabled:opacity-40" onClick={() => onDay(addDays(day, 1))}>
        <ChevronRight size={16} />
      </Round>
    </div>
  );
}

/* ---------- weight balance ---------- */
/** What went in, split by what it became. The words carry the figures; the bar is only the picture. */
export function Balance({ parts, total, uom = "kg" }: { parts: { name: string; qty: Milli; tone: "good" | "warn" | "bad" | "plain" }[]; total: Milli; uom?: string }) {
  const fill = { good: "var(--deep)", warn: "#c98a1b", bad: "#c8423b", plain: "#9fb0c4" };
  const pattern = { good: "", warn: "repeating-linear-gradient(45deg,#c98a1b 0 5px,#e0ae55 5px 8px)", bad: "repeating-linear-gradient(-45deg,#c8423b 0 4px,#de7d77 4px 7px)", plain: "" };
  const shown = parts.filter((p) => p.qty > 0);
  return (
    <div>
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full bg-well" aria-hidden>
        {shown.map((p) => (
          <span key={p.name} style={{ width: `${Math.max(0.8, (p.qty / Math.max(1, total)) * 100)}%`, background: pattern[p.tone] || fill[p.tone] }} />
        ))}
      </div>
      <dl className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {shown.map((p) => (
          <div key={p.name} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px]" style={{ background: pattern[p.tone] || fill[p.tone] }} aria-hidden />
            <dt className="text-muted">{p.name}</dt>
            <dd className="tnum font-medium">
              {fmtQu(p.qty, uom)} <span className="font-normal text-muted">{fmtPct(ratioBp(p.qty, total))}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/* ---------- entries ---------- */
interface Entry {
  p: Production;
  made: string;
  qty: string;
  order: string;
  by: string;
  wasteBp: number;
}
export function useEntries(depts: readonly Dept[], kinds: readonly ProdKind[]): Entry[] {
  const { tenant } = useMe();
  return useQuery(
    (r) =>
      r
        .all("productions")
        .filter((p) => p.tenantId === tenant.id && depts.includes(p.dept) && kinds.includes(p.kind))
        .map((p): Entry => {
          const o = p.outputs[0];
          const item = r.get("items", o?.itemId ?? p.inputs.find((x) => !x.extra)?.itemId ?? "");
          const sum = p.outputs.reduce((a, x) => a + x.qty, 0);
          return {
            p,
            made: p.kind === "spinwaste" ? (item?.name ?? "") : p.kind === "fell" ? `Waste from ${item?.name.toLowerCase() ?? ""}` : p.outputs.length > 1 ? `${item?.name} and ${p.outputs.length - 1} more` : (item?.name ?? ""),
            qty: p.outputs.length ? fmtQu(sum, item?.uom) : fmtQu(kgWaste(p), "kg"),
            order: r.get("salesOrders", p.orderId)?.buyerPo ?? "",
            by: r.get("users", p.by)?.name ?? "",
            wasteBp: ratioBp(kgWaste(p) + p.lossQty, kgIn(p)),
          };
        })
        .sort((a, b) => (a.p.date === b.p.date ? (a.p.number < b.p.number ? 1 : -1) : a.p.date < b.p.date ? 1 : -1)),
    [tenant.id, depts.join(), kinds.join()],
  );
}
export function EntryList({ depts, kinds, onOpen, actions, search = "Search entries", module }: { depts: readonly Dept[]; kinds: readonly ProdKind[]; onOpen: (id: string) => void; actions?: ReactNode; search?: string; module: "daily" | "spinning" | "weaving" | "knitting" | "processing" | "garments" }) {
  const can = useCan();
  const { today } = useMe();
  const rows = useEntries(depts, kinds);
  const wasteOnly = kinds.every((k) => k === "spinwaste");
  const columns: Column<Entry>[] = [
    { key: "number", label: "Entry", value: (x) => x.p.number, cell: (x) => <span className="tnum whitespace-nowrap">{x.p.number}</span> },
    { key: "date", label: "Date", value: (x) => x.p.date, cell: (x) => `${fmtDayShort(x.p.date)}, ${x.p.shift}` },
    ...(kinds.length > 1 ? [{ key: "kind", label: "Step", value: (x: Entry) => KIND_NAME[x.p.kind] }] : []),
    { key: "made", label: wasteOnly ? "From" : "Made", value: (x) => x.made },
    { key: "qty", label: "Quantity", right: true, value: (x) => x.p.outputs.reduce((a, o) => a + o.qty, 0) / 1000, cell: (x) => x.qty },
    { key: "in", label: "Weight in", right: true, value: (x) => kgIn(x.p) / 1000, cell: (x) => fmtQu(kgIn(x.p), "kg"), roomy: true },
    ...(wasteOnly
      ? []
      : ([
          { key: "waste", label: "Waste", right: true, value: (x) => x.wasteBp / 100, cell: (x) => fmtPct(x.wasteBp, 2) },
          { key: "order", label: "Order", value: (x) => x.order, roomy: true, wideOnly: true },
        ] as Column<Entry>[])),
    { key: "by", label: "Entered by", value: (x) => x.by, wideOnly: true, roomy: true },
    { key: "status", label: "Status", value: (x) => statusText("production", x.p.status), cell: (x) => <Status of="production" value={x.p.status} /> },
  ];
  const filters: Filter<Entry>[] = [
    { key: "when", label: "Period", options: [{ value: "1", label: "Since yesterday" }, { value: "7", label: "Last 7 days" }], test: (x, v) => x.p.date >= addDays(today, -Number(v)) },
    ...(kinds.length > 1 ? [{ key: "kind", label: "Step", options: kinds.map((k) => ({ value: k, label: KIND_NAME[k] })), test: (x: Entry, v: string) => x.p.kind === v }] : []),
    { key: "status", label: "Status", options: statusOptions("production"), test: (x, v) => x.p.status === v },
  ];
  return <List rows={rows} columns={columns} filters={filters} rowKey={(x) => x.p.id} rowLabel={(x) => x.p.number} onOpen={(x) => onOpen(x.p.id)} searchHint={search} exportName={can(module, "export") ? "production-entries" : undefined} actions={actions} />;
}

export function EntryDrawer({ id, onClose, extra }: { id: string; onClose: () => void; extra?: (p: Production) => ReactNode }) {
  const p = useQuery((r) => r.get("productions", id), [id]);
  const unit = useQuery((r) => r.get("units", p?.unitId ?? "")?.name ?? "", [p]);
  return (
    <Drawer open={!!p} onClose={onClose} width={760} title={p?.number ?? ""} sub={p && `${KIND_NAME[p.kind]}, ${unit}, ${fmtDay(p.date)}, shift ${p.shift}`}>
      {p && <EntryView key={p.id} p={p} extra={extra?.(p)} />}
    </Drawer>
  );
}
const UNDO = { spinning: undoSpinning, weaving: undoWeaving, knitting: undoKnitting, processing: undoProcessing, garments: undoGarments } as const;
function EntryView({ p, extra }: { p: Production; extra?: ReactNode }) {
  const can = useCan();
  const run = useRun();
  const { user } = useMe();
  const x = useQuery(
    (r) => {
      const name = (id: string) => r.get("items", id)?.name ?? "";
      const lot = (id: string) => r.get("lots", id)?.code ?? "";
      const place = (id: string) => r.get("locations", id)?.name ?? "";
      return {
        undo: canUndo(r, p),
        by: r.get("users", p.by)?.name ?? "",
        order: r.get("salesOrders", p.orderId),
        ins: p.inputs.map((i) => ({ ...i, name: name(i.itemId), uom: r.get("items", i.itemId)?.uom ?? "kg", lot: lot(i.lotId), place: place(i.locationId) })),
        outs: p.outputs.map((o) => ({ ...o, name: name(o.itemId), uom: r.get("items", o.itemId)?.uom ?? "kg", lot: lot(o.lotId), place: place(o.locationId) })),
        waste: p.waste.map((w) => ({ ...w, name: name(w.itemId), process: r.get("processes", w.processId)?.name ?? "" })),
        pieces: p.outputs.flatMap((o) => o.pieces).map((k) => ({ ...k, pkg: r.get("pkgs", k.pkgId), machine: r.get("machines", k.machineId)?.code ?? "", uom: r.get("items", r.get("pkgs", k.pkgId)?.itemId ?? "")?.uom })),
        split: Object.entries(p.split ?? {}).map(([m, q]) => `${r.get("machines", m)?.code ?? ""} ${fmtQ(q, "kg")}`),
      };
    },
    [p],
  );
  const total = kgIn(p);
  const dept = p.dept as keyof typeof UNDO;
  const kinds = [...new Set(x.pieces.map((k) => (k.pkg ? PKG_NAME[k.pkg.kind] : "")))];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="production" value={p.status} />
        <span className="flex-1" />
        {extra}
        {x.pieces.length > 0 && p.status === "posted" && can("inventory") && (
          <ButtonLink small href={`/stock/labels?made=${p.id}`}>
            <Barcode size={15} aria-hidden /> Labels
          </ButtonLink>
        )}
        {x.undo && can(dept, "cancel") && inScope(user, p.unitId) && (
          <ReasonButton small label={<><Undo2 size={15} aria-hidden /> Take back</>} title={`Take back ${p.number}?`} text="The stock and the accounting entry are reversed. It is possible while nothing it made has moved on." confirm="Take back" done={`${p.number} taken back.`} variant="bad" onRun={(reason) => run(UNDO[dept], { id: p.id, reason })} />
        )}
      </div>
      <section>
        <h3 className="mb-3 text-[15px] font-medium">Weight in and out</h3>
        {total > 0 ? (
          <Balance
            total={total}
            parts={[
              { name: p.kind === "spinwaste" ? "Good material" : "Into goods", qty: kgOut(p), tone: "good" },
              { name: "Waste", qty: kgWaste(p), tone: "warn" },
              { name: "Loss", qty: p.lossQty, tone: "bad" },
            ]}
          />
        ) : (
          <p className="text-muted">Nothing was weighed in.</p>
        )}
      </section>
      <Facts
        rows={[
          ["Order", x.order ? <Link className="underline underline-offset-2" href={`/orders/book/${x.order.id}`}>{x.order.buyerPo}</Link> : "For stock"],
          ["Entered by", x.by],
          ["Making cost added", fmtMoney0(p.making)],
          ["Cost of loss", fmtMoney0(p.lossValue)],
        ]}
      />
      {p.note && <p className="rounded-[18px] bg-well px-4 py-3 whitespace-pre-line">{p.note}</p>}
      <Section title="Went in">
        <Lines label="Went in" head={["Material", "Lot", "From", "Quantity", "Value"]} right={[3, 4]} rows={x.ins.map((i, n) => ({ key: String(n), note: i.extra ? "Adds cost, not weight" : undefined, cells: [i.name, i.lot, i.place, fmtQu(i.qty, i.uom), fmtMoney0(i.value)] }))} foot={["Total", "", "", fmtQu(total, "kg"), fmtMoney0(x.ins.reduce((a, i) => a + i.value, 0))]} />
      </Section>
      {x.outs.length > 0 && (
        <Section title="Came out">
          <Lines label="Came out" head={["Goods", "Lot", "To", "Quantity", "Rate", "Value"]} right={[3, 4, 5]} rows={x.outs.map((o, n) => ({ key: String(n), note: o.uom === "kg" ? undefined : `${fmtQu(o.kg, "kg")} by weight`, cells: [o.name, o.lot, o.place, fmtQu(o.qty, o.uom), o.qty ? `₹${((o.value / o.qty) * 10).toFixed(2)}` : "–", fmtMoney0(o.value)] }))} />
        </Section>
      )}
      {x.waste.length > 0 && (
        <Section title="Waste">
          <Lines label="Waste" head={["Waste", "From", "Weight", "Value"]} right={[2, 3]} rows={x.waste.map((w, n) => ({ key: String(n), cells: [w.name, w.process || "–", fmtQu(w.qty, "kg"), fmtMoney0(w.value)] }))} />
        </Section>
      )}
      {x.split.length > 0 && x.pieces.length === 0 && <p className="text-[13.5px] text-muted">By machine: {x.split.join(", ")} kg. These rolls were not labelled one by one.</p>}
      {x.pieces.length > 0 && (
        <Section title={`${x.pieces.length} ${x.pieces.length === 1 ? (kinds[0] ?? "package").toLowerCase() : `${(kinds[0] ?? "package").toLowerCase()}s`}`}>
          <ul className="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto" tabIndex={0} aria-label="Packages made">
            {x.pieces.map((k) => (
              <li key={k.pkgId}>
                <Link href={`/stock/packages?id=${k.pkgId}`} className="tnum block rounded-xl bg-well px-2.5 py-1.5 text-[13px] hover:bg-line">
                  {k.pkg?.code ?? "Removed"} <span className="text-muted">{fmtQu(k.qty, k.uom)}{k.machine && `, ${k.machine}`}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <MovesCard type="production" id={p.id} card={false} />
      <VoucherCard type="production" id={p.id} card={false} />
      <Section title="History">
        <History id={p.id} />
      </Section>
    </div>
  );
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-[15px] font-medium">{title}</h3>
      {children}
    </section>
  );
}

/* ---------- small pieces ---------- */
/** A figure with its name, for rows of figures inside a card. */
export function Figure({ label, value, unit, note, className }: { label: string; value: ReactNode; unit?: string; note?: ReactNode; className?: string }) {
  return (
    <div className={cx("rounded-[18px] bg-well px-4 py-3", className)}>
      <p className="text-[13px] text-muted">{label}</p>
      <p className="num tnum text-[24px] leading-tight">
        {value}
        {unit && <span className="ml-1 text-[13px] text-muted">{unit}</span>}
      </p>
      {note && <p className="mt-0.5 text-[12.5px] text-muted">{note}</p>}
    </div>
  );
}
export function NoUnit({ dept }: { dept: string }) {
  return (
    <div className="card">
      <Empty title={`No ${dept} unit yet`}>Add one in Settings, Units and locations.</Empty>
    </div>
  );
}
export function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-[13.5px] font-medium underline underline-offset-4 hover:text-deep">
      {children}
    </Link>
  );
}
