"use client";

import { fmtQty, fmtQu } from "@/engine/num";
import { loomRows, type LoomRow } from "@/domain/weaving/queries";
import type { Unit } from "@/domain/schema";
import { Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { LoomDrawer } from "@/ui/loom";
import { Figure, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useCan, useMe, useQuery } from "@/ui/provider";

export default function LoomsPage() {
  const u = useUnit("weaving");
  return (
    <AreaPage area="weaving" title="Loom plan" sub="What each loom weaves now, how long its beam lasts, and which beam follows." access={{ module: "weaving" }}>
      {u ? <Looms unit={u.unit} /> : <NoUnit dept="weaving" />}
    </AreaPage>
  );
}
type Plan = "none" | "out" | "soon" | "fine" | "next";
const PLAN: Record<Plan, [string, "bad" | "warn" | "good" | "plain" | "info"]> = { none: ["No beam", "bad"], out: ["Ends today, nothing next", "bad"], soon: ["Ends in 2 days, nothing next", "warn"], next: ["Next beam planned", "good"], fine: ["Beam lasts", "plain"] };
const planOf = (x: LoomRow): Plan => (!x.run ? "none" : x.next ? "next" : x.days !== undefined && x.days < 1 ? "out" : x.days !== undefined && x.days <= 2 ? "soon" : "fine");

function Looms({ unit }: { unit: Unit }) {
  const { today } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const rows = useQuery((r) => loomRows(r, unit.id, today), [unit.id, today]);
  const count = (p: Plan) => rows.filter((x) => planOf(x) === p).length;
  const columns: Column<LoomRow>[] = [
    { key: "code", label: "Loom", value: (x) => x.loom.code },
    { key: "type", label: "Kind", value: (x) => x.loom.type, roomy: true, wideOnly: true },
    { key: "sort", label: "Cloth", value: (x) => x.sort?.name ?? "", cell: (x) => x.sort?.name ?? "–" },
    { key: "beam", label: "Beam", value: (x) => x.beam?.code ?? "", wideOnly: true },
    { key: "left", label: "Left on beam", right: true, value: (x) => x.left / 1000, cell: (x) => (x.run ? fmtQu(x.left, "m") : "–") },
    { key: "pace", label: "A day", right: true, value: (x) => x.perDay / 1000, cell: (x) => (x.perDay ? fmtQu(x.perDay, "m") : "–"), wideOnly: true, roomy: true },
    { key: "days", label: "Days left", right: true, value: (x) => x.days ?? (x.run ? 99 : -1), cell: (x) => (x.days === undefined ? "–" : x.days.toFixed(1)) },
    { key: "next", label: "Next beam", value: (x) => (x.next ? "Planned" : ""), cell: (x) => (x.next ? "Planned" : "–"), wideOnly: true },
    { key: "plan", label: "Plan", value: (x) => PLAN[planOf(x)][0], cell: (x) => <Pill tone={PLAN[planOf(x)][1]}>{PLAN[planOf(x)][0]}</Pill> },
  ];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Figure className="!bg-white shadow-card" label="Looms with a beam" value={rows.filter((x) => x.run).length} unit={`of ${rows.length}`} />
        <Figure className="!bg-white shadow-card" label="Next beam planned" value={count("next")} />
        <Figure className="!bg-white shadow-card" label="Ending, nothing next" value={count("out") + count("soon")} />
        <Figure className="!bg-white shadow-card" label="Cloth left on looms" value={fmtQty(rows.reduce((a, x) => a + x.left, 0))} unit="m" />
      </div>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.loom.id}
        rowLabel={(x) => x.loom.code}
        onOpen={(x) => setId(x.loom.id)}
        searchHint="Search looms or cloth"
        initialSort={{ key: "days", dir: 1 }}
        filters={[{ key: "plan", label: "Plan", options: (Object.keys(PLAN) as Plan[]).map((p) => ({ value: p, label: PLAN[p][0] })), test: (x, v) => planOf(x) === v }]}
        exportName={can("weaving", "export") ? "loom-plan" : undefined}
      />
      <LoomDrawer id={id} onClose={() => setId("")} />
    </div>
  );
}
