"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { formValues, type Field as FieldDef, type MasterDef, type Option } from "@/domain/masters/defs";
import { saveMaster, setMasterActive } from "@/domain/masters/commands";
import type { Item, Master, Party } from "@/domain/schema";
import { fmtMoney, fmtQty } from "@/engine/num";
import { fmtMoment } from "@/engine/dates";
import { Button, ButtonLink, Drawer, Empty, Field, Modal, Pill, Round, Segmented, Toggle, cx } from "@/ui/kit";
import { Choices, NumInput, formKeys } from "@/ui/form";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";

type Values = Record<string, unknown>;

function blank(def: MasterDef): Values {
  const v: Values = {};
  for (const f of def.fields) {
    if (f.type === "multi" || f.type === "refs") v[f.key] = [];
    else if (f.type === "bool") v[f.key] = false;
    else if (f.type === "hex") v[f.key] = "#8a97a8";
  }
  if (def.id === "parties") Object.assign(v, { country: "India", currency: "INR" });
  return v;
}

export function RecordDrawer({ def, row, open, onClose }: { def: MasterDef; row?: Master; open: boolean; onClose: () => void }) {
  return (
    <Drawer open={open} onClose={onClose} width={820} title={row ? row.name : `New ${def.singular}`} sub={row ? <RecordSub def={def} row={row} /> : undefined}>
      {open && <RecordBody key={row?.id ?? "new"} def={def} row={row} onClose={onClose} />}
    </Drawer>
  );
}

function RecordSub({ def, row }: { def: MasterDef; row: Master }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="tnum">{row.code}</span>
      {!row.active && <Pill tone="plain">Closed</Pill>}
      {def.id === "parties" && <PartyPill p={row as Party} />}
    </span>
  );
}
export function PartyPill({ p }: { p: Party }) {
  return p.status === "approved" ? <Pill tone="good">Approved</Pill> : p.status === "pending" ? <Pill tone="warn">Waiting for approval</Pill> : <Pill tone="bad">Blocked</Pill>;
}

function RecordBody({ def, row, onClose }: { def: MasterDef; row?: Master; onClose: () => void }) {
  const can = useCan();
  const run = useRun();
  const editable = can("masters", "edit");
  const start = useMemo(() => (row ? formValues(row) : blank(def)), [row, def]);
  const [values, setValues] = useState<Values>(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [view, setView] = useState<"details" | "stock" | "history">("details");
  const [closing, setClosing] = useState(false);
  const set = (key: string, v: unknown) => {
    setValues((s) => ({ ...s, [key]: v }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)));
  };
  const save = () => {
    if (!editable) return;
    const res = run(saveMaster, { master: def.id, id: row?.id ?? "", values: Object.fromEntries(def.fields.map((f) => [f.key, values[f.key]])) }, `${def.singular.charAt(0).toUpperCase()}${def.singular.slice(1)} saved.`);
    if (res.ok) onClose();
    else setErrors(res.fields);
  };
  const sections = useMemo(() => {
    const m = new Map<string, FieldDef[]>();
    for (const f of def.fields) {
      const s = f.section ?? "Details";
      m.set(s, [...(m.get(s) ?? []), f]);
    }
    return [...m.entries()];
  }, [def]);
  const derived = def.derived?.(values);
  const isItem = def.table === "items";

  return (
    <div className="flex min-h-full flex-col">
      {row && (
        <div className="mb-5">
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            options={[{ value: "details" as const, label: "Details" }, ...(isItem ? [{ value: "stock" as const, label: "Stock" }] : []), { value: "history" as const, label: "History" }]}
          />
        </div>
      )}
      {view === "details" && (
        <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="flex-1">
          {def.id === "parties" && row && (row as Party).status === "pending" && (
            <p className="mb-5 rounded-2xl bg-warn-bg px-4 py-3 text-warn-ink">This party cannot be used until it is approved. Open Approvals to see where the request stands.</p>
          )}
          <div className={cx(derived && "lg:grid lg:grid-cols-[minmax(0,1fr)_220px] lg:gap-6")}>
            <fieldset disabled={!editable} className="min-w-0 space-y-7">
              {sections.map(([name, fields]) => (
                <div key={name}>
                  {sections.length > 1 && <h3 className="mb-3 text-[15px] font-medium">{name}</h3>}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {fields.map((f) => (
                      <FieldInput key={f.key} f={f} value={values[f.key]} error={errors[f.key]} onChange={(v) => set(f.key, v)} />
                    ))}
                  </div>
                </div>
              ))}
            </fieldset>
            {derived && (
              <aside className="mt-7 h-fit rounded-[20px] bg-well p-5 lg:mt-0" aria-live="polite">
                <h3 className="mb-3 text-[15px] font-medium">Worked out</h3>
                <dl className="space-y-3">
                  {derived.map((d) => (
                    <div key={d.label}>
                      <dt className="text-[12.5px] text-muted">{d.label}</dt>
                      <dd className="num tnum text-[20px] leading-tight">{d.value}</dd>
                      {d.note && <dd className="text-[12px] text-muted">{d.note}</dd>}
                    </div>
                  ))}
                </dl>
              </aside>
            )}
          </div>
          <div className="sticky -bottom-6 -mx-6 mt-8 -mb-6 flex flex-wrap items-center gap-2 border-t border-line bg-white px-6 py-4">
            {editable ? (
              <>
                <Button variant="dark" type="submit">
                  Save
                </Button>
                <Button onClick={onClose}>Cancel</Button>
                {row && (
                  <Button variant="ghost" className="ml-auto" onClick={() => (row.active ? setClosing(true) : run(setMasterActive, { master: def.id, id: row.id, active: true }, `${row.name} reopened.`))}>
                    {row.active ? "Close record" : "Reopen record"}
                  </Button>
                )}
              </>
            ) : (
              <p className="text-muted">Your role can see this record but not change it.</p>
            )}
            {def.id === "parties" && row && (row as Party).status === "pending" && <ButtonLink href="/approvals">Open approvals</ButtonLink>}
          </div>
        </form>
      )}
      {view === "stock" && row && <Stock item={row as Item} />}
      {view === "history" && row && <History id={row.id} />}
      {row && (
        <Modal
          open={closing}
          onClose={() => setClosing(false)}
          title={`Close ${row.name}?`}
          footer={
            <>
              <Button onClick={() => setClosing(false)}>Keep it open</Button>
              <Button
                variant="dark"
                onClick={() => {
                  setClosing(false);
                  if (run(setMasterActive, { master: def.id, id: row.id, active: false }, `${row.name} closed.`).ok) onClose();
                }}
              >
                Close record
              </Button>
            </>
          }
        >
          <p>It stays on past documents but can no longer be chosen on new ones. You can reopen it later.</p>
        </Modal>
      )}
    </div>
  );
}

function useOptions(f: FieldDef): Option[] {
  const { tenant } = useMe();
  return useQuery(
    (r) => {
      if (f.type !== "ref" && f.type !== "refs" && f.type !== "codeRef") return [];
      const rows = (r.all(f.table) as unknown as Master[]).filter((x) => x.tenantId === tenant.id && (x.active ?? true) && (f.where?.(x) ?? true));
      return rows.map((x) => ({ value: f.type === "codeRef" ? x.code : x.id, label: x.code === x.name ? x.name : `${x.code} · ${x.name}` })).sort((a, b) => a.label.localeCompare(b.label, "en-IN", { numeric: true }));
    },
    [f, tenant.id],
  );
}

function FieldInput({ f, value, error, onChange }: { f: FieldDef; value: unknown; error?: string; onChange: (v: unknown) => void }) {
  const options = useOptions(f);
  const numeric = { value: value as number | undefined, onChange };
  return (
    <Field label={f.label} hint={f.hint} error={error} required={f.required} wide={f.wide}>
      {(p) => {
        switch (f.type) {
          case "text":
            return <input {...p} className="input" autoComplete="off" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
          case "textarea":
            return <textarea {...p} className="input" rows={3} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
          case "int":
          case "dec":
            return <NumInput {...p} {...numeric} scale={f.scale ?? 1} dp={f.scale ? 2 : undefined} unit={f.unit} />;
          case "milli":
            return <NumInput {...p} {...numeric} scale={1000} unit={f.unit} />;
          case "money":
            return <NumInput {...p} {...numeric} scale={100} dp={2} unit="₹" />;
          case "percent":
            return <NumInput {...p} {...numeric} scale={100} dp={2} unit="%" />;
          case "bool":
            return (
              <span className="flex h-10 items-center gap-3">
                <Toggle checked={value === true} onChange={onChange} label={f.label} />
                <span>{value === true ? "Yes" : "No"}</span>
              </span>
            );
          case "hex":
            return (
              <span className="flex gap-2">
                <input type="color" aria-label={`${f.label}, picker`} value={/^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : "#cccccc"} onChange={(e) => onChange(e.target.value)} className="h-10 w-14 flex-none rounded-xl border border-line-2 bg-white p-1" />
                <input {...p} className="input tnum" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />
              </span>
            );
          case "select":
          case "ref":
          case "codeRef": {
            const list = f.type === "select" ? f.options : options;
            const v = (value as string) ?? "";
            return (
              <select {...p} className="input" value={v} onChange={(e) => onChange(e.target.value)}>
                <option value="">Choose</option>
                {v && !list.some((o) => o.value === v) && <option value={v}>{v} (closed)</option>}
                {list.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            );
          }
          case "multi":
            return <Choices id={p.id} value={(value as string[]) ?? []} options={f.options} onChange={onChange} />;
          case "refs":
            return <Steps id={p.id} value={(value as string[]) ?? []} options={options} onChange={onChange} />;
        }
      }}
    </Field>
  );
}

/** An ordered list: add from the menu, move with the arrows. */
function Steps({ id, value, options, onChange }: { id: string; value: string[]; options: Option[]; onChange: (v: string[]) => void }) {
  const label = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const move = (i: number, by: number) => {
    const next = [...value];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x!);
    onChange(next);
  };
  return (
    <div className="rounded-[18px] border border-line p-2">
      <ol className="space-y-1">
        {value.map((v, i) => (
          <li key={`${v}-${i}`} className="flex items-center gap-2 rounded-xl bg-well py-1.5 pr-1.5 pl-3">
            <span className="tnum w-5 text-[13px] text-muted">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{label(v)}</span>
            <Round label={`Move ${label(v)} up`} className="!size-8" disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUp size={14} />
            </Round>
            <Round label={`Move ${label(v)} down`} className="!size-8" disabled={i === value.length - 1} onClick={() => move(i, 1)}>
              <ArrowDown size={14} />
            </Round>
            <Round label={`Remove ${label(v)}`} className="!size-8" onClick={() => onChange(value.filter((_, k) => k !== i))}>
              <X size={14} />
            </Round>
          </li>
        ))}
      </ol>
      <label className="mt-2 flex items-center gap-2 px-1">
        <Plus size={16} className="text-muted" aria-hidden />
        <span className="sr-only">Add a step</span>
        <select id={id} className="input" value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">Add a step</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function Stock({ item }: { item: Item }) {
  const rows = useQuery(
    (r) =>
      r
        .by("stockBals", "item", item.id)
        .filter((b) => b.qty !== 0)
        .map((b) => ({ b, loc: r.get("locations", b.locationId), lot: r.get("lots", b.lotId), unit: r.get("units", b.unitId), owner: b.ownerId === "own" ? "Own" : (r.get("parties", b.ownerId)?.name ?? "Party") })),
    [item.id],
  );
  if (rows.length === 0) return <Empty title="No stock">Nothing is held of {item.name}.</Empty>;
  const total = rows.reduce((a, x) => ({ qty: a.qty + x.b.qty, value: a.value + x.b.value }), { qty: 0, value: 0 });
  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Figure label="On hand" value={`${fmtQty(total.qty)} ${item.uom}`} />
        <Figure label="Value at cost" value={fmtMoney(total.value)} />
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="tbl">
          <thead>
            <tr>
              <th>Location</th>
              <th>Lot</th>
              <th>Owner</th>
              <th className="r">Quantity</th>
              <th className="r">Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ b, loc, lot, unit, owner }) => (
              <tr key={b.id}>
                <td>
                  {loc?.name} <span className="text-muted">· {unit?.name}</span>
                </td>
                <td>{lot?.code ?? "–"}</td>
                <td>{owner}</td>
                <td className="r">
                  {fmtQty(b.qty)} {item.uom}
                </td>
                <td className="r">{fmtMoney(b.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[18px] bg-well px-4 py-3">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="num tnum text-[22px]">{value}</p>
    </div>
  );
}

export function History({ id }: { id: string }) {
  const rows = useQuery((r) => [...r.by("audit", "ref", id)].sort((a, b) => b.seq - a.seq).map((a) => ({ a, by: r.get("users", a.userId)?.name ?? "System" })), [id]);
  if (rows.length === 0) return <Empty title="No changes yet" />;
  return (
    <ol className="space-y-4 border-l border-line-2 pl-5">
      {rows.map(({ a, by }) => (
        <li key={a.id} className="relative">
          <span className="absolute top-1.5 -left-[25px] size-2 rounded-full bg-deep ring-4 ring-white" aria-hidden />
          <p>{a.summary}</p>
          <p className="text-[13px] text-muted">
            {by} · {fmtMoment(a.at)}
          </p>
        </li>
      ))}
    </ol>
  );
}
