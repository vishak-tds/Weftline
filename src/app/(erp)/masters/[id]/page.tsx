"use client";

import { useMemo, useState, type ReactNode } from "react";
import { notFound, useParams, useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { MASTERS, formValues, masterDef, masterRows, type Field, type MasterDef } from "@/domain/masters/defs";
import type { Hsn, Master, Party } from "@/domain/schema";
import { fmtMoney, fmtPct, fmtQty } from "@/engine/num";
import { onHand } from "@/domain/ledgers/stock";
import { Button, Pill } from "@/ui/kit";
import { List, type Column, type Filter } from "@/ui/list";
import { Page } from "@/ui/page";
import { useCan, useMe, useQuery } from "@/ui/provider";
import { PartyPill, RecordDrawer } from "./record";

interface Shown {
  row: Master;
  v: Record<string, unknown>;
  text: Record<string, string | number>;
  qty?: number;
}

export default function MasterPage() {
  const { id } = useParams<{ id: string }>();
  const def = masterDef(id);
  if (!def) notFound();
  return <Master_ key={def.id} def={def} />;
}

function Master_({ def }: { def: MasterDef }) {
  const { tenant } = useMe();
  const can = useCan();
  const router = useRouter();
  const params = useSearchParams();
  const [adding, setAdding] = useState(false);
  const isItem = def.table === "items";

  const rows = useQuery(
    (r): Shown[] =>
      masterRows(r, def, tenant.id).map((row) => {
        const v = formValues(row);
        const text: Record<string, string | number> = {};
        for (const f of def.fields) text[f.key] = plain(f, v[f.key], (table, key) => (r.get(table as "units", key) as Master | undefined)?.name ?? "");
        return { row, v, text, qty: isItem ? onHand(r, row.id).qty : undefined };
      }),
    [def, tenant.id, isItem],
  );

  const columns = useMemo<Column<Shown>[]>(() => {
    const cols: Column<Shown>[] = def.fields
      .filter((f) => f.list)
      .map((f) => ({
        key: f.key,
        label: f.unit && f.type !== "money" ? `${f.label}, ${f.unit}` : f.label,
        right: ["int", "dec", "milli", "money", "percent"].includes(f.type),
        value: (s) => s.text[f.key] ?? "",
        cell: (s) => cell(def, f, s),
      }));
    if (isItem) cols.push({ key: "_qty", label: "On hand", right: true, value: (s) => (s.qty ?? 0) / 1000, cell: (s) => (s.qty ? `${fmtQty(s.qty)} ${String(s.v.uom)}` : <span className="text-muted">–</span>) });
    if (def.id === "parties") cols.push({ key: "_status", label: "Status", value: (s) => (s.row as Party).status, cell: (s) => <PartyPill p={s.row as Party} /> });
    cols.push({ key: "_active", label: "Record", value: (s) => (s.row.active ? "Open" : "Closed"), cell: (s) => (s.row.active ? <span className="text-muted">Open</span> : <Pill>Closed</Pill>), wideOnly: true });
    return cols;
  }, [def, isItem]);

  const filters = useMemo<Filter<Shown>[]>(() => {
    const out: Filter<Shown>[] = [];
    for (const f of def.fields) {
      if (f.type === "select" && f.list && out.length < 2) out.push({ key: f.key, label: f.label, options: f.options, test: (s, v) => s.v[f.key] === v });
      if (f.type === "multi") out.push({ key: f.key, label: f.label, options: f.options, test: (s, v) => ((s.v[f.key] as string[]) ?? []).includes(v) });
    }
    if (def.id === "parties") {
      out.push({
        key: "_status",
        label: "Status",
        options: [
          { value: "approved", label: "Approved" },
          { value: "pending", label: "Waiting" },
          { value: "blocked", label: "Blocked" },
        ],
        test: (s, v) => (s.row as Party).status === v,
      });
    }
    out.push({
      key: "_active",
      label: "Record",
      options: [
        { value: "open", label: "Open" },
        { value: "closed", label: "Closed" },
      ],
      test: (s, v) => s.row.active === (v === "open"),
    });
    return out;
  }, [def]);

  const openId = params.get("id");
  const open = rows.find((s) => s.row.id === openId)?.row;
  const tabs = MASTERS.filter((m) => m.group === def.group).map((m) => ({ href: `/masters/${m.id}`, label: m.title }));
  const path = `/masters/${def.id}`;

  return (
    <Page tint="office" title={def.title} sub={def.about} tabs={tabs.length > 1 ? tabs : undefined} activeTab={path} tabsLabel={`${def.group} masters`} access={{ module: "masters" }}>
      {def.id === "hsn" && (
        <p className="mb-4 rounded-[20px] bg-warn-bg px-5 py-3.5 text-warn-ink">
          {rows.filter((s) => !(s.row as Hsn).verified).length} of {rows.length} rates have not been checked against an official source yet. They are checked when the GST module is built, and none should be relied on before that.
        </p>
      )}
      <List
        rows={rows}
        columns={columns}
        filters={filters}
        rowKey={(s) => s.row.id}
        rowLabel={(s) => s.row.name}
        onOpen={(s) => router.push(`${path}?id=${s.row.id}`, { scroll: false })}
        searchHint={`Search ${def.title.toLowerCase()}`}
        exportName={can("masters", "export") ? def.id : undefined}
        actions={
          can("masters", "edit") && (
            <Button variant="dark" small className="!h-10" onClick={() => setAdding(true)}>
              <Plus size={16} aria-hidden /> New {def.singular}
            </Button>
          )
        }
      />
      <RecordDrawer def={def} row={open} open={adding || !!open} onClose={() => (adding ? setAdding(false) : router.push(path, { scroll: false }))} />
    </Page>
  );
}

function plain(f: Field, v: unknown, nameOf: (table: string, id: string) => string): string | number {
  if (v === undefined || v === null || v === "") return "";
  switch (f.type) {
    case "ref":
      return nameOf(f.table, String(v));
    case "refs":
      return (v as string[]).map((x) => nameOf(f.table, x)).join(" → ");
    case "select":
      return f.options.find((o) => o.value === v)?.label ?? String(v);
    case "multi":
      return (v as string[]).map((x) => f.options.find((o) => o.value === x)?.label ?? x).join(", ");
    case "money":
      return (v as number) / 100;
    case "percent":
      return (v as number) / 100;
    case "milli":
      return (v as number) / 1000;
    case "bool":
      return v ? "Yes" : "No";
    default:
      return f.scale ? (v as number) / f.scale : (v as string | number);
  }
}

function cell(def: MasterDef, f: Field, s: Shown): ReactNode {
  const v = s.v[f.key];
  const t = s.text[f.key];
  if (v === undefined || v === "" || (f.type === "dec" && v === 0)) return <span className="text-muted">–</span>;
  if (f.type === "money") return (v as number) === 0 ? <span className="text-muted">–</span> : fmtMoney(v as number);
  if (f.type === "percent") return fmtPct(v as number, 2);
  if (f.type === "int" && f.key === "year") return String(v);
  if (f.type === "hex")
    return (
      <span className="inline-flex items-center gap-2">
        <span className="inline-block size-6 rounded-lg border border-line-2" style={{ background: String(v) }} aria-hidden />
        <span className="tnum text-[13px]">{String(v)}</span>
      </span>
    );
  if (f.type === "bool") return v ? <Pill tone="good">Verified</Pill> : <Pill tone="warn">Not verified</Pill>;
  if (def.id === "machines" && f.key === "status") return v === "running" ? <Pill tone="good">Running</Pill> : v === "maintenance" ? <Pill tone="warn">In maintenance</Pill> : <Pill tone="bad">Stopped</Pill>;
  if (f.key === "severity") return v === "critical" ? <Pill tone="bad">Critical</Pill> : v === "major" ? <Pill tone="warn">Major</Pill> : <Pill>Minor</Pill>;
  if (f.scale) return ((v as number) / f.scale).toFixed(2);
  return t;
}
