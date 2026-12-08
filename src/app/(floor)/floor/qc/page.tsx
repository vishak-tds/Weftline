"use client";

import { useState } from "react";
import { Camera } from "lucide-react";
import { fmtMoment } from "@/engine/dates";
import { raiseCheck } from "@/domain/floor/commands";
import { findPkg } from "@/domain/inventory/packages";
import type { Unit } from "@/domain/schema";
import { Button, Card } from "@/ui/kit";
import { FArea, FPick, FText, useForm } from "@/ui/fields";
import { BigRow, FloorPage, NoFloor, useFloorUnit } from "@/ui/floor";
import { machineOptions } from "@/ui/make";
import { FormError, useParam } from "@/ui/parts";
import { PhotoInput } from "@/ui/photo";
import { useDb, useMe, useQuery, useRun } from "@/ui/provider";

export default function QcPage() {
  const unit = useFloorUnit();
  return (
    <FloorPage title="Quality photo" sub="Show a fault to the quality team." access="qc">
      {unit ? <Qc unit={unit} /> : <NoFloor />}
    </FloorPage>
  );
}
function Qc({ unit }: { unit: Unit }) {
  const db = useDb();
  const run = useRun();
  const { tenant, user } = useMe();
  const [pkg] = useParam("pkg");
  const [done, setDone] = useState("");
  const x = useQuery(
    (r) => ({
      machines: r.by("machines", "unit", unit.id).filter((m) => m.active && m.dept === unit.dept),
      defects: r.all("defects").filter((d) => d.active && d.dept === unit.dept),
      mine: r
        .by("floorChecks", "dept", unit.dept)
        .filter((c) => c.by === user.id)
        .sort((a, b) => (a.at < b.at ? 1 : -1))
        .slice(0, 8),
    }),
    [unit.id, unit.dept, user.id],
  );
  const start = { machineId: "", code: pkg, defectId: "", what: "", photo: "" };
  const form = useForm(start);
  const { v } = form;
  const save = () => {
    const k = v.code.trim() ? findPkg(db, tenant.id, v.code) : undefined;
    if (v.code.trim() && !k) return form.setErrors({ code: "No package has this code." });
    const res = run(raiseCheck, { unitId: unit.id, machineId: v.machineId, pkgId: k?.id ?? "", defectId: v.defectId, what: v.what, photo: v.photo }, "Sent to the quality team.");
    if (res.ok) {
      setDone(res.out.number);
      form.reset({ ...start, code: "" });
    } else form.setErrors({ ...res.fields, code: res.fields.pkgId ?? "", "": res.message });
  };
  return (
    <div className="space-y-5">
      <Card>
        <div className="space-y-4">
          {done && <p className="rounded-[18px] bg-good-bg px-4 py-3 text-good-ink">{done} is with the quality team.</p>}
          <PhotoInput value={v.photo} onChange={(photo) => form.set({ photo })} />
          <FArea label="What you saw" required rows={3} {...form.f("what")} />
          <FPick label="Fault" clearable placeholder="Not sure" options={x.defects.map((d) => ({ value: d.id, label: d.name, note: d.severity }))} {...form.f("defectId")} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FPick label="Machine" clearable placeholder="None" options={machineOptions(x.machines)} {...form.f("machineId")} />
            <FText label="Package code" placeholder="Roll, beam or bag" {...form.f("code")} />
          </div>
          <FormError message={form.errors[""] ?? form.errors.photo} />
          <Button variant="dark" className="h-12 w-full justify-center" onClick={save}>
            <Camera size={17} aria-hidden /> Send to quality
          </Button>
        </div>
      </Card>
      {x.mine.length > 0 && (
        <section>
          <h2 className="mb-2 text-[15px] font-medium">Sent by you</h2>
          <ul className="space-y-2">
            {x.mine.map((c) => (
              <li key={c.id}>
                <BigRow href={`/make/checks?id=${c.id}`} tone={c.status === "open" ? "warn" : undefined} icon={<Camera size={18} aria-hidden />} title={c.what} note={`${c.number}, ${fmtMoment(c.at)}. ${c.status === "open" ? "Open" : `Closed: ${c.action}`}`} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
