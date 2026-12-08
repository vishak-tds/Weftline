"use client";

import { useState } from "react";
import { fmtQu } from "@/engine/num";
import { floorIssue } from "@/domain/floor/commands";
import { findPlace } from "@/domain/org/places";
import type { Unit } from "@/domain/schema";
import { Button, Card } from "@/ui/kit";
import { FArea, FSelect, useForm } from "@/ui/fields";
import { FloorPage, NoFloor, useFloorUnit } from "@/ui/floor";
import { FormError } from "@/ui/parts";
import { useMe, useQuery, useRun } from "@/ui/provider";
import { StockLines, blank, toLines } from "../../../(erp)/stock/lines";

export default function IssuePage() {
  const unit = useFloorUnit();
  return (
    <FloorPage title="Issue to the floor" sub="Yarn from the godown to the machines." access="issue">
      {unit ? <Issue unit={unit} /> : <NoFloor />}
    </FloorPage>
  );
}
function Issue({ unit }: { unit: Unit }) {
  const run = useRun();
  const { today, user } = useMe();
  const [done, setDone] = useState("");
  const x = useQuery(
    (r) => {
      const places = r.by("locations", "unit", unit.id).filter((l) => l.active && (l.kind === "store" || l.kind === "wip"));
      const items = (ids: string[]) => ids.map((id) => r.get("items", id)?.name ?? "");
      return {
        places,
        from: findPlace(r, unit.id, "yarn")?.id ?? places.find((l) => l.kind === "store")?.id ?? "",
        to: findPlace(r, unit.id, "floor")?.id ?? places.find((l) => l.kind === "wip")?.id ?? "",
        mine: r
          .all("transfers")
          .filter((t) => t.date === today && t.by === user.id && places.some((l) => l.id === t.toId))
          .map((t) => ({ t, what: items(t.lines.map((l) => l.itemId)), qty: t.lines.reduce((a, l) => a + l.qty, 0), uom: r.get("items", t.lines[0]?.itemId ?? "")?.uom })),
      };
    },
    [unit.id, today, user.id],
  );
  const form = useForm({ fromId: x.from, toId: x.to, lines: [blank(0)], note: "" });
  const { v, errors } = form;
  const options = x.places.map((l) => ({ value: l.id, label: l.name, note: l.kind === "wip" ? "Floor" : "Store" }));
  const save = () => {
    const res = run(floorIssue, { date: today, fromId: v.fromId, toId: v.toId, vehicle: "", note: v.note, lines: toLines(v.lines) }, "Issued to the floor.");
    if (res.ok) {
      setDone(res.out.number);
      form.reset({ ...v, lines: [blank(Date.now())], note: "" });
    } else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <Card>
        <div className="space-y-4">
          {done && <p className="rounded-[18px] bg-good-bg px-4 py-3 text-good-ink">{done} is on the floor.</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FSelect label="From" required options={options} value={v.fromId} onChange={(fromId) => form.set({ fromId, lines: [blank(Date.now())] })} error={errors.fromId} />
            <FSelect label="To" required options={options} {...form.f("toId")} />
          </div>
          <StockLines locationId={v.fromId} lines={v.lines} errors={errors} onChange={(lines) => form.set({ lines })} />
          <FArea label="Note" {...form.f("note")} />
          <FormError message={errors[""] ?? errors.lines} />
          <Button variant="dark" className="h-12 w-full justify-center" onClick={save}>
            Issue
          </Button>
        </div>
      </Card>
      {x.mine.length > 0 && (
        <section>
          <h2 className="mb-2 text-[15px] font-medium">Issued by you today</h2>
          <ul className="divide-y divide-line rounded-[20px] bg-white px-4 shadow-card">
            {x.mine.map(({ t, what, qty, uom }) => (
              <li key={t.id} className="flex items-baseline justify-between gap-3 py-3">
                <span className="min-w-0">
                  <span className="block font-medium">{t.number}</span>
                  <span className="block truncate text-[13px] text-muted">{what.join(", ")}</span>
                </span>
                <span className="tnum flex-none text-right text-[13.5px]">{fmtQu(qty, uom)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
