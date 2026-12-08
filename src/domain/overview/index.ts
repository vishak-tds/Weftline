import { accountByKey, balance, INVENTORY_KEY } from "../ledgers/gl";
import { DEPTS, DEPT_INFO, type Dept } from "@/config/modules";
import { addDays, type Day } from "@/engine/dates";
import { ratioBp, type BasisPoints, type Paise } from "@/engine/num";
import { deptDay, deptSeries, lastFullDay, type DeptDay } from "../daily";
import { can, type R } from "../core";
import type { ApprovalRequest, ItemKind, Notice, User } from "../schema";

export interface StageValue {
  key: string;
  name: string;
  value: Paise;
  items: number;
}
const STAGES: { key: string; name: string; kinds: ItemKind[] }[] = [
  { key: "cotton", name: "Cotton and fibre", kinds: ["cotton", "mixing"] },
  { key: "yarn", name: "Yarn", kinds: ["yarn"] },
  { key: "grey", name: "Grey fabric", kinds: ["grey"] },
  { key: "finished", name: "Finished fabric", kinds: ["finished"] },
  { key: "garment", name: "Garments", kinds: ["garment"] },
  { key: "dyes", name: "Dyes and chemicals", kinds: ["dye", "chemical"] },
  { key: "trims", name: "Trims and packing", kinds: ["trim", "packing"] },
  { key: "spares", name: "Spares and fuel", kinds: ["spare", "fuel", "waste"] },
];

/** Own stock by stage, from the stock ledger. */
export function stockByStage(r: R, tenantId: string): StageValue[] {
  return STAGES.map((s) => {
    let value = 0;
    const items = new Set<string>();
    for (const kind of s.kinds) {
      for (const item of r.by("items", "kind", kind)) {
        if (item.tenantId !== tenantId) continue;
        for (const b of r.by("stockBals", "item", item.id)) {
          if (b.ownerId !== "own" || b.qty === 0) continue;
          value += b.value;
          items.add(item.id);
        }
      }
    }
    return { key: s.key, name: s.name, value, items: items.size };
  });
}

/** The same total read from the books; the two must agree. */
export function inventoryInBooks(r: R, tenantId: string): Paise {
  const keys = new Set(Object.values(INVENTORY_KEY));
  return [...keys].reduce((a, k) => a + balance(r, accountByKey(r, tenantId, k).id), 0);
}

export interface Cash {
  cash: Paise;
  bank: Paise;
  fx: Paise;
  cashCredit: Paise;
  packingCredit: Paise;
  debtors: Paise;
  creditors: Paise;
}
export function cashPosition(r: R, tenantId: string): Cash {
  const b = (key: string) => balance(r, accountByKey(r, tenantId, key).id);
  return { cash: b("cash"), bank: b("bank.main"), fx: b("bank.fx"), cashCredit: -b("loan.cc"), packingCredit: -b("loan.pc"), debtors: b("debtors"), creditors: -b("creditors") };
}

export interface DeptSummary {
  dept: Dept;
  name: string;
  day: Day;
  now: DeptDay;
  before: DeptDay;
  series: DeptDay[];
  targetBp: BasisPoints;
}
/** Each department on its latest fully reported day, against the same weekday last week. */
export function groupSummary(r: R, today: Day, days: number): DeptSummary[] {
  return DEPTS.map((dept) => {
    const day = lastFullDay(r, dept, today);
    const now = deptDay(r, dept, day);
    return { dept, name: DEPT_INFO[dept].name, day, now, before: deptDay(r, dept, addDays(day, -7)), series: deptSeries(r, dept, day, days), targetBp: ratioBp(now.qty, now.target) };
  });
}

/** Requests this person may decide. */
export function approvalsFor(r: R, user: User): ApprovalRequest[] {
  return r
    .by("approvals", "status", "pending")
    .filter((a) => a.tenantId === user.tenantId && a.requestedBy !== user.id && (a.roleId === user.roleId || user.roleId === "role_md") && can(r, user.id, "overview", "approve"))
    .sort((a, b) => (a.at < b.at ? 1 : -1));
}

export function noticesFor(r: R, user: User): Notice[] {
  return r
    .all("notices")
    .filter((n) => n.tenantId === user.tenantId && n.roleId === user.roleId)
    .sort((a, b) => (a.at < b.at ? 1 : -1));
}
