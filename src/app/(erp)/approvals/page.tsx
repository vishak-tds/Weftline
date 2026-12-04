"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { approvalHref, decideApproval } from "@/domain/approvals";
import { approvalsFor } from "@/domain/overview";
import type { ApprovalRequest } from "@/domain/schema";
import "@/domain/all";
import { fmtMoment } from "@/engine/dates";
import { fmtMoney0 } from "@/engine/num";
import { Button, ButtonLink, Drawer, Empty, Field, Pill } from "@/ui/kit";
import { List, type Column } from "@/ui/list";
import { Page } from "@/ui/page";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";

type View = "mine" | "waiting" | "decided";
interface Shown {
  a: ApprovalRequest;
  by: string;
  role: string;
  decidedBy: string;
}

export default function ApprovalsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const can = useCan();
  const { user } = useMe();
  const asked = params.get("view");
  const view: View = asked === "waiting" || asked === "decided" ? asked : "mine";
  const { rows, mine, waiting } = useQuery(
    (r) => {
      const shape = (a: ApprovalRequest): Shown => ({ a, by: r.get("users", a.requestedBy)?.name ?? "", role: r.get("roles", a.roleId)?.name ?? "", decidedBy: r.get("users", a.decidedBy)?.name ?? "" });
      const all = r.all("approvals").filter((a) => a.tenantId === user.tenantId);
      const mine = approvalsFor(r, user);
      const waiting = all.filter((a) => a.status === "pending");
      const pick = view === "mine" ? mine : view === "waiting" ? waiting : all.filter((a) => a.status !== "pending");
      return { rows: pick.sort((a, b) => ((a.decidedAt || a.at) < (b.decidedAt || b.at) ? 1 : -1)).map(shape), mine: mine.length, waiting: waiting.length };
    },
    [user, view],
  );
  const columns: Column<Shown>[] = [
    { key: "title", label: "Request", value: (s) => s.a.title },
    { key: "detail", label: "Details", value: (s) => s.a.detail },
    { key: "amount", label: "Value", right: true, value: (s) => s.a.amount / 100, cell: (s) => (s.a.amount ? fmtMoney0(s.a.amount) : "–") },
    { key: "by", label: "Asked by", value: (s) => s.by },
    { key: "at", label: "Asked", value: (s) => s.a.at, cell: (s) => fmtMoment(s.a.at) },
    { key: "role", label: "Decided by role", value: (s) => s.role, wideOnly: true, roomy: true },
    { key: "status", label: "Status", value: (s) => s.a.status, cell: (s) => <Status a={s.a} /> },
  ];
  const href = (v: View) => (v === "mine" ? "/approvals" : `/approvals?view=${v}`);
  const openId = params.get("id");
  const open = rows.find((s) => s.a.id === openId);
  const close = () => router.push(href(view), { scroll: false });
  return (
    <Page
      tint="group"
      title="Approvals"
      sub="Documents that need a decision before they can be used."
      tabs={[
        { href: href("mine"), label: "Waiting for me", count: mine },
        { href: href("waiting"), label: "All waiting", count: waiting },
        { href: href("decided"), label: "Decided" },
      ]}
      activeTab={href(view)}
      access={{ module: "overview" }}
    >
      <List
        key={view}
        rows={rows}
        columns={columns}
        rowKey={(s) => s.a.id}
        rowLabel={(s) => s.a.title}
        onOpen={(s) => router.push(`${href(view)}${view === "mine" ? "?" : "&"}id=${s.a.id}`, { scroll: false })}
        searchHint="Search requests"
        exportName={can("overview", "export") ? `approvals-${view}` : undefined}
        empty={
          <Empty title={view === "mine" ? "Nothing is waiting for you" : "Nothing here"}>{view === "mine" ? "Requests that need your role's decision appear here and in your notices." : undefined}</Empty>
        }
      />
      <Decision key={open?.a.id} s={open} onClose={close} />
    </Page>
  );
}

function Status({ a }: { a: ApprovalRequest }) {
  return a.status === "approved" ? <Pill tone="good">Approved</Pill> : a.status === "rejected" ? <Pill tone="bad">Rejected</Pill> : <Pill tone="warn">Waiting</Pill>;
}

function Decision({ s, onClose }: { s?: Shown; onClose: () => void }) {
  const run = useRun();
  const { user } = useMe();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const mayDecide = useQuery((r) => !!s && approvalsFor(r, user).some((a) => a.id === s.a.id), [s, user]);
  if (!s) return <Drawer open={false} onClose={onClose} title="Request">{null}</Drawer>;
  const { a } = s;
  const decide = (approve: boolean) => {
    const res = run(decideApproval, { id: a.id, approve, note }, approve ? "Approved." : "Rejected.");
    if (res.ok) onClose();
    else setError(res.fields.note ?? res.message);
  };
  return (
    <Drawer
      open
      onClose={onClose}
      title={a.title}
      sub={a.detail}
      footer={
        mayDecide ? (
          <>
            <Button onClick={() => decide(false)}>Reject</Button>
            <Button variant="dark" onClick={() => decide(true)}>
              Approve
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Status a={a} />
        <ButtonLink href={approvalHref(a.docType, a.docId)} small>
          Open the document
        </ButtonLink>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        {[
          ["Value", a.amount ? fmtMoney0(a.amount) : "Not set"],
          ["Decided by role", s.role],
          ["Asked by", s.by],
          ["Asked", fmtMoment(a.at)],
          ...(a.status === "pending"
            ? []
            : [
                ["Decided by", s.decidedBy],
                ["Decided", fmtMoment(a.decidedAt)],
              ]),
        ].map(([k, v]) => (
          <div key={k} className="rounded-[18px] bg-well px-4 py-3">
            <dt className="text-[13px] text-muted">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {a.note && <p className="mt-4 rounded-[18px] bg-well px-4 py-3">{a.note}</p>}
      {mayDecide ? (
        <div className="mt-6">
          <Field label="Note" hint="Needed when rejecting" error={error}>
            {(p) => <textarea {...p} className="input" rows={3} value={note} onChange={(e) => (setNote(e.target.value), setError(undefined))} />}
          </Field>
        </div>
      ) : (
        a.status === "pending" && <p className="mt-6 text-muted">{a.requestedBy === user.id ? "You asked for this, so someone else must decide it." : `This is waiting for the ${s.role.toLowerCase()}.`}</p>
      )}
    </Drawer>
  );
}
