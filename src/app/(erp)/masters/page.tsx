"use client";

import Link from "next/link";
import { MASTERS, masterRows, type MasterDef } from "@/domain/masters/defs";
import { Page } from "@/ui/page";
import { Icon } from "@/ui/icon";
import { useMe, useQuery } from "@/ui/provider";

const MASTER_GROUPS: { id: MasterDef["group"]; about: string }[] = [
  { id: "Trade", about: "Who you buy from, sell to and work with" },
  { id: "Materials", about: "Everything that can be bought, made, stored or sold" },
  { id: "Plant", about: "Machines and why they stop" },
  { id: "Technical", about: "Shades, defects and how things are made" },
  { id: "Commercial", about: "Tax, terms, sizes, units and accounts" },
];

export default function MastersPage() {
  const { tenant } = useMe();
  const counts = useQuery((r) => Object.fromEntries(MASTERS.map((m) => [m.id, masterRows(r, m, tenant.id).length])), [tenant.id]);
  return (
    <Page tint="office" title="Masters" sub="Everything the other screens are built from. Set it up once." access={{ module: "masters" }}>
      <div className="space-y-8">
        {MASTER_GROUPS.map((g) => (
          <section key={g.id}>
            <h2 className="text-[20px] font-light">{g.id}</h2>
            <p className="mb-3 text-[13.5px] text-muted">{g.about}</p>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {MASTERS.filter((m) => m.group === g.id).map((m) => (
                <li key={m.id}>
                  <Link href={`/masters/${m.id}`} className="card flex h-full gap-3.5 border border-transparent p-4 transition-colors hover:border-mid">
                    <span className="icon-tile size-11">
                      <Icon name={m.icon} size={20} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="font-medium">{m.title}</span>
                        <span className="num tnum text-[19px]">{counts[m.id]}</span>
                      </span>
                      <span className="mt-0.5 block text-[13px] text-muted">{m.about}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Page>
  );
}
