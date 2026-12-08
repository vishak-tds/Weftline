"use client";

import { useState } from "react";
import { Building2, MapPin, Pencil, Plus } from "lucide-react";
import { BUILT_MILESTONE, DEPTS, DEPT_INFO, MODULES } from "@/config/modules";
import { saveEntity, saveLocation, saveUnit, setFinanceMode, setModule } from "@/domain/org/commands";
import { USE_NAME } from "@/domain/org/places";
import type { Entity, Location, Unit } from "@/domain/schema";
import { Button, Card, CardHead, Drawer, Field, Pill, Round, Segmented, Toggle } from "@/ui/kit";
import { formKeys } from "@/ui/form";
import { List } from "@/ui/list";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";

/* ---------- company ---------- */
export function Company() {
  const { tenant } = useMe();
  const can = useCan();
  const run = useRun();
  const edit = can("settings", "edit");
  const { entities, units } = useQuery((r) => ({ entities: r.all("entities").filter((e) => e.tenantId === tenant.id), units: r.all("units") }), [tenant.id]);
  const [editing, setEditing] = useState<Entity>();
  return (
    <div className="space-y-4 md:space-y-5">
      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2">
        {entities.map((e) => (
          <Card key={e.id}>
            <CardHead
              icon={<Building2 />}
              title={e.name}
              sub={`${e.code} · ${count(units.filter((u) => u.entityId === e.id).length)}`}
              action={
                edit && (
                  <Round label={`Edit ${e.name}`} onClick={() => setEditing(e)}>
                    <Pencil size={15} />
                  </Round>
                )
              }
            />
            <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-[14px] sm:grid-cols-2">
              <Pair k="PAN (placeholder)" v={e.pan} />
              <Pair k="CIN" v={e.cin} />
              <Pair k="Registered address" v={e.address} wide />
            </dl>
          </Card>
        ))}
      </div>

      <Card>
        <CardHead title="Finance" sub="Choose per company. Export to Tally is added with the finance modules." />
        <Segmented
          label="Finance mode"
          value={tenant.financeMode}
          onChange={(mode) => edit && run(setFinanceMode, { mode }, "Finance mode changed.")}
          options={[
            { value: "books", label: "Full books" },
            { value: "tally", label: "Tally export" },
            { value: "both", label: "Both" },
          ]}
        />
      </Card>

      <Card>
        <CardHead title="Modules" sub="Switched-off modules leave navigation and search for everyone in the company." />
        <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
          {MODULES.map((m) => {
            const on = tenant.modules.includes(m.id);
            const built = m.milestone <= BUILT_MILESTONE;
            const fixed = ["overview", "settings", "masters"].includes(m.id);
            return (
              <li key={m.id} className="flex items-center justify-between gap-3 border-b border-line py-2.5">
                <span className="min-w-0">
                  <span className="block truncate">{m.name}</span>
                  <span className="block text-[12.5px] text-muted">{fixed ? "Always on" : built ? "Available" : `Arrives in milestone ${m.milestone}`}</span>
                </span>
                <Toggle label={m.name} checked={on} disabled={!edit || fixed} onChange={(v) => run(setModule, { module: m.id, on: v }, `${m.name} switched ${v ? "on" : "off"}.`)} />
              </li>
            );
          })}
        </ul>
      </Card>
      <Drawer open={!!editing} onClose={() => setEditing(undefined)} title="Edit company">
        {editing && <EntityForm e={editing} onDone={() => setEditing(undefined)} />}
      </Drawer>
    </div>
  );
}
const count = (n: number): string => `${n} ${n === 1 ? "unit" : "units"}`;
function Pair({ k, v, wide }: { k: string; v: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <dt className="text-[12.5px] text-muted">{k}</dt>
      <dd>{v || "–"}</dd>
    </div>
  );
}
function EntityForm({ e, onDone }: { e: Entity; onDone: () => void }) {
  const run = useRun();
  const [v, setV] = useState({ id: e.id, name: e.name, pan: e.pan, cin: e.cin, address: e.address });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => {
    const res = run(saveEntity, v, "Company saved.");
    if (res.ok) onDone();
    else setErrors(res.fields);
  };
  return (
    <form noValidate className="grid grid-cols-1 gap-4" onSubmit={(x) => (x.preventDefault(), save())} onKeyDown={formKeys(save)}>
      {(
        [
          ["name", "Name"],
          ["pan", "PAN"],
          ["cin", "CIN"],
          ["address", "Registered address"],
        ] as const
      ).map(([k, label]) => (
        <Field key={k} label={label} required={k !== "cin"} error={errors[k]}>
          {(p) => <input {...p} className="input" value={v[k]} onChange={(x) => setV({ ...v, [k]: x.target.value })} />}
        </Field>
      ))}
      <p className="text-[13px] text-muted">Demo identity numbers are placeholders that cannot belong to a real taxpayer.</p>
      <div>
        <Button variant="dark" type="submit">
          Save
        </Button>
      </div>
    </form>
  );
}

/* ---------- units and locations ---------- */
type UnitDraft = Omit<Unit, "tenantId">;
type LocDraft = Omit<Location, "tenantId">;
export function Units() {
  const { tenant } = useMe();
  const can = useCan();
  const edit = can("settings", "edit");
  const d = useQuery(
    (r) => ({
      units: r.all("units").filter((u) => u.tenantId === tenant.id),
      entities: r.all("entities").filter((e) => e.tenantId === tenant.id),
      locations: r
        .all("locations")
        .filter((l) => l.tenantId === tenant.id)
        .map((l) => ({ l, unit: r.get("units", l.unitId)?.name ?? "", lines: r.by("stockBals", "location", l.id).filter((b) => b.qty !== 0).length })),
    }),
    [tenant.id],
  );
  const [unit, setUnit] = useState<UnitDraft>();
  const [loc, setLoc] = useState<LocDraft>();
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[20px] font-light">Units</h2>
        {edit && (
          <Button variant="dark" small onClick={() => setUnit({ id: "", code: "", name: "", entityId: d.entities[0]?.id ?? "", dept: "spinning", city: "", state: "", stateCode: "", gstin: "", shifts: ["A", "B", "C"], active: true })}>
            <Plus size={15} aria-hidden /> New unit
          </Button>
        )}
      </div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {d.units.map((u) => (
          <li key={u.id}>
            <Card className="h-full" data-dept={u.dept}>
              <CardHead
                icon={<MapPin />}
                title={u.name}
                sub={`${u.code} · ${u.dept === "office" ? "Office" : DEPT_INFO[u.dept].name}`}
                action={
                  edit && (
                    <Round label={`Edit ${u.name}`} onClick={() => setUnit({ ...u })}>
                      <Pencil size={15} />
                    </Round>
                  )
                }
              />
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[14px]">
                <Pair k="Place" v={`${u.city}, ${u.state}`} />
                <Pair k="Company" v={d.entities.find((e) => e.id === u.entityId)?.code ?? ""} />
                <Pair k="GSTIN (placeholder)" v={u.gstin} />
                <Pair k="Shifts" v={u.shifts.join(", ")} />
              </dl>
              {!u.active && <Pill className="mt-3">Closed</Pill>}
            </Card>
          </li>
        ))}
      </ul>
      <h2 className="pt-2 text-[20px] font-light">Locations</h2>
      <List
        rows={d.locations}
        rowKey={(x) => x.l.id}
        rowLabel={(x) => x.l.name}
        searchHint="Search locations"
        onOpen={edit ? (x) => setLoc({ ...x.l }) : undefined}
        exportName={can("settings", "export") ? "locations" : undefined}
        filters={[{ key: "unit", label: "Unit", options: d.units.map((u) => ({ value: u.id, label: u.name })), test: (x, v) => x.l.unitId === v }]}
        columns={[
          { key: "code", label: "Code", value: (x) => x.l.code },
          { key: "name", label: "Location", value: (x) => x.l.name },
          { key: "unit", label: "Unit", value: (x) => x.unit },
          { key: "kind", label: "Kind", value: (x) => LOC_KIND[x.l.kind], wideOnly: true },
          { key: "use", label: "Used for", value: (x) => (x.l.use ? USE_NAME[x.l.use] : "–"), roomy: true },
          { key: "lines", label: "Stock lines", right: true, value: (x) => x.lines },
          { key: "active", label: "Record", value: (x) => (x.l.active ? "Open" : "Closed"), wideOnly: true },
        ]}
        actions={
          edit && (
            <Button variant="dark" small className="!h-10" onClick={() => setLoc({ id: "", unitId: d.units[0]?.id ?? "", code: "", name: "", kind: "store", use: "", active: true })}>
              <Plus size={16} aria-hidden /> New location
            </Button>
          )
        }
      />
      <Drawer open={!!unit} onClose={() => setUnit(undefined)} title={unit?.id ? `Edit ${unit.name}` : "New unit"}>
        {unit && <UnitForm key={unit.id} draft={unit} entities={d.entities} onDone={() => setUnit(undefined)} />}
      </Drawer>
      <Drawer open={!!loc} onClose={() => setLoc(undefined)} title={loc?.id ? `Edit ${loc.name}` : "New location"}>
        {loc && <LocForm key={loc.id} draft={loc} units={d.units} onDone={() => setLoc(undefined)} />}
      </Drawer>
    </div>
  );
}
const LOC_KIND: Record<Location["kind"], string> = { store: "Store", wip: "Work in progress", qc: "Inspection", transit: "In transit", party: "At a party" };

function UnitForm({ draft, entities, onDone }: { draft: UnitDraft; entities: Entity[]; onDone: () => void }) {
  const run = useRun();
  const [v, setV] = useState(draft);
  const [shifts, setShifts] = useState(draft.shifts.join(", "));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => {
    const res = run(
      saveUnit,
      {
        id: v.id,
        name: v.name,
        code: v.code,
        entityId: v.entityId,
        dept: v.dept,
        city: v.city,
        state: v.state,
        stateCode: v.stateCode,
        gstin: v.gstin,
        active: v.active,
        shifts: shifts
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      },
      "Unit saved.",
    );
    if (res.ok) onDone();
    else setErrors(res.fields);
  };
  const text = (k: "code" | "name" | "city" | "state" | "stateCode" | "gstin", label: string, required = true) => (
    <Field label={label} required={required} error={errors[k]}>
      {(p) => <input {...p} className="input" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}
    </Field>
  );
  return (
    <form noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)}>
      {text("name", "Name")}
      {text("code", "Code")}
      <Field label="Company" required>
        {(p) => (
          <select {...p} className="input" value={v.entityId} onChange={(e) => setV({ ...v, entityId: e.target.value })}>
            {entities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Department" required error={errors.dept}>
        {(p) => (
          <select {...p} className="input" value={v.dept} onChange={(e) => setV({ ...v, dept: e.target.value as Unit["dept"] })}>
            {DEPTS.map((x) => (
              <option key={x} value={x}>
                {DEPT_INFO[x].name}
              </option>
            ))}
            <option value="office">Office</option>
          </select>
        )}
      </Field>
      {text("city", "City")}
      {text("state", "State")}
      {text("stateCode", "GST state code")}
      {text("gstin", "GSTIN", false)}
      <Field label="Shifts" required hint="Separate with commas" error={errors.shifts}>
        {(p) => <input {...p} className="input" value={shifts} onChange={(e) => setShifts(e.target.value)} />}
      </Field>
      <Field label="Open for use">
        {() => (
          <span className="flex h-10 items-center">
            <Toggle label="Open for use" checked={v.active} onChange={(active) => setV({ ...v, active })} />
          </span>
        )}
      </Field>
      <div className="sm:col-span-2">
        <Button variant="dark" type="submit">
          Save
        </Button>
      </div>
    </form>
  );
}

function LocForm({ draft, units, onDone }: { draft: LocDraft; units: Unit[]; onDone: () => void }) {
  const run = useRun();
  const [v, setV] = useState(draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => {
    const res = run(saveLocation, { id: v.id, unitId: v.unitId, code: v.code, name: v.name, kind: v.kind, use: v.use, active: v.active }, "Location saved.");
    if (res.ok) onDone();
    else setErrors(res.fields);
  };
  return (
    <form noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)}>
      <Field label="Name" required error={errors.name}>
        {(p) => <input {...p} className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}
      </Field>
      <Field label="Code" required error={errors.code}>
        {(p) => <input {...p} className="input" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} />}
      </Field>
      <Field label="Unit" required error={errors.unitId}>
        {(p) => (
          <select {...p} className="input" value={v.unitId} onChange={(e) => setV({ ...v, unitId: e.target.value })}>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Kind" required>
        {(p) => (
          <select {...p} className="input" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as Location["kind"] })}>
            {Object.entries(LOC_KIND).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Used for" hint="Where the screens put goods of this kind in the unit" error={errors.use}>
        {(p) => (
          <select {...p} className="input" value={v.use} onChange={(e) => setV({ ...v, use: e.target.value as LocDraft["use"] })}>
            <option value="">Nothing in particular</option>
            {Object.entries(USE_NAME).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Open for use">
        {() => (
          <span className="flex h-10 items-center">
            <Toggle label="Open for use" checked={v.active} onChange={(active) => setV({ ...v, active })} />
          </span>
        )}
      </Field>
      <div className="sm:col-span-2">
        <Button variant="dark" type="submit">
          Save
        </Button>
      </div>
    </form>
  );
}
