"use client";

import { useState } from "react";
import { CalendarPlus, Lock, LockOpen, MonitorSmartphone, RotateCcw } from "lucide-react";
import { ACTION_NAME, MODULES } from "@/config/modules";
import { lockPeriod, saveApprovalRule, saveSeries, unlockPeriod } from "@/domain/org/commands";
import type { ApprovalRule, NumberSeries } from "@/domain/schema";
import { SEED_VERSION } from "@/seed/version";
import { addDays, fmtDay, fmtMoment, fmtMonth, fyOf, monthStart } from "@/engine/dates";
import { fmtInt } from "@/engine/num";
import { Button, Card, CardHead, Field, Modal, Pill, Segmented, Toggle } from "@/ui/kit";
import { NumInput } from "@/ui/form";
import { List } from "@/ui/list";
import { useUi } from "@/ui/frame";
import { useCan, useDb, useMe, useQuery, useRun } from "@/ui/provider";

/* ---------- approval rules ---------- */
export function ApprovalRules() {
  const { tenant } = useMe();
  const { rules, roles } = useQuery((r) => ({ rules: r.all("approvalRules").filter((x) => x.tenantId === tenant.id), roles: r.all("roles").filter((x) => x.tenantId === tenant.id) }), [tenant.id]);
  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-muted">When several rules match, the one with the highest value decides who approves. Rules for orders, purchases and payments appear as those modules arrive.</p>
      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {rules.map((rule) => (
          <li key={rule.id}>
            <RuleCard rule={rule} roles={roles} />
          </li>
        ))}
      </ul>
    </div>
  );
}
function RuleCard({ rule, roles }: { rule: ApprovalRule; roles: { id: string; name: string }[] }) {
  const can = useCan();
  const run = useRun();
  const edit = can("settings", "edit");
  const [v, setV] = useState({ id: rule.id, always: rule.always, minAmount: rule.minAmount, roleId: rule.roleId, active: rule.active });
  const dirty = v.always !== rule.always || v.minAmount !== rule.minAmount || v.roleId !== rule.roleId || v.active !== rule.active;
  return (
    <Card className="h-full">
      <CardHead title={rule.label} action={<Toggle label={`${rule.label} in use`} checked={v.active} disabled={!edit} onChange={(active) => setV({ ...v, active })} />} />
      <fieldset disabled={!edit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Ask for approval">
          {() => (
            <Segmented
              label="When"
              value={v.always ? "always" : "above"}
              onChange={(x) => setV({ ...v, always: x === "always" })}
              options={[
                { value: "always", label: "Always" },
                { value: "above", label: "Above a value" },
              ]}
            />
          )}
        </Field>
        <Field label="Value" hint={v.always ? "Not used when always" : undefined}>
          {(p) => <NumInput {...p} value={v.minAmount} disabled={v.always} onChange={(x) => setV({ ...v, minAmount: x ?? 0 })} scale={100} dp={2} unit="₹" />}
        </Field>
        <Field label="Decided by" wide>
          {(p) => (
            <select {...p} className="input" value={v.roleId} onChange={(e) => setV({ ...v, roleId: e.target.value })}>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </fieldset>
      {edit && (
        <div className="mt-4 flex justify-end">
          <Button variant="dark" small disabled={!dirty} onClick={() => run(saveApprovalRule, v, "Rule saved.")}>
            Save
          </Button>
        </div>
      )}
    </Card>
  );
}

/* ---------- numbering ---------- */
export function Numbering() {
  const { tenant, today } = useMe();
  const { series, entities } = useQuery((r) => ({ series: r.all("series").filter((s) => s.tenantId === tenant.id), entities: r.all("entities").filter((e) => e.tenantId === tenant.id) }), [tenant.id]);
  return (
    <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {series.map((s) => (
        <li key={s.id}>
          <SeriesCard s={s} fy={fyOf(today)} entities={entities} />
        </li>
      ))}
    </ul>
  );
}
function SeriesCard({ s, fy, entities }: { s: NumberSeries; fy: string; entities: { id: string; code: string }[] }) {
  const can = useCan();
  const run = useRun();
  const edit = can("settings", "edit");
  const [prefix, setPrefix] = useState(s.prefix);
  const [width, setWidth] = useState<number | undefined>(s.width);
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <Card className="h-full">
      <CardHead title={s.label} sub="Restarts each financial year, separately for each company" />
      <fieldset disabled={!edit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Prefix" error={errors.prefix}>
          {(p) => <input {...p} className="input" value={prefix} onChange={(e) => (setPrefix(e.target.value.toUpperCase()), setErrors({}))} />}
        </Field>
        <Field label="Digits" error={errors.width} hint="3 to 8">
          {(p) => <NumInput {...p} value={width} onChange={(v) => (setWidth(v), setErrors({}))} />}
        </Field>
      </fieldset>
      <dl className="mt-4 space-y-2">
        {entities.map((e) => (
          <div key={e.id} className="flex justify-between gap-3 text-[14px]">
            <dt className="text-muted">Next for {e.code}</dt>
            <dd className="tnum">
              {prefix}/{fy}/{String(s.next[`${e.id}|${fy}`] ?? 1).padStart(Math.min(8, Math.max(1, width ?? s.width)), "0")}
            </dd>
          </div>
        ))}
      </dl>
      {edit && (
        <div className="mt-4 flex justify-end">
          <Button
            variant="dark"
            small
            disabled={prefix === s.prefix && width === s.width}
            onClick={() => {
              const res = run(saveSeries, { id: s.id, prefix, width: width ?? 0 }, "Numbering saved.");
              if (!res.ok) setErrors(res.fields);
            }}
          >
            Save
          </Button>
        </div>
      )}
    </Card>
  );
}

/* ---------- periods ---------- */
export function Periods() {
  const { tenant, today } = useMe();
  const can = useCan();
  const run = useRun();
  const { entities, locks, users } = useQuery(
    (r) => ({ entities: r.all("entities").filter((e) => e.tenantId === tenant.id), locks: r.all("periodLocks").filter((l) => l.tenantId === tenant.id), users: Object.fromEntries(r.all("users").map((u) => [u.id, u.name])) }),
    [tenant.id],
  );
  const [unlocking, setUnlocking] = useState<{ id: string; label: string }>();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const months: string[] = [];
  let d = monthStart(today);
  while (d.slice(0, 7) >= tenant.goLive.slice(0, 7)) {
    months.push(d.slice(0, 7));
    d = monthStart(addDays(d, -1));
  }
  return (
    <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2">
      {entities.map((e) => (
        <Card key={e.id}>
          <CardHead title={e.name} sub="A locked month refuses every entry dated in it" />
          <ul className="divide-y divide-line">
            {months.map((m) => {
              const lock = locks.find((l) => l.entityId === e.id && l.month === m);
              const current = m === today.slice(0, 7);
              return (
                <li key={m} className="flex items-center justify-between gap-3 py-2.5">
                  <span>
                    <span className="block">{fmtMonth(m)}</span>
                    <span className="block text-[12.5px] text-muted">{lock ? `${users[lock.lockedBy] ?? ""}, ${fmtMoment(lock.at)}` : current ? "Current month" : "Open for entries"}</span>
                  </span>
                  {lock ? (
                    <span className="flex items-center gap-2">
                      <Pill tone="plain">
                        <Lock size={12} aria-hidden /> Locked
                      </Pill>
                      {can("settings", "cancel") && (
                        <Button small variant="ghost" onClick={() => (setReason(""), setError(undefined), setUnlocking({ id: lock.id, label: `${fmtMonth(m)} for ${e.name}` }))}>
                          <LockOpen size={14} aria-hidden /> Unlock
                        </Button>
                      )}
                    </span>
                  ) : (
                    !current &&
                    can("settings", "post") && (
                      <Button small onClick={() => run(lockPeriod, { entityId: e.id, month: m }, `${fmtMonth(m)} locked.`)}>
                        <Lock size={14} aria-hidden /> Lock
                      </Button>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      <Modal
        open={!!unlocking}
        onClose={() => setUnlocking(undefined)}
        title={`Unlock ${unlocking?.label}?`}
        footer={
          <>
            <Button onClick={() => setUnlocking(undefined)}>Keep it locked</Button>
            <Button
              variant="dark"
              onClick={() => {
                const res = run(unlockPeriod, { id: unlocking!.id, reason }, "Month unlocked.");
                if (res.ok) setUnlocking(undefined);
                else setError(res.fields.reason ?? res.message);
              }}
            >
              Unlock
            </Button>
          </>
        }
      >
        <Field label="Reason" required error={error}>
          {(p) => <input {...p} className="input" value={reason} onChange={(x) => (setReason(x.target.value), setError(undefined))} />}
        </Field>
      </Modal>
    </div>
  );
}

/* ---------- audit ---------- */
export function Audit() {
  const { tenant } = useMe();
  const can = useCan();
  const rows = useQuery(
    (r) =>
      r
        .all("audit")
        .filter((a) => a.tenantId === tenant.id)
        .sort((a, b) => b.seq - a.seq)
        .map((a) => ({ a, by: r.get("users", a.userId)?.name ?? "System", module: MODULES.find((m) => m.id === a.module)?.name ?? a.module })),
    [tenant.id],
  );
  const people = [...new Set(rows.map((x) => x.by))].sort();
  const modules = [...new Set(rows.map((x) => x.module))].sort();
  return (
    <List
      rows={rows}
      rowKey={(x) => x.a.id}
      rowLabel={(x) => x.a.summary}
      searchHint="Search the log"
      exportName={can("settings", "export") ? "audit-log" : undefined}
      filters={[
        { key: "by", label: "Person", options: people.map((p) => ({ value: p, label: p })), test: (x, v) => x.by === v },
        { key: "module", label: "Module", options: modules.map((m) => ({ value: m, label: m })), test: (x, v) => x.module === v },
      ]}
      columns={[
        { key: "seq", label: "No.", right: true, value: (x) => x.a.seq, wideOnly: true },
        { key: "summary", label: "What happened", value: (x) => x.a.summary },
        { key: "by", label: "Person", value: (x) => x.by },
        { key: "at", label: "When", value: (x) => x.a.at, cell: (x) => fmtMoment(x.a.at) },
        { key: "module", label: "Module", value: (x) => x.module },
        { key: "action", label: "Action", value: (x) => ACTION_NAME[x.a.action], wideOnly: true },
      ]}
    />
  );
}

/* ---------- demo ---------- */
export function DemoControls() {
  const db = useDb();
  const ui = useUi();
  const { tenant, today } = useMe();
  const rows = useQuery((r) => r.all("dailyReports").length + r.all("audit").length + r.all("items").length + r.all("parties").length, []);
  const total = db.tableNames().reduce((a, t) => a + db.all(t as "items").length, 0);
  return (
    <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-3" data-rows={rows}>
      <Card className="flex flex-col">
        <CardHead icon={<CalendarPlus />} title="Demo date" sub="Everything in the system reads this date" />
        <p className="num text-[34px] leading-none">{fmtDay(today)}</p>
        <p className="mt-2 text-muted">Advancing adds a day of production in every unit, so alerts and charts move.</p>
        <div className="mt-auto pt-5">
          <Button variant="dark" onClick={ui.advance}>
            Advance a day
          </Button>
        </div>
      </Card>
      <Card className="flex flex-col">
        <CardHead icon={<RotateCcw />} title="Start again" sub="Back to the data the demo came with" />
        <p className="num text-[34px] leading-none">{fmtInt(total)}</p>
        <p className="mt-2 text-muted">records for {tenant.name}. Starting data version {SEED_VERSION}.</p>
        <div className="mt-auto pt-5">
          <Button variant="bad" onClick={ui.confirmReset}>
            Reset the demo
          </Button>
        </div>
      </Card>
      <Card>
        <CardHead icon={<MonitorSmartphone />} title="Good to know" />
        <ul className="list-disc space-y-2 pl-5">
          <li>Changes are saved in this browser only. Another device has its own copy.</li>
          <li>Open a second window as another person: changes appear in both at once.</li>
          <li>Roles shape what each person sees. They are not security until there is a server.</li>
          <li>All companies, people and figures are made up.</li>
        </ul>
      </Card>
    </div>
  );
}
