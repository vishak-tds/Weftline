"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { fmtQu } from "@/engine/num";
import { fmtDayShort } from "@/engine/dates";
import { PKG_NAME, findPkg } from "@/domain/inventory/packages";
import { findCode, type Found } from "@/domain/lookup";
import { Card, ButtonLink, Empty } from "@/ui/kit";
import { FloorPage } from "@/ui/floor";
import { useCan, useDb, useMe, useQuery } from "@/ui/provider";
import { ScanBox } from "@/ui/scan";
import { statusText } from "@/ui/status";

export default function FloorScanPage() {
  const db = useDb();
  const can = useCan();
  const { tenant } = useMe();
  const [seen, setSeen] = useState<{ text: string; pkgId?: string; found?: Found }>();
  const look = (t: string) => {
    const pkg = findPkg(db, tenant.id, t);
    const hit = pkg ? undefined : findCode(db, tenant.id, t);
    setSeen({ text: t, pkgId: pkg?.id, found: hit && can(hit.module) ? hit : undefined });
  };
  return (
    <FloorPage title="Scan a package" sub="Bale, cone bag, beam or roll." access="scan">
      <div className="space-y-5">
        <Card>
          <ScanBox onCode={look} placeholder="Code on the label" />
        </Card>
        <div aria-live="polite">
          {seen &&
            (seen.pkgId ? (
              <Package id={seen.pkgId} />
            ) : seen.found ? (
              <ButtonLink href={seen.found.href} className="w-full justify-between">
                {seen.found.kind} {seen.found.title} <ArrowRight size={16} aria-hidden />
              </ButtonLink>
            ) : (
              <div className="card">
                <Empty title={`Nothing has the code ${seen.text}`}>Check the letters and numbers, or try another label.</Empty>
              </div>
            ))}
        </div>
      </div>
    </FloorPage>
  );
}
function Package({ id }: { id: string }) {
  const can = useCan();
  const x = useQuery(
    (r) => {
      const k = r.get("pkgs", id)!;
      const item = r.get("items", k.itemId);
      const made = r.get("productions", k.madeIn ?? "");
      const check = r.by("inspections", "pkg", k.id).at(-1);
      return { k, item, lot: r.get("lots", k.lotId)?.code ?? "", where: r.get("locations", k.locationId)?.name ?? "", made, machine: String(k.attrs.machine ?? ""), grade: check?.grade };
    },
    [id],
  );
  const { k } = x;
  return (
    <Card>
      <p className="text-[13px] text-muted">{PKG_NAME[k.kind]}</p>
      <p className="tnum text-[24px] font-medium">{k.code}</p>
      <p className="text-[15px]">{x.item?.name}</p>
      <dl className="mt-4 grid grid-cols-2 gap-2.5">
        {[
          ["Quantity", fmtQu(k.qty, x.item?.uom)],
          ["Where", x.where || "–"],
          ["Lot", x.lot || "–"],
          ["State", statusText("pkg", k.status)],
          ...(x.machine ? [["Machine", x.machine]] : []),
          ...(x.made ? [["Made", `${fmtDayShort(x.made.date)}, shift ${x.made.shift}`]] : []),
          ...(x.grade ? [["Grade", x.grade === "hold" ? "On hold" : x.grade]] : []),
        ].map(([a, b]) => (
          <div key={a} className="rounded-[18px] bg-well px-4 py-3">
            <dt className="text-[13px] text-muted">{a}</dt>
            <dd className="font-medium">{b}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        {can("floor", "create") && (
          <ButtonLink variant="dark" href={`/floor/qc?pkg=${encodeURIComponent(k.code)}`}>
            Report a fault on it
          </ButtonLink>
        )}
        <ButtonLink href={`/stock/trace?code=${encodeURIComponent(k.code)}`}>Trace it</ButtonLink>
      </div>
    </Card>
  );
}
