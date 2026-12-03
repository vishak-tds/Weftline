import { beforeEach, describe, expect, it } from "vitest";
import { milli, rupees } from "@/engine/num";
import { addDays } from "@/engine/dates";
import { DEPTS } from "@/config/modules";
import { DomainError, execute, type AppDb } from "@/domain/core";
import { INVENTORY_KEY, accountByKey, balance, postVoucher, recomputeGl, trialBalance } from "@/domain/ledgers/gl";
import { OWN, linkPkgs, onHand, postStock, recomputeStock, trace } from "@/domain/ledgers/stock";
import { decideApproval } from "@/domain/approvals";
import { saveMaster, setMasterActive } from "@/domain/masters/commands";
import { MASTERS, formValues, masterRows } from "@/domain/masters/defs";
import { cancelDailyReport, deptDay, lastFullDay, postDailyReport, productionAlerts } from "@/domain/daily";
import { copyRole, lockPeriod, saveUser, setModule, setPermission, unlockPeriod } from "@/domain/org/commands";
import { ITEM_KINDS, type Party } from "@/domain/schema";
import { buildWorld, ctxFor } from "./world";
import { advanceDay, rng } from "./generate";
import { ENT_APP, ENT_FAB, TENANT, TODAY } from "./setup";

let db: AppDb;
beforeEach(() => {
  db = buildWorld();
});
const as = (userId: string, time?: string) => ctxFor(userId, TODAY, time);

/** The checks that must hold after any sequence of commands. */
export function checkBooks(d: AppDb): void {
  for (const v of d.all("vouchers")) {
    const dr = v.lines.reduce((a, l) => a + l.dr, 0);
    const cr = v.lines.reduce((a, l) => a + l.cr, 0);
    expect(dr, v.number).toBe(cr);
  }
  const tb = trialBalance(d, TENANT);
  expect(tb.reduce((a, r) => a + r.dr - r.cr, 0)).toBe(0);
  const gl = recomputeGl(d);
  expect(gl.size).toBe(d.all("accountBals").length);
  for (const b of d.all("accountBals")) expect(gl.get(b.id), b.id).toEqual({ dr: b.dr, cr: b.cr });
  const st = recomputeStock(d);
  expect(st.size).toBe(d.all("stockBals").length);
  for (const b of d.all("stockBals")) {
    expect(st.get(b.id), b.id).toEqual({ qty: b.qty, value: b.value });
    expect(b.qty).toBeGreaterThanOrEqual(0);
    if (b.ownerId !== OWN) expect(b.value).toBe(0);
    if (b.qty === 0) expect(b.value).toBe(0);
  }
  for (const key of new Set(ITEM_KINDS.map((k) => INVENTORY_KEY[k]))) {
    const kinds = ITEM_KINDS.filter((k) => INVENTORY_KEY[k] === key);
    const stock = d.all("stockBals").reduce((a, b) => (kinds.includes(d.get("items", b.itemId)!.kind) ? a + b.value : a), 0);
    expect(balance(d, accountByKey(d, TENANT, key).id), key).toBe(stock);
  }
}

describe("the seeded world", () => {
  it("keeps every ledger in step", () => checkBooks(db));
  it("is the same every time", () => {
    expect(JSON.stringify(buildWorld().dump())).toBe(JSON.stringify(db.dump()));
  });
  it("has all five departments reporting, with yesterday's knitting night shift missing", () => {
    for (const dept of DEPTS) expect(db.all("dailyReports").filter((x) => x.dept === dept).length).toBeGreaterThan(90);
    const yesterday = addDays(TODAY, -1);
    expect(deptDay(db, "knitting", yesterday).shifts).toBe(2);
    expect(lastFullDay(db, "knitting", yesterday)).toBe(addDays(TODAY, -2));
  });
  it("raises the planned stories as alerts", () => {
    const ids = productionAlerts(db, TODAY).map((a) => a.id);
    expect(ids).toContain("eff-weaving");
    expect(ids).toContain("rej-processing");
    expect(ids).toContain("miss-knitting");
  });
  it("numbers documents without gaps or repeats, per company and year", () => {
    for (const ent of [ENT_FAB, ENT_APP]) {
      const n = db.all("dailyReports").filter((x) => x.entityId === ent).map((x) => Number(x.number.slice(-5))).sort((a, b) => a - b);
      expect(n[0]).toBe(1);
      expect(n[n.length - 1]).toBe(n.length);
      expect(new Set(n).size).toBe(n.length);
    }
  });
  it("gives every master a round trip through its own form", () => {
    for (const def of MASTERS) {
      const rows = masterRows(db, def, TENANT);
      expect(rows.length, def.id).toBeGreaterThan(0);
      const row = rows[0]!;
      const { out } = execute(db, saveMaster, { master: def.id, id: row.id, values: formValues(row) }, as("user_admin"));
      expect(out, def.id).toEqual(row);
    }
  });
});

describe("permissions and scope", () => {
  const report = (unitId: string) => ({
    unitId, date: TODAY, shift: "A", qty: milli(100), target: milli(100), reject: 0, waste: 0, running: 1, installed: 1, effBp: 9000, stops: [], powerKwh: 0, manpower: 1, remark: "",
  });
  it("stops a role that lacks the action", () => {
    expect(() => execute(db, postDailyReport, report("unit_spn"), as("user_md"))).toThrow("does not allow");
  });
  it("stops a manager posting for another unit", () => {
    expect(() => execute(db, postDailyReport, report("unit_spn"), as("user_weave"))).toThrow("do not have access");
  });
  it("stops someone who has been switched off", () => {
    const u = db.get("users", "user_spin")!;
    execute(db, saveUser, { id: u.id, name: u.name, title: u.title, email: u.email, roleId: u.roleId, unitIds: u.unitIds, active: false }, as("user_admin"));
    expect(() => execute(db, postDailyReport, report("unit_spn"), as("user_spin"))).toThrow("does not allow");
  });
  it("removing view removes everything; adding an action adds view", () => {
    execute(db, setPermission, { roleId: "role_stores", module: "masters", action: "view", on: false }, as("user_admin"));
    expect(db.get("roles", "role_stores")!.perms.masters).toEqual([]);
    execute(db, setPermission, { roleId: "role_stores", module: "masters", action: "edit", on: true }, as("user_admin"));
    expect(db.get("roles", "role_stores")!.perms.masters).toEqual(["view", "edit"]);
  });
  it("protects the administrator from locking everyone out", () => {
    expect(() => execute(db, setPermission, { roleId: "role_admin", module: "settings", action: "edit", on: false }, as("user_admin"))).toThrow("must keep");
    const u = db.get("users", "user_admin")!;
    expect(() => execute(db, saveUser, { ...u, active: false }, as("user_admin"))).toThrow("your own role");
    expect(() => execute(db, setModule, { module: "settings", on: false }, as("user_admin"))).toThrow("always on");
  });
  it("copies a role", () => {
    const { out } = execute(db, copyRole, { fromId: "role_stores", name: "Night stores" }, as("user_admin"));
    expect(out.perms).toEqual(db.get("roles", "role_stores")!.perms);
  });
});

describe("daily reports", () => {
  const base = { unitId: "unit_spn", date: TODAY, shift: "A", qty: milli(2700), target: milli(2600), reject: milli(20), waste: milli(30), running: 20, installed: 21, effBp: 9100, stops: [], powerKwh: milli(10000), manpower: 94, remark: "" };
  it("accepts one report per unit, date and shift", () => {
    execute(db, postDailyReport, base, as("user_spin"));
    expect(() => execute(db, postDailyReport, base, as("user_spin"))).toThrow("already reported");
  });
  it.each([
    [{ date: addDays(TODAY, 1) }, "future"],
    [{ shift: "G" }, "does not run"],
    [{ reject: milli(9999) }, "more than output"],
    [{ running: 25 }, "exceed installed"],
    [{ qty: -1 }, "negative"],
    [{ date: "2026-10-12", shift: "A" }, "locked"],
  ])("refuses %j", (patch, message) => {
    const before = JSON.stringify(db.dump());
    expect(() => execute(db, postDailyReport, { ...base, ...patch }, as("user_spin"))).toThrow(message);
    expect(JSON.stringify(db.dump())).toBe(before);
  });
  it("refuses another department's stop reason", () => {
    const loom = db.by("stopReasons", "dept", "weaving")[0]!;
    expect(() => execute(db, postDailyReport, { ...base, stops: [{ reasonId: loom.id, minutes: 5 }] }, as("user_spin"))).toThrow("not a Spinning stop reason");
  });
  it("cancels with a reason and frees the slot", () => {
    const { out } = execute(db, postDailyReport, base, as("user_spin"));
    expect(() => execute(db, cancelDailyReport, { id: out.id, reason: "" }, as("user_spin"))).toThrow("Say why");
    execute(db, cancelDailyReport, { id: out.id, reason: "Wrong shift" }, as("user_spin"));
    execute(db, postDailyReport, base, as("user_spin"));
  });
});

describe("approvals", () => {
  it("routes by credit limit and applies the decision", () => {
    const [a] = db.by("approvals", "status", "pending").filter((x) => x.title.includes("Terranova"));
    expect(a!.roleId).toBe("role_md");
    expect(() => execute(db, decideApproval, { id: a!.id, approve: true, note: "" }, as("user_cfo"))).toThrow("another role");
    expect(() => execute(db, decideApproval, { id: a!.id, approve: false, note: " " }, as("user_md"))).toThrow("Say why");
    execute(db, decideApproval, { id: a!.id, approve: false, note: "Credit report pending" }, as("user_md"));
    expect((db.get("parties", a!.docId) as Party).status).toBe("blocked");
    expect(db.all("notices").some((n) => n.approvalId === a!.id)).toBe(false);
    expect(() => execute(db, decideApproval, { id: a!.id, approve: true, note: "" }, as("user_md"))).toThrow("already been decided");
  });
});

describe("masters", () => {
  it("refuses a duplicate code across item kinds", () => {
    const dye = MASTERS.find((m) => m.id === "dye")!;
    const row = masterRows(db, dye, TENANT)[0]!;
    expect(() => execute(db, saveMaster, { master: "dye", id: "", values: { ...formValues(row), code: "y-40cw" } }, as("user_admin"))).toThrow("already used");
  });
  it("reports the field that is wrong", () => {
    try {
      execute(db, saveMaster, { master: "yarn", id: "", values: { code: "Y-X" } }, as("user_admin"));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      expect(Object.keys((e as DomainError).fields)).toEqual(["name"]);
    }
  });
  it("will not close an item that has stock, or a posting account", () => {
    const yarn = db.all("items").find((i) => i.code === "Y-40CW")!;
    expect(() => execute(db, setMasterActive, { master: "yarn", id: yarn.id, active: false }, as("user_admin"))).toThrow("still has stock");
    expect(() => execute(db, setMasterActive, { master: "accounts", id: "acc_cash", active: false }, as("user_admin"))).toThrow("automatic posting");
  });
});

describe("periods", () => {
  it("locks, blocks and unlocks with a reason", () => {
    expect(() => execute(db, lockPeriod, { entityId: ENT_FAB, month: "2026-12" }, as("user_cfo"))).toThrow("finished month");
    const { out } = execute(db, lockPeriod, { entityId: ENT_FAB, month: "2026-11" }, as("user_cfo"));
    expect(() => db.tx((tx) => postVoucher(tx, as("user_cfo"), { entityId: ENT_FAB, type: "journal", date: "2026-11-20", narration: "x", lines: [{ account: "cash", dr: 1 }, { account: "bank.main", cr: 1 }] }))).toThrow("locked");
    execute(db, unlockPeriod, { id: out.id, reason: "Audit entry" }, as("user_cfo"));
  });
});

describe("ledgers under load", () => {
  it("refuses an unbalanced voucher and leaves nothing behind", () => {
    const n = db.all("vouchers").length;
    expect(() => db.tx((tx) => postVoucher(tx, as("user_cfo"), { entityId: ENT_FAB, type: "journal", date: TODAY, narration: "x", lines: [{ account: "cash", dr: 101 }, { account: "bank.main", cr: 100 }] }))).toThrow("does not balance");
    expect(db.all("vouchers")).toHaveLength(n);
  });
  it("never values goods that belong to someone else", () => {
    const item = db.all("items").find((i) => i.code === "G-POP40")!;
    const before = onHand(db, item.id);
    db.tx((tx) => postStock(tx, as("user_stores"), { date: TODAY, itemId: item.id, lotId: "", locationId: "loc_prc_grey", ownerId: "party_x", qty: milli(500), docType: "t", docId: "1", reason: "t" }));
    expect(onHand(db, item.id)).toEqual(before);
    expect(() => db.tx((tx) => postStock(tx, as("user_stores"), { date: TODAY, itemId: item.id, lotId: "", locationId: "loc_prc_grey", ownerId: "party_x", qty: milli(5), value: 100, docType: "t", docId: "1", reason: "t" }))).toThrow("no value");
    checkBooks(db);
  });
  it("holds through 400 random issues, receipts and transfers with their vouchers", () => {
    const r = rng(7);
    const ctx = as("user_stores");
    for (let k = 0; k < 400; k++) {
      const own = db.all("stockBals").filter((b) => b.ownerId === OWN && b.qty > 0 && b.entityId === ENT_FAB);
      const b = own[Math.floor(r() * own.length)]!;
      const key = INVENTORY_KEY[db.get("items", b.itemId)!.kind];
      const part = r() < 0.15 ? b.qty : Math.max(1, Math.floor(b.qty * r()));
      const move = r();
      db.tx((tx) => {
        if (move < 0.4) {
          const value = -postStock(tx, ctx, { date: TODAY, itemId: b.itemId, lotId: b.lotId, locationId: b.locationId, qty: -part, docType: "issue", docId: `i${k}`, reason: "t" });
          if (value > 0) postVoucher(tx, ctx, { entityId: ENT_FAB, type: "stock", date: TODAY, narration: "issue", lines: [{ account: "exp.material", dr: value }, { account: key, cr: value }] });
        } else if (move < 0.7) {
          const value = Math.floor(r() * rupees(5000)) + 1;
          postStock(tx, ctx, { date: TODAY, itemId: b.itemId, lotId: b.lotId, locationId: b.locationId, qty: part, value, docType: "grn", docId: `g${k}`, reason: "t" });
          postVoucher(tx, ctx, { entityId: ENT_FAB, type: "purchase", date: TODAY, narration: "grn", lines: [{ account: key, dr: value }, { account: "grni", cr: value }] });
        } else {
          const value = -postStock(tx, ctx, { date: TODAY, itemId: b.itemId, lotId: b.lotId, locationId: b.locationId, qty: -part, docType: "xfer", docId: `x${k}`, reason: "t" });
          postStock(tx, ctx, { date: TODAY, itemId: b.itemId, lotId: b.lotId, locationId: "loc_transit", qty: part, value, docType: "xfer", docId: `x${k}`, reason: "t" });
        }
      });
    }
    checkBooks(db);
  });
  it("refuses to issue more than there is", () => {
    const b = db.all("stockBals")[0]!;
    expect(() => db.tx((tx) => postStock(tx, as("user_stores"), { date: TODAY, itemId: b.itemId, lotId: b.lotId, locationId: b.locationId, qty: -(b.qty + 1), docType: "t", docId: "1", reason: "t" }))).toThrow("Not enough");
  });
});

describe("traceability", () => {
  it("walks from carton to bale and back, and survives a loop", () => {
    const ctx = as("user_stores");
    const item = db.all("items")[0]!;
    db.tx((tx) => {
      for (const [pid, kind] of [["p1", "bale"], ["p2", "bag"], ["p3", "roll"], ["p4", "carton"], ["p5", "bale"]] as const) {
        tx.insert("pkgs", { id: pid, tenantId: TENANT, kind, code: pid, itemId: item.id, lotId: "", locationId: "loc_transit", ownerId: OWN, qty: 1, status: "open", attrs: {} });
      }
      for (const [a, b] of [["p1", "p2"], ["p5", "p2"], ["p2", "p3"], ["p3", "p4"], ["p4", "p1"]] as const) linkPkgs(tx, ctx, a, b, 1);
    });
    expect(trace(db, "p4", "back").map((n) => n.pkgId).sort()).toEqual(["p1", "p2", "p3", "p5"]);
    expect(trace(db, "p5", "forward").map((n) => n.pkgId).sort()).toEqual(["p1", "p2", "p3", "p4"]);
  });
});

describe("demo clock", () => {
  it("advances a day, fills the gaps and keeps the books straight", () => {
    const res = advanceDay(db);
    expect(res.from).toBe(TODAY);
    expect(res.posted).toBeGreaterThanOrEqual(13);
    expect(db.get("settings", "demo.today")!.value).toBe(addDays(TODAY, 1));
    for (let k = 0; k < 10; k++) advanceDay(db);
    checkBooks(db);
  });
});

describe("audit", () => {
  it("records who did what, and nothing for a failed command", () => {
    const n = db.all("audit").length;
    expect(() => execute(db, lockPeriod, { entityId: ENT_FAB, month: "bad" }, as("user_cfo"))).toThrow();
    expect(db.all("audit")).toHaveLength(n);
    execute(db, lockPeriod, { entityId: ENT_FAB, month: "2026-11" }, as("user_cfo", "11:45"));
    const last = db.all("audit").at(-1)!;
    expect(last).toMatchObject({ userId: "user_cfo", at: `${TODAY}T11:45`, module: "settings" });
    expect(last.summary).toContain("Locked Nov 2026");
  });
});
