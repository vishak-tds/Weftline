"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ScanLine } from "lucide-react";
import { findCode, type Found } from "@/domain/lookup";
import { Card, CardHead, Empty } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { useCan, useDb, useMe } from "@/ui/provider";
import { ScanBox } from "@/ui/scan";

interface Seen {
  text: string;
  found?: Found;
}

export default function ScanPage() {
  const db = useDb();
  const can = useCan();
  const { tenant } = useMe();
  const [seen, setSeen] = useState<Seen[]>([]);
  const look = (t: string) => {
    const hit = findCode(db, tenant.id, t);
    setSeen((s) => (s[0]?.text === t ? s : [{ text: t, found: hit && can(hit.module) ? hit : undefined }, ...s.filter((x) => x.text !== t)].slice(0, 12)));
  };
  const [last, ...before] = seen;
  return (
    <AreaPage area="stock" title="Scan" sub="Read a barcode or QR code by camera, from a picture, with a hand scanner, or type the code." access={{ module: "inventory" }}>
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        <Card>
          <CardHead icon={<ScanLine />} title="Look up a code" />
          <ScanBox onCode={look} />
        </Card>
        <Card>
          <CardHead title={last ? "Result" : "Nothing looked up yet"} />
          <div aria-live="polite">{last ? last.found ? <Hit s={last} big /> : <Empty title={`Nothing has the code ${last.text}`}>Check the letters and numbers, or try another label.</Empty> : <p className="text-muted">A package opens its trace. A document number opens the document.</p>}</div>
          {before.length > 0 && (
            <>
              <h3 className="mt-6 mb-2 text-[13px] text-muted">Looked up before</h3>
              <ul className="divide-y divide-line">
                {before.map((s) => (
                  <li key={s.text} className="py-2">
                    {s.found ? <Hit s={s} /> : <span className="text-muted">{s.text}: not found</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>
    </AreaPage>
  );
}

function Hit({ s, big }: { s: Seen; big?: boolean }) {
  const f = s.found!;
  return (
    <Link href={f.href} className={big ? "flex items-center justify-between gap-3 rounded-[20px] bg-well p-5 hover:bg-info-bg" : "flex items-center justify-between gap-3 hover:underline"}>
      <span className="min-w-0">
        <span className="block text-[13px] text-muted">{f.kind}</span>
        <span className={big ? "block text-[20px] font-medium break-words" : "block truncate"}>{f.title}</span>
        {big && <span className="block text-muted">{f.note}</span>}
      </span>
      <ArrowRight size={18} aria-hidden className="shrink-0" />
    </Link>
  );
}
