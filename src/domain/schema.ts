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

/* ---------- sales and merchandising ---------- */
export interface Currency extends Master {
  symbol: string;
  /** Paise for one whole unit. Demo figures, not market rates. */
  rate: Paise;
}
export const SALE_KINDS = ["yarn", "grey", "finished", "garment"] as const;
export type SaleKind = (typeof SALE_KINDS)[number];
/** Amount in the smallest part of a document's currency: cents, pence, fils or paise. */
export type Minor = number;

export interface Inquiry extends Row {
  number: string;
  date: Day;
  entityId: string;
  partyId: string;
  agentId: string;
  kind: SaleKind;
  itemId: string;
  title: string;
  qty: Milli;
  currency: string;
  targetRate: Minor;
  needBy: Day;
  source: string;
  status: "open" | "quoted" | "won" | "lost";
  lostReason: string;
  note: string;
  by: string;
}
export interface QuoteLine {
  id: string;
  itemId: string;
  note: string;
  qty: Milli;
  rate: Minor;
  /** Cost build-up per unit, in paise. */
  material: Paise;
  making: Paise;
  trims: Paise;
  overhead: Paise;
}
export interface Quote extends Row {
  number: string;
  date: Day;
  entityId: string;
  inquiryId: string;
  partyId: string;
  agentId: string;
  kind: SaleKind;
  currency: string;
  fx: Paise;
  payTermId: string;
  incoterm: string;
  validTill: Day;
  lines: QuoteLine[];
  revision: number;
  status: "draft" | "waiting" | "sent" | "accepted" | "lost";
  note: string;
  by: string;
}
export interface MatrixCell {
  shadeId: string;
  size: string;
  qty: Milli;
}
export interface OrderLine {
  id: string;
  itemId: string;
  designId: string;
  rate: Minor;
  cells: MatrixCell[];
}
export interface SalesOrder extends Row {
  number: string;
  date: Day;
  entityId: string;
  partyId: string;
  agentId: string;
  commissionBp: BasisPoints;
  quoteId: string;
  buyerPo: string;
  kind: SaleKind;
  currency: string;
  fx: Paise;
  payTermId: string;
  incoterm: string;
  destination: string;
  shipDate: Day;
  lines: OrderLine[];
  revision: number;
  status: "draft" | "waiting" | "confirmed" | "shipped" | "cancelled";
  confirmedOn: Day;
  note: string;
  by: string;
}
export interface OrderChange {
  label: string;
  from: string;
  to: string;
}
export interface Amendment extends Row {
  orderId: string;
  revision: number;
  date: Day;
  reason: string;
  changes: OrderChange[];
  patch: Pick<SalesOrder, "shipDate" | "lines" | "buyerPo" | "destination" | "payTermId" | "incoterm">;
  status: "waiting" | "applied" | "rejected";
  by: string;
}

/* ---------- product development ---------- */
export interface Weave {
  shafts: number;
  /** Shaft of each end, counted from 0. */
  threading: number[];
  /** One string per pick: "1" lifts that shaft. */
  peg: string[];
  /** Colours repeat across ends and picks. */
  warp: string[];
  weft: string[];
}
export interface Design extends Master {
  kind: "weave" | "print" | "style";
  partyId: string;
  itemId: string;
  season: string;
  tags: string;
  weave?: Weave;
  colours: string[];
  by: string;
  createdOn: Day;
}
export const SAMPLE_TYPES = ["labdip", "strikeoff", "handloom", "fit", "pp", "shipment"] as const;
export type SampleType = (typeof SAMPLE_TYPES)[number];
export interface SampleOption {
  code: string;
  note: string;
  /** Measured colour, hundredths of L*, a*, b*. Lab dips only. */
  lab?: [number, number, number];
  recipe: { itemId: string; gpl: Milli }[];
  decision: "" | "approved" | "rejected";
}
export interface SampleRound {
  round: number;
  sentOn: Day;
  courier: string;
  options: SampleOption[];
  decidedOn: Day;
  comment: string;
  result: "" | "approved" | "rejected";
}
export interface Sample extends Row {
  number: string;
  type: SampleType;
  date: Day;
  partyId: string;
  orderId: string;
  itemId: string;
  shadeId: string;
  designId: string;
  size: string;
  dueOn: Day;
  status: "requested" | "working" | "sent" | "approved" | "rejected" | "dropped";
  rounds: SampleRound[];
  note: string;
  by: string;
}
export interface TechPack extends Row {
  itemId: string;
  version: number;
  status: "draft" | "issued";
  partyId: string;
  bom: { id: string; itemId: string; placement: string; perPc: Milli; wastageBp: BasisPoints }[];
  /** Finished measurements in millimetres, one per size. */
  measures: { id: string; point: string; tol: number; bySize: Record<string, number> }[];
  ops: { id: string; name: string; stitch: string; spi: number; smv: Milli }[];
  wash: string;
  packing: string;
  issuedOn: Day;
  by: string;
}

/* ---------- procurement ---------- */
export interface IndentLine {
  id: string;
  itemId: string;
  qty: Milli;
  ordered: Milli;
  note: string;
}
export interface Indent extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  orderId: string;
  needBy: Day;
  reason: string;
  lines: IndentLine[];
  status: "waiting" | "approved" | "rejected" | "ordered" | "cancelled";
  by: string;
}
export interface Rfq extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  replyBy: Day;
  supplierIds: string[];
  lines: { id: string; itemId: string; qty: Milli; indentId: string; indentLineId: string }[];
  status: "open" | "awarded" | "cancelled";
  awardedTo: string;
  awardReason: string;
  by: string;
}
export interface SupplierQuote extends Row {
  rfqId: string;
  partyId: string;
  date: Day;
  payTermId: string;
  freight: Paise;
  lines: { rfqLineId: string; rate: Paise; leadDays: number }[];
  note: string;
}
export interface PoLine {
  id: string;
  itemId: string;
  qty: Milli;
  rate: Minor;
  received: Milli;
  accepted: Milli;
  indentId: string;
  indentLineId: string;
}
export interface PurchaseOrder extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  partyId: string;
  currency: string;
  fx: Paise;
  payTermId: string;
  dueOn: Day;
  lines: PoLine[];
  freight: Minor;
  rfqId: string;
  contractId: string;
  orderId: string;
  status: "waiting" | "open" | "received" | "closed" | "rejected" | "cancelled";
  note: string;
  by: string;
}
export interface CottonContract extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  partyId: string;
  itemId: string;
  station: string;
  cropYear: string;
  bales: number;
  qty: Milli;
  /** Paise per candy of 355.62 kg. */
  candyRate: Paise;
  spec: { staple: number; micMin: number; micMax: number; strength: number; trash: number; moisture: number };
  deliveries: { month: string; bales: number }[];
  payTermId: string;
  status: "waiting" | "open" | "closed" | "rejected" | "cancelled";
  by: string;
}
export interface GateEntry extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  partyId: string;
  poId: string;
  challan: string;
  vehicle: string;
  driver: string;
  gross: Milli;
  tare: Milli;
  inAt: Moment;
  outAt: Moment;
  status: "inside" | "received" | "left";
  by: string;
}
export interface GrnLine {
  id: string;
  poLineId: string;
  itemId: string;
  lotId: string;
  qty: Milli;
  rejected: Milli;
  reason: string;
  value: Paise;
  /** Sent back out of the rejected quantity. */
  returned: Milli;
  /** Sent back out of the accepted quantity. */
  returnedGood: Milli;
}
export interface Grn extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  locationId: string;
  partyId: string;
  poId: string;
  gateId: string;
  challan: string;
  lines: GrnLine[];
  voucherId: string;
  status: "posted" | "cancelled";
  by: string;
}
export interface PurchaseReturn extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  partyId: string;
  grnId: string;
  lines: { grnLineId: string; itemId: string; qty: Milli; rejected: boolean; value: Paise }[];
  reason: string;
  vehicle: string;
  voucherId: string;
  by: string;
}

/* ---------- inventory documents ---------- */
export interface StockLine {
  itemId: string;
  lotId: string;
  qty: Milli;
  value: Paise;
  /** Quantity that reached the other end of a transfer. */
  received?: Milli;
  /** Packages that travelled on this line. */
  pkgIds?: string[];
}
export interface Transfer extends Row {
  number: string;
  date: Day;
  entityId: string;
  fromId: string;
  toId: string;
  lines: StockLine[];
  vehicle: string;
  status: "sent" | "received";
  receivedOn: Day;
  voucherId: string;
  note: string;
  by: string;
}
export interface StockIssue extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  locationId: string;
  purpose: "production" | "maintenance" | "sampling" | "other";
  orderId: string;
  lines: StockLine[];
  voucherId: string;
  note: string;
  by: string;
}
export interface Reservation extends Row {
  date: Day;
  orderId: string;
  itemId: string;
  lotId: string;
  locationId: string;
  qty: Milli;
  used: Milli;
  status: "active" | "released" | "used";
  by: string;
}
export interface StockCount extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  locationId: string;
  lines: { itemId: string; lotId: string; book: Milli; rateValue: Paise; counted: Milli | null; reason: string }[];
  status: "counting" | "waiting" | "posted" | "rejected" | "cancelled";
  voucherId: string;
  by: string;
}
export interface GatePass extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  partyId: string;
  returnable: boolean;
  purpose: string;
  backBy: Day;
  vehicle: string;
  lines: { id: string; what: string; uom: string; qty: Milli; returned: Milli }[];
  status: "out" | "closed";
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
  currencies: Currency;
  inquiries: Inquiry;
  quotes: Quote;
  salesOrders: SalesOrder;
  amendments: Amendment;
  designs: Design;
  samples: Sample;
  techPacks: TechPack;
  indents: Indent;
  rfqs: Rfq;
  supplierQuotes: SupplierQuote;
  purchaseOrders: PurchaseOrder;
  contracts: CottonContract;
  gateEntries: GateEntry;
  grns: Grn;
  purchaseReturns: PurchaseReturn;
  transfers: Transfer;
  stockIssues: StockIssue;
  reservations: Reservation;
  stockCounts: StockCount;
  gatePasses: GatePass;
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
  pkgs: { indexes: { code: (r) => r.code, lot: (r) => r.lotId, item: (r) => r.itemId } },
  pkgLinks: { indexes: { from: (r) => r.fromId, to: (r) => r.toId } },
  stockMoves: { indexes: { item: (r) => r.itemId, doc: (r) => `${r.docType}|${r.docId}` } },
  stockBals: { indexes: { item: (r) => r.itemId, location: (r) => r.locationId } },
  accounts: { indexes: { key: (r) => `${r.tenantId}|${r.key}` } },
  vouchers: { indexes: { ref: (r) => `${r.refType}|${r.refId}`, entity: (r) => r.entityId } },
  accountBals: { indexes: { entity: (r) => r.entityId, account: (r) => r.accountId } },
  dailyReports: { indexes: { deptDate: (r) => `${r.dept}|${r.date}`, date: (r) => r.date, unit: (r) => r.unitId } },
  currencies: {},
  inquiries: { indexes: { party: (r) => r.partyId } },
  quotes: { indexes: { inquiry: (r) => r.inquiryId || undefined, party: (r) => r.partyId } },
  salesOrders: { indexes: { party: (r) => r.partyId, quote: (r) => r.quoteId || undefined, status: (r) => r.status } },
  amendments: { indexes: { order: (r) => r.orderId } },
  designs: {},
  samples: { indexes: { order: (r) => r.orderId || undefined, status: (r) => r.status } },
  techPacks: { indexes: { item: (r) => r.itemId } },
  indents: { indexes: { order: (r) => r.orderId || undefined, status: (r) => r.status } },
  rfqs: {},
  supplierQuotes: { indexes: { rfq: (r) => r.rfqId, party: (r) => r.partyId } },
  purchaseOrders: { indexes: { party: (r) => r.partyId, status: (r) => r.status, contract: (r) => r.contractId || undefined, order: (r) => r.orderId || undefined } },
  contracts: { indexes: { party: (r) => r.partyId } },
  gateEntries: { indexes: { po: (r) => r.poId || undefined, status: (r) => r.status } },
  grns: { indexes: { po: (r) => r.poId, party: (r) => r.partyId, gate: (r) => r.gateId || undefined } },
  purchaseReturns: { indexes: { grn: (r) => r.grnId, party: (r) => r.partyId } },
  transfers: { indexes: { status: (r) => r.status } },
  stockIssues: { indexes: { order: (r) => r.orderId || undefined } },
  reservations: { indexes: { item: (r) => r.itemId, order: (r) => r.orderId } },
  stockCounts: { indexes: { status: (r) => r.status } },
  gatePasses: { indexes: { status: (r) => r.status } },
};
