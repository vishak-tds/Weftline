"use client";

import { inScope } from "@/domain/core";
import type { Item, ItemKind, PartyKind } from "@/domain/schema";
import type { Opt } from "./parts";
import { useMe, useQuery } from "./provider";

/** Choices for pickers: open and approved records of this company. */
export function useOptions() {
  const { user, tenant } = useMe();
  return useQuery(
    (r) => {
      const mine = <X extends { tenantId: string }>(x: X) => x.tenantId === tenant.id;
      const parties = r.all("parties").filter((p) => mine(p) && p.active && p.status === "approved");
      const items = r.all("items").filter((i) => mine(i) && i.active);
      const units = r.all("units").filter((u) => mine(u) && u.active);
      const locations = r.all("locations").filter((l) => mine(l) && l.active);
      const unitName = (id: string) => units.find((u) => u.id === id)?.name ?? "";
      const item = (i: Item): Opt => ({ value: i.id, label: `${i.code} · ${i.name}`, note: i.uom });
      return {
        parties: (kind: PartyKind): Opt[] => parties.filter((p) => p.kinds.includes(kind)).map((p) => ({ value: p.id, label: p.name, note: p.city })),
        items: (...kinds: ItemKind[]): Opt[] => items.filter((i) => kinds.length === 0 || kinds.includes(i.kind)).map(item),
        shades: r.all("shades").filter((s) => mine(s) && s.active).map((s): Opt => ({ value: s.id, label: `${s.code} ${s.name}`, note: s.family })),
        /** Units this person works in. */
        units: units.filter((u) => u.dept !== "office" && inScope(user, u.id)).map((u): Opt => ({ value: u.id, label: u.name, note: u.city })),
        allUnits: units.map((u): Opt => ({ value: u.id, label: u.name, note: u.city })),
        /** Stores this person works in. */
        locations: locations.filter((l) => l.kind !== "party" && l.kind !== "transit" && inScope(user, l.unitId)).map((l): Opt => ({ value: l.id, label: l.name, note: unitName(l.unitId) })),
        allLocations: locations.filter((l) => l.kind !== "party" && l.kind !== "transit").map((l): Opt => ({ value: l.id, label: l.name, note: unitName(l.unitId) })),
        terms: r.all("payTerms").filter((t) => mine(t) && t.active).map((t): Opt => ({ value: t.id, label: t.name })),
        currencies: ["INR", ...r.all("currencies").filter((c) => mine(c) && c.active).map((c) => c.code)].map((c): Opt => ({ value: c, label: c })),
        entities: r.all("entities").filter((e) => mine(e) && e.active).map((e): Opt => ({ value: e.id, label: e.name })),
        designs: r.all("designs").filter((d) => mine(d) && d.active).map((d): Opt => ({ value: d.id, label: `${d.code} · ${d.name}`, note: d.kind })),
        openOrders: r.all("salesOrders").filter((o) => mine(o) && o.status === "confirmed").map((o): Opt => ({ value: o.id, label: `${o.number} · ${o.buyerPo}`, note: r.get("parties", o.partyId)?.name })),
      };
    },
    [user, tenant.id],
  );
}
