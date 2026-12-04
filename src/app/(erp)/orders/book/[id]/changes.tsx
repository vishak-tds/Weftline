"use client";

import { GitCompare } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import type { SalesOrder } from "@/domain/schema";
import { Button, ButtonLink, Card, CardHead, Empty } from "@/ui/kit";
import { Lines } from "@/ui/parts";
import { useQuery } from "@/ui/provider";
import { Status } from "@/ui/status";

export function Changes({ o, onAmend }: { o: SalesOrder; onAmend?: () => void }) {
  const rows = useQuery(
    (r) =>
      r
        .by("amendments", "order", o.id)
        .map((a) => ({ a, by: r.get("users", a.by)?.name ?? "", request: r.by("approvals", "doc", `amend|${a.id}`)[0] }))
        .sort((x, y) => y.a.revision - x.a.revision),
    [o.id],
  );
  if (rows.length === 0)
    return (
      <Card>
        <Empty title="The order is as first confirmed" action={onAmend && <Button onClick={onAmend}>Amend the order</Button>}>
          Changes the buyer asks for after confirming are kept here, old value beside new.
        </Empty>
      </Card>
    );
  return (
    <div className="space-y-4 md:space-y-5">
      {rows.map(({ a, by, request }) => (
        <Card key={a.id}>
          <CardHead
            icon={<GitCompare />}
            title={`Revision ${a.revision}`}
            sub={`${a.reason} · ${by}, ${fmtDay(a.date)}`}
            action={
              <>
                {a.status === "waiting" && request && (
                  <ButtonLink small href={`/approvals?view=waiting&id=${request.id}`}>
                    Open the request
                  </ButtonLink>
                )}
                <Status of="amendment" value={a.status} />
              </>
            }
          />
          <Lines label={`Changes in revision ${a.revision}`} head={["What", "Before", "After"]} rows={a.changes.map((c) => ({ key: c.label, cells: [c.label, c.from, <span key="t" className="font-medium">{c.to}</span>] }))} />
        </Card>
      ))}
    </div>
  );
}
