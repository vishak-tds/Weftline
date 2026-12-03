import type { TableDefs } from "@/engine/db";
import type { BasisPoints, Milli, Paise } from "@/engine/num";
import type { Day, Moment } from "@/engine/dates";
import type { Action, Dept, ModuleId, Perms } from "@/config/modules";

/** Every record belongs to a tenant. */
export interface Row {
  id: string;
  tenantId: string;
}
export interface Master extends Row {
  code: string;
  name: string;
  active: boolean;
}

/* ---------- organisation ---------- */
export interface Tenant {
  id: string;
  name: string;
  short: string;
  country: string;
  currency: string;
  modules: ModuleId[];
  goLive: Day;
  financeMode: "books" | "tally" | "both";
}
export interface Entity extends Master {
  pan: string;
  cin: string;
  stateCode: string;
  address: string;
}
export interface Unit extends Master {
  entityId: string;
  dept: Dept | "office";
  city: string;
  state: string;
  stateCode: string;
  gstin: string;
  shifts: string[];
}
export interface Location extends Master {
  unitId: string;
  kind: "store" | "wip" | "qc" | "transit" | "party";
}

/* ---------- people and access ---------- */
export interface Role extends Master {
  perms: Perms;
  home: string;
  about: string;
}
export interface User extends Master {
  email: string;
  roleId: string;
  /** Empty means every unit. */
  unitIds: string[];
  title: string;
}

/* ---------- masters ---------- */
export const PARTY_KINDS = ["customer", "supplier", "jobworker", "agent", "transporter", "bank"] as const;
export type PartyKind = (typeof PARTY_KINDS)[number];
export interface Party extends Master {
  kinds: PartyKind[];
  gstin: string;
  pan: string;
  city: string;
  state: string;
  stateCode: string;
  country: string;
  currency: string;
  contact: string;
  email: string;
  payTermId: string;
  creditLimit: Paise;
  status: "pending" | "approved" | "blocked";
}

export const ITEM_KINDS = ["cotton", "yarn", "grey", "finished", "garment", "dye", "chemical", "trim", "packing", "spare", "fuel", "waste"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export interface Item extends Master {
  kind: ItemKind;
  uom: string;
  hsnId: string;
  /** Standard rate per unit, used for planning and demo valuation only. */
  stdRate: Paise;
  reorderLevel: Milli;
  attrs: Record<string, string | number>;
}

export interface Machine extends Master {
  unitId: string;
  dept: Dept;
  type: string;
  make: string;
  year: number;
  capacity: string;
  status: "running" | "stopped" | "maintenance";
}
export interface Shade extends Master {
  family: string;
  /** CIE L*a*b* in hundredths, D65/10. */
  labL: number;
  labA: number;
  labB: number;
  hex: string;
  depthBp: BasisPoints;
}
export interface Defect extends Master {
  dept: Dept;
  severity: "minor" | "major" | "critical";
  points: number;
}
export interface StopReason extends Master {
  dept: Dept;
  group: string;
}
export interface Process extends Master {
  dept: Dept;
  about: string;
}
export interface Route extends Master {
  dept: Dept;
  processIds: string[];
}
export interface Hsn extends Master {
  /** Combined GST rate. Never trusted unless `verified` is true. */
  gstBp: BasisPoints;
  verified: boolean;
  source: string;
}
export interface PayTerm extends Master {
  days: number;
  advanceBp: BasisPoints;
}
export interface Uom extends Master {
  decimals: number;
}
export interface UomConv extends Master {
  fromUom: string;
  toUom: string;
  /** 1 from = factor to, in millionths. */
  factor: number;
}
export interface SizeSet extends Master {
  sizes: string;
}

/* ---------- settings ---------- */
export interface NumberSeries extends Row {
  docType: string;
  label: string;
  prefix: string;
  width: number;
  /** Next number per "entityId|fy". */
  next: Record<string, number>;
}
export interface PeriodLock extends Row {
  entityId: string;
  month: string;
  lockedBy: string;
  at: Moment;
}
export interface ApprovalRule extends Row {
  docType: string;
  label: string;
  always: boolean;
  minAmount: Paise;
  roleId: string;
  active: boolean;
}
export interface ApprovalRequest extends Row {
  docType: string;
  docId: string;
  title: string;
  detail: string;
  amount: Paise;
  roleId: string;
  status: "pending" | "approved" | "rejected";
  requestedBy: string;
  at: Moment;
  decidedBy: string;
  decidedAt: Moment;
  note: string;
}
export interface AuditRow extends Row {
  at: Moment;
  seq: number;
  userId: string;
  command: string;
  module: ModuleId;
  action: Action;
  summary: string;
  ref: string;
}
export interface Notice extends Row {
  at: Moment;
  roleId: string;
  tone: "info" | "good" | "warn" | "bad";
  title: string;
  body: string;
  href: string;
  /** Set while the notice asks for a decision; the notice goes once it is made. */
  approvalId?: string;
  readBy: string[];
}
export interface Setting {
  id: string;
  value: string;
}
export interface Counter {
  id: string;
  n: number;
}

/* ---------- stock ledger ---------- */
export interface Lot extends Row {
  code: string;
  itemId: string;
  attrs: Record<string, string | number>;
  createdOn: Day;
}
export interface Pkg extends Row {
  kind: "bale" | "bag" | "beam" | "roll" | "batch" | "bundle" | "carton" | "drum" | "box";
  code: string;
  itemId: string;
  lotId: string;
  locationId: string;
  /** "own" or a party id when the goods belong to someone else. */
  ownerId: string;
  qty: Milli;
  status: "open" | "used" | "shipped";
  attrs: Record<string, string | number>;
}
export interface PkgLink extends Row {
  fromId: string;
  toId: string;
  qty: Milli;
}
export interface StockMove extends Row {
  entityId: string;
  unitId: string;
  date: Day;
  itemId: string;
  lotId: string;
  locationId: string;
  ownerId: string;
  pkgId: string;
  qty: Milli;
  value: Paise;
  docType: string;
  docId: string;
  reason: string;
}
/** Projection of stockMoves, kept in step inside the same transaction. */
export interface StockBal extends Row {
  entityId: string;
  unitId: string;
  itemId: string;
  lotId: string;
  locationId: string;
  ownerId: string;
  qty: Milli;
  value: Paise;
}

/* ---------- accounts ledger ---------- */
export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";
export interface Account extends Master {
  type: AccountType;
  group: string;
  /** Stable key used by posting rules, e.g. "inv.yarn". */
  key: string;
}
export interface VoucherLine {
  accountId: string;
  partyId: string;
  dr: Paise;
  cr: Paise;
  note: string;
}
export type VoucherType = "opening" | "journal" | "purchase" | "sales" | "payment" | "receipt" | "contra" | "stock" | "payroll";
export interface Voucher extends Row {
  entityId: string;
  unitId: string;
  type: VoucherType;
  number: string;
  date: Day;
  narration: string;
  refType: string;
  refId: string;
  lines: VoucherLine[];
  total: Paise;
}
/** Projection of voucher lines by entity, account and month. */
export interface AccountBal extends Row {
  entityId: string;
  accountId: string;
  month: string;
  dr: Paise;
  cr: Paise;
}

/* ---------- daily production report ---------- */
export interface StopLine {
  reasonId: string;
  minutes: number;
}
export interface DailyReport extends Row {
  entityId: string;
  unitId: string;
  dept: Dept;
  date: Day;
  shift: string;
  number: string;
  qty: Milli;
  target: Milli;
  reject: Milli;
  waste: Milli;
  running: number;
  installed: number;
  effBp: BasisPoints;
  stops: StopLine[];
  powerKwh: Milli;
  manpower: number;
  remark: string;
  by: string;
}

/** A type (not an interface) so it satisfies the engine's string-keyed constraint. */
export type Schema = {
  tenants: Tenant;
  entities: Entity;
  units: Unit;
  locations: Location;
  roles: Role;
  users: User;
  parties: Party;
  items: Item;
  machines: Machine;
  shades: Shade;
  defects: Defect;
  stopReasons: StopReason;
  processes: Process;
  routes: Route;
  hsn: Hsn;
  payTerms: PayTerm;
  uoms: Uom;
  uomConvs: UomConv;
  sizeSets: SizeSet;
  series: NumberSeries;
  periodLocks: PeriodLock;
  approvalRules: ApprovalRule;
  approvals: ApprovalRequest;
  audit: AuditRow;
  notices: Notice;
  settings: Setting;
  counters: Counter;
  lots: Lot;
  pkgs: Pkg;
  pkgLinks: PkgLink;
  stockMoves: StockMove;
  stockBals: StockBal;
  accounts: Account;
  vouchers: Voucher;
  accountBals: AccountBal;
  dailyReports: DailyReport;
};
export type TableName = keyof Schema & string;

export const TABLES: TableDefs<Schema> = {
  tenants: {},
  entities: {},
  units: { indexes: { entity: (r) => r.entityId, dept: (r) => r.dept } },
  locations: { indexes: { unit: (r) => r.unitId } },
  roles: {},
  users: { indexes: { role: (r) => r.roleId, email: (r) => r.email } },
  parties: {},
  items: { indexes: { kind: (r) => r.kind } },
  machines: { indexes: { unit: (r) => r.unitId, dept: (r) => r.dept } },
  shades: {},
  defects: { indexes: { dept: (r) => r.dept } },
  stopReasons: { indexes: { dept: (r) => r.dept } },
  processes: { indexes: { dept: (r) => r.dept } },
  routes: {},
  hsn: {},
  payTerms: {},
  uoms: {},
  uomConvs: {},
  sizeSets: {},
  series: { indexes: { docType: (r) => r.docType } },
  periodLocks: { indexes: { entityMonth: (r) => `${r.entityId}|${r.month}` } },
  approvalRules: { indexes: { docType: (r) => r.docType } },
  approvals: { indexes: { status: (r) => r.status, doc: (r) => `${r.docType}|${r.docId}` } },
  audit: { indexes: { ref: (r) => r.ref || undefined } },
  notices: {},
  settings: {},
  counters: {},
  lots: { indexes: { item: (r) => r.itemId } },
  pkgs: { indexes: { code: (r) => r.code, lot: (r) => r.lotId } },
  pkgLinks: { indexes: { from: (r) => r.fromId, to: (r) => r.toId } },
  stockMoves: { indexes: { item: (r) => r.itemId, doc: (r) => `${r.docType}|${r.docId}` } },
  stockBals: { indexes: { item: (r) => r.itemId, location: (r) => r.locationId } },
  accounts: { indexes: { key: (r) => `${r.tenantId}|${r.key}` } },
  vouchers: { indexes: { ref: (r) => `${r.refType}|${r.refId}`, entity: (r) => r.entityId } },
  accountBals: { indexes: { entity: (r) => r.entityId, account: (r) => r.accountId } },
  dailyReports: { indexes: { deptDate: (r) => `${r.dept}|${r.date}`, date: (r) => r.date, unit: (r) => r.unitId } },
};
