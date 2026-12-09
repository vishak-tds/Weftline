"use client";

import { useState } from "react";
import { notFound, useParams } from "next/navigation";
import { HUB_IDS, hubIcon, hubName, type HubId } from "@/config/screens";
import { fmtPct } from "@/engine/num";
import { groupSummary } from "@/domain/overview";
import { productionAlerts } from "@/domain/daily";
import { planAlerts } from "@/domain/planning/alerts";
import { can } from "@/domain/core";
import { floorAlerts } from "@/domain/floor/queries";
import { AssistantPanel } from "@/ui/assistant";
import { Chip, Page, type Tab } from "@/ui/page";
import { useMe, useNow, useQuery } from "@/ui/provider";
import { GroupHub } from "./group";
import { DeptHub } from "./dept";

const PERIODS = [
  { days: 7, label: "7 days" },
  { days: 14, label: "14 days" },
  { days: 30, label: "30 days" },
];

export default function HubPage() {
  const { id } = useParams<{ id: string }>();
  const { user, today, tenant } = useMe();
  const now = useNow();
  const [days, setDays] = useState(14);
  const { tabs, met, total, alerts } = useQuery(
    (r) => {
      const all = groupSummary(r, today, 1);
      const rank = { bad: 0, warn: 1, info: 2 };
      const alerts = [...floorAlerts(r, tenant.id, today, now), ...productionAlerts(r, today), ...planAlerts(r, tenant.id, today, { planning: can(r, user.id, "planning", "view"), jobwork: can(r, user.id, "jobwork", "view") })].sort((a, b) => rank[a.tone] - rank[b.tone]);
      const met = all.filter((x) => x.targetBp >= 10_000).length;
      const tabs = HUB_IDS.map((h): Tab => {
        const d = all.find((x) => x.dept === h);
        return { href: `/hub/${h}`, label: hubName(h), icon: hubIcon(h), note: d ? `${fmtPct(d.targetBp)} of target` : `${met} of ${all.length} on target` };
      });
      return { tabs, met, total: all.length, alerts };
    },
    [today, now, tenant.id, user.id],
  );
  if (!(HUB_IDS as readonly string[]).includes(id)) notFound();
  const hub = id as HubId;
  const mine = alerts.filter((a) => hub === "group" || a.dept === hub);
  const first = user.name.split(" ")[0];
  const sub =
    hub === "group"
      ? `${met} of ${total} departments met target on their last full day. ${mine.length === 0 ? "Nothing needs attention." : `${mine.length} ${mine.length === 1 ? "thing needs" : "things need"} attention.`}`
      : mine.length === 0
        ? "Everything is inside its limits."
        : `${mine[0]!.title}. ${mine[0]!.detail}`;

  return (
    <Page
      hub
      tint={hub}
      art={hub}
      title={hub === "group" ? `${greeting()}, ${first}` : hubName(hub)}
      sub={sub}
      tabs={tabs}
      tabsLabel="Departments"
      access={{ module: "overview" }}
      tools={
        <>
          {PERIODS.map((p) => (
            <Chip key={p.days} on={p.days === days} onClick={() => setDays(p.days)}>
              {p.label}
            </Chip>
          ))}
        </>
      }
      aside={<AssistantPanel className="max-h-[calc(100dvh-40px)] min-h-[560px]" />}
    >
      {hub === "group" ? <GroupHub days={days} alerts={mine} /> : <DeptHub key={hub} dept={hub} days={days} alerts={mine} />}
    </Page>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
