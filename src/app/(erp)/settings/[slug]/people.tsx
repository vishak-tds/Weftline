"use client";

import { useState } from "react";
import { Copy, Plus } from "lucide-react";
import { ACTIONS, ACTION_NAME, BUILT_MILESTONE, MODULES } from "@/config/modules";
import { copyRole, saveUser, setPermission } from "@/domain/org/commands";
import type { User } from "@/domain/schema";
import { Avatar, Button, Card, Drawer, Field, Modal, Pill, Toggle, cx } from "@/ui/kit";
import { Choices, formKeys } from "@/ui/form";
import { List } from "@/ui/list";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { History } from "@/ui/parts";

/* ---------- users ---------- */
type UserDraft = Pick<User, "id" | "name" | "title" | "email" | "roleId" | "unitIds" | "active">;
export function Users() {
  const { tenant } = useMe();
  const can = useCan();
  const edit = can("settings", "edit");
  const d = useQuery(
    (r) => ({
      roles: r.all("roles").filter((x) => x.tenantId === tenant.id),
      units: r.all("units").filter((x) => x.tenantId === tenant.id && x.active),
      rows: r
        .all("users")
        .filter((u) => u.tenantId === tenant.id)
        .map((u) => ({ u, role: r.get("roles", u.roleId)?.name ?? "", units: u.unitIds.length ? u.unitIds.map((x) => r.get("units", x)?.name ?? x).join(", ") : "All units" })),
    }),
    [tenant.id],
  );
  const [draft, setDraft] = useState<UserDraft>();
  return (
    <>
      <List
        rows={d.rows}
        rowKey={(x) => x.u.id}
        rowLabel={(x) => x.u.name}
        searchHint="Search users"
        exportName={can("settings", "export") ? "users" : undefined}
        onOpen={edit ? (x) => setDraft({ id: x.u.id, name: x.u.name, title: x.u.title, email: x.u.email, roleId: x.u.roleId, unitIds: x.u.unitIds, active: x.u.active }) : undefined}
        filters={[{ key: "role", label: "Role", options: d.roles.map((x) => ({ value: x.id, label: x.name })), test: (x, v) => x.u.roleId === v }]}
        columns={[
          {
            key: "name",
            label: "Name",
            value: (x) => x.u.name,
            cell: (x) => (
              <span className="inline-flex items-center gap-2.5">
                <Avatar name={x.u.name} size={28} />
                {x.u.name}
              </span>
            ),
          },
          { key: "title", label: "Job title", value: (x) => x.u.title },
          { key: "role", label: "Role", value: (x) => x.role },
          { key: "units", label: "Units", value: (x) => x.units },
          { key: "email", label: "Email", value: (x) => x.u.email, wideOnly: true },
          { key: "active", label: "Status", value: (x) => (x.u.active ? "Active" : "Off"), cell: (x) => (x.u.active ? <Pill tone="good">Active</Pill> : <Pill>Off</Pill>) },
        ]}
        actions={
          edit && (
            <Button variant="dark" small className="!h-10" onClick={() => setDraft({ id: "", name: "", title: "", email: "", roleId: "", unitIds: [], active: true })}>
              <Plus size={16} aria-hidden /> New user
            </Button>
          )
        }
      />
      <Drawer open={!!draft} onClose={() => setDraft(undefined)} title={draft?.id ? draft.name : "New user"}>
        {draft && <UserForm key={draft.id} draft={draft} roles={d.roles} units={d.units} onDone={() => setDraft(undefined)} />}
      </Drawer>
    </>
  );
}

function UserForm({ draft, roles, units, onDone }: { draft: UserDraft; roles: { id: string; name: string; about: string }[]; units: { id: string; name: string }[]; onDone: () => void }) {
  const run = useRun();
  const [v, setV] = useState(draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = () => {
    const res = run(saveUser, v, "User saved.");
    if (res.ok) onDone();
    else setErrors(res.fields);
  };
  const role = roles.find((r) => r.id === v.roleId);
  return (
    <form noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)}>
      <Field label="Name" required error={errors.name}>
        {(p) => <input {...p} className="input" autoComplete="off" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}
      </Field>
      <Field label="Job title" required error={errors.title}>
        {(p) => <input {...p} className="input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />}
      </Field>
      <Field label="Email" required error={errors.email} wide>
        {(p) => <input {...p} type="email" autoComplete="off" className="input" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />}
      </Field>
      <Field label="Role" required error={errors.roleId} hint={role?.about} wide>
        {(p) => (
          <select {...p} className="input" value={v.roleId} onChange={(e) => setV({ ...v, roleId: e.target.value })}>
            <option value="">Choose</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Units" hint="None chosen means every unit" wide>
        {(p) => <Choices id={p.id} value={v.unitIds} onChange={(unitIds) => setV({ ...v, unitIds })} options={units.map((u) => ({ value: u.id, label: u.name }))} />}
      </Field>
      <Field label="Can sign in">
        {() => (
          <span className="flex h-10 items-center">
            <Toggle label="Can sign in" checked={v.active} onChange={(active) => setV({ ...v, active })} />
          </span>
        )}
      </Field>
      <div className="sm:col-span-2">
        <Button variant="dark" type="submit">
          Save
        </Button>
      </div>
      {v.id && (
        <div className="mt-4 sm:col-span-2">
          <h3 className="mb-3 text-[16px] font-medium">History</h3>
          <History id={v.id} />
        </div>
      )}
    </form>
  );
}

/* ---------- roles ---------- */
export function Roles() {
  const { tenant } = useMe();
  const can = useCan();
  const run = useRun();
  const edit = can("settings", "edit");
  const { roles, counts } = useQuery(
    (r) => {
      const roles = r.all("roles").filter((x) => x.tenantId === tenant.id);
      return { roles, counts: Object.fromEntries(roles.map((x) => [x.id, r.by("users", "role", x.id).length])) };
    },
    [tenant.id],
  );
  const [picked, setPicked] = useState("role_md");
  const [later, setLater] = useState(false);
  const [copying, setCopying] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const role = roles.find((x) => x.id === picked) ?? roles[0];
  if (!role) return null;
  const modules = MODULES.filter((m) => later || m.milestone <= BUILT_MILESTONE);
  return (
    <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <Card className="!p-2">
        <label className="block p-2 lg:hidden">
          <span className="sr-only">Role</span>
          <select className="input" value={role.id} onChange={(e) => setPicked(e.target.value)}>
            {roles.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <ul className="hidden lg:block">
          {roles.map((x) => (
            <li key={x.id}>
              <button type="button" aria-current={x.id === role.id ? "true" : undefined} onClick={() => setPicked(x.id)} className={cx("flex w-full items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-left", x.id === role.id ? "bg-[#101b2d] text-white" : "hover:bg-well")}>
                <span className="truncate">{x.name}</span>
                <span className={cx("tnum text-[13px]", x.id === role.id ? "text-white/80" : "text-muted")}>{counts[x.id]}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="min-w-0">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-light">{role.name}</h2>
            <p className="text-muted">{role.about}</p>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 text-[13.5px]">
              <Toggle label="Show modules not built yet" checked={later} onChange={setLater} /> Show later modules
            </label>
            {can("settings", "create") && (
              <Button small onClick={() => (setName(`${role.name} copy`), setError(undefined), setCopying(true))}>
                <Copy size={14} aria-hidden /> Copy role
              </Button>
            )}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl" aria-label={`What ${role.name} may do`}>
            <thead>
              <tr>
                <th>Module</th>
                {ACTIONS.map((a) => (
                  <th key={a} className="!text-center">
                    {ACTION_NAME[a]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {modules.map((m) => (
                <tr key={m.id}>
                  <td className="whitespace-nowrap">{m.name}</td>
                  {ACTIONS.map((a) => {
                    const on = role.perms[m.id]?.includes(a) ?? false;
                    return (
                      <td key={a} className="text-center">
                        <input type="checkbox" aria-label={`${ACTION_NAME[a]}: ${m.name}`} className="size-[18px] accent-[var(--deep)]" checked={on} disabled={!edit} onChange={(e) => run(setPermission, { roleId: role.id, module: m.id, action: a, on: e.target.checked })} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[13px] text-muted">Changes apply at once, in every open window. These rules shape what the demo shows; they are not security until there is a server behind them.</p>
      </Card>
      <Modal
        open={copying}
        onClose={() => setCopying(false)}
        title={`Copy ${role.name}`}
        footer={
          <>
            <Button onClick={() => setCopying(false)}>Cancel</Button>
            <Button
              variant="dark"
              onClick={() => {
                const res = run(copyRole, { fromId: role.id, name }, "Role added.");
                if (res.ok) {
                  setPicked(res.out.id);
                  setCopying(false);
                } else setError(res.fields.name ?? res.message);
              }}
            >
              Add role
            </Button>
          </>
        }
      >
        <Field label="Name" required error={error}>
          {(p) => <input {...p} className="input" value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </Modal>
    </div>
  );
}
