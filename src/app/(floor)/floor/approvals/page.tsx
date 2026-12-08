"use client";

import { useState } from "react";
import "@/domain/all";
import { approvalHref, decideApproval } from "@/domain/approvals";
import { approvalsFor } from "@/domain/overview";
import type { ApprovalRequest } from "@/domain/schema";
import { fmtMoment } from "@/engine/dates";
import { fmtMoney0 } from "@/engine/num";
import { Button, ButtonLink, Card, Empty } from "@/ui/kit";
import { FloorPage } from "@/ui/floor";
import { useMe, useQuery, useRun } from "@/ui/provider";

export default function FloorApprovalsPage() {
  const { user } = useMe();
  const rows = useQuery((r) => approvalsFor(r, user).map((a) => ({ a, by: r.get("users", a.requestedBy)?.name ?? "" })), [user]);
  return (
    <FloorPage title="Approvals" sub="Requests waiting for your decision." access="approvals">
      {rows.length === 0 ? (
        <div className="card">
          <Empty title="Nothing is waiting for you">Requests that need your role&apos;s decision appear here and in your notices.</Empty>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((x) => (
            <li key={x.a.id}>
              <One a={x.a} by={x.by} />
            </li>
          ))}
        </ul>
      )}
    </FloorPage>
  );
}
function One({ a, by }: { a: ApprovalRequest; by: string }) {
  const run = useRun();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const decide = (approve: boolean) => {
    const res = run(decideApproval, { id: a.id, approve, note }, approve ? "Approved." : "Rejected.");
    if (!res.ok) setError(res.fields.note ?? res.message);
  };
  return (
    <Card>
      <p className="font-medium">{a.title}</p>
      <p className="text-[14px] text-muted">{a.detail}</p>
      <p className="mt-2 text-[13.5px]">
        {a.amount ? `${fmtMoney0(a.amount)} · ` : ""}Asked by {by}, {fmtMoment(a.at)}
      </p>
      {rejecting && (
        <label className="mt-3 block">
          <span className="mb-1.5 block text-[13px] font-medium">Why are you rejecting it?</span>
          <textarea className="input" rows={2} value={note} aria-invalid={error ? true : undefined} onChange={(e) => (setNote(e.target.value), setError(undefined))} />
        </label>
      )}
      {error && <p className="mt-2 text-[13px] text-bad-ink">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {rejecting ? (
          <>
            <Button onClick={() => (setRejecting(false), setNote(""))}>Back</Button>
            <Button variant="bad" onClick={() => decide(false)}>
              Reject
            </Button>
          </>
        ) : (
          <>
            <Button variant="dark" onClick={() => decide(true)}>
              Approve
            </Button>
            <Button onClick={() => setRejecting(true)}>Reject</Button>
            <ButtonLink href={approvalHref(a.docType, a.docId)}>Open</ButtonLink>
          </>
        )}
      </div>
    </Card>
  );
}
