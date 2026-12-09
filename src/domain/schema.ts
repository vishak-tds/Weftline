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
  /** Where people may clock in. */
  site?: { lat: number; lng: number; radiusM: number };
}
/** What a place is for, so production knows where to take from and put to. */
export const LOCATION_USES = ["bale", "yarn", "beam", "grey", "finished", "stores", "floor", "qc", "waste", "goods", "dyes", "trims", "hold"] as const;
export type LocationUse = (typeof LOCATION_USES)[number];
export interface Location extends Master {
  unitId: string;
  kind: "store" | "wip" | "qc" | "transit" | "party";
  use: LocationUse | "";
  /** For a place at a job worker's premises: whose. */
  partyId?: string;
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

export const ITEM_KINDS = ["cotton", "mixing", "yarn", "grey", "finished", "garment", "dye", "chemical", "trim", "packing", "spare", "fuel", "waste"] as const;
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
  kind: "bale" | "mix" | "bag" | "pallet" | "set" | "beam" | "roll" | "batch" | "bundle" | "carton" | "drum" | "box";
  code: string;
  itemId: string;
  lotId: string;
  locationId: string;
  /** "own" or a party id when the goods belong to someone else. */
  ownerId: string;
  qty: Milli;
  status: "open" | "used" | "shipped";
  attrs: Record<string, string | number>;
  /** The production entry that made it. */
  madeIn?: string;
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
  /** Set when the goods go to the other company of the group. */
  toEntityId?: string;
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

/* ---------- production ---------- */
export const PROD_KINDS = ["laydown", "cone", "spinwaste", "warp", "size", "weave", "fell", "knit", "dye", "cut", "pack", "jobwork"] as const;
export type ProdKind = (typeof PROD_KINDS)[number];
export interface ProdIn {
  itemId: string;
  lotId: string;
  locationId: string;
  qty: Milli;
  /** Weight, for goods counted in metres or pieces. Left out when the quantity is the weight. */
  kg?: Milli;
  value: Paise;
  /** Cones, size chemicals and the like: they add cost but not weight. */
  extra: boolean;
  draws: { pkgId: string; qty: Milli }[];
}
export interface ProdPiece {
  pkgId: string;
  qty: Milli;
  machineId: string;
  runId: string;
}
export interface ProdOut {
  itemId: string;
  lotId: string;
  locationId: string;
  qty: Milli;
  /** Weight of material inside, in thousandths of a kg. The same as qty when the item is weighed. */
  kg: Milli;
  value: Paise;
  pieces: ProdPiece[];
}
/** One step of making: what went in, what came out, what was lost. Weight in always equals weight out. */
export interface Production extends Row {
  number: string;
  date: Day;
  shift: string;
  entityId: string;
  unitId: string;
  dept: Dept;
  kind: ProdKind;
  /** The laydown, yarn lot, warp set or programme it belongs to. */
  refId: string;
  orderId: string;
  inputs: ProdIn[];
  outputs: ProdOut[];
  waste: { itemId: string; lotId: string; locationId: string; qty: Milli; value: Paise; processId: string }[];
  lossQty: Milli;
  lossValue: Paise;
  /** Making cost added to the goods at the item's standard. */
  making: Paise;
  /** What each machine made, for goods that are not labelled one by one. */
  split?: Record<string, Milli>;
  voucherId: string;
  status: "posted" | "reversed";
  note: string;
  by: string;
}

/* ---------- spinning ---------- */
/** Fibre values: staple mm, micronaire, strength g/tex, trash %, each in hundredths. */
export interface Fibre {
  staple: number;
  mic: number;
  strength: number;
  trash: number;
}
export interface Laydown extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  mixItemId: string;
  lotId: string;
  productionId: string;
  bales: number;
  qty: Milli;
  lines: { itemId: string; lotId: string; bales: number; qty: Milli; fibre: Fibre }[];
  fibre: Fibre;
  /** Spread of micronaire between bales, in basis points. */
  micCvBp: BasisPoints;
  note: string;
  by: string;
}
/** A yarn lot being spun: one count from one mixing until it is closed. */
export interface SpinLot extends Row {
  code: string;
  date: Day;
  entityId: string;
  unitId: string;
  itemId: string;
  mixItemId: string;
  lotId: string;
  orderId: string;
  /** Yarn expected from the mixing, in basis points. */
  realisationBp: BasisPoints;
  status: "running" | "closed";
  closedOn: Day;
  note: string;
  by: string;
}
export interface SpinShiftLine {
  machineId: string;
  spinLotId: string;
  kg: Milli;
  effBp: BasisPoints;
  doffs: number;
  breaks: number;
}
/** What one process made in one shift, machine by machine. */
export interface SpinShift extends Row {
  date: Day;
  shift: string;
  unitId: string;
  processId: string;
  lines: SpinShiftLine[];
  by: string;
}
export interface LabTest extends Row {
  number: string;
  date: Day;
  unitId: string;
  stage: "sliver" | "roving" | "yarn";
  spinLotId: string;
  machineId: string;
  /** Readings by name, in hundredths. */
  values: Record<string, number>;
  result: "ok" | "watch" | "out";
  note: string;
  by: string;
}

/* ---------- weaving ---------- */
export interface WarpSet extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  /** The grey cloth it is for. */
  itemId: string;
  yarnId: string;
  lotId: string;
  pkgId: string;
  orderId: string;
  machineId: string;
  ends: number;
  metres: Milli;
  kg: Milli;
  status: "warped" | "ready" | "cancelled";
  beams: string[];
  sizedOn: Day;
  sizeMachineId: string;
  pickupBp: BasisPoints;
  by: string;
}
/** One beam on one loom. */
export interface LoomRun extends Row {
  unitId: string;
  loomId: string;
  setId: string;
  beamId: string;
  itemId: string;
  weftId: string;
  orderId: string;
  status: "planned" | "running" | "done" | "dropped";
  plannedOn: Day;
  startedAt: Moment;
  endedAt: Moment;
  /** Cloth the beam can give. */
  metres: Milli;
  woven: Milli;
  doffed: Milli;
  by: string;
}
export interface LoomShiftLine {
  loomId: string;
  runId: string;
  picks: number;
  metres: Milli;
  effBp: BasisPoints;
  warp: number;
  weft: number;
  lost: number;
}
export interface LoomShift extends Row {
  date: Day;
  shift: string;
  unitId: string;
  lines: LoomShiftLine[];
  by: string;
}
/** One fault: what it is, metres from the start in thousandths, its length in millimetres and, when noted, centimetres from the left edge. */
export type Fault = [defectId: string, at: Milli, size: number, across?: number];
export interface Inspection extends Row {
  number: string;
  date: Day;
  shift: string;
  entityId: string;
  unitId: string;
  dept: Dept;
  pkgId: string;
  itemId: string;
  lotId: string;
  machineId: string;
  runId: string;
  /** Length or weight on the doff, and as checked. */
  made: Milli;
  qty: Milli;
  metres: Milli;
  widthIn: number;
  faults: Fault[];
  points: number;
  /** Points per 100 square yards, in hundredths. */
  score: number;
  grade: "A" | "B" | "C" | "hold";
  note: string;
  by: string;
}

/* ---------- knitting ---------- */
export interface KnitRun extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  itemId: string;
  orderId: string;
  lotId: string;
  qty: Milli;
  rollKg: Milli;
  loopMm: number;
  gsm: number;
  yarns: { itemId: string; shareBp: BasisPoints }[];
  machineIds: string[];
  dueOn: Day;
  status: "planned" | "running" | "done" | "cancelled";
  note: string;
  by: string;
}


/* ---------- processing ---------- */
export interface RecipeLine {
  itemId: string;
  /** Dyes as a percentage on the weight of the cloth, chemicals in grams a litre. Both in thousandths. */
  unit: "owf" | "gpl";
  amount: Milli;
}
export interface Recipe extends Row {
  number: string;
  date: Day;
  shadeId: string;
  itemId: string;
  /** The lab dip the recipe was taken from. */
  sampleId: string;
  method: "pad" | "exhaust" | "print";
  /** Litres of liquor for each kg of cloth, in hundredths: 600 is 1:6, 70 is a 70% pick-up. */
  liquor: number;
  lines: RecipeLine[];
  /** Strength used in bulk against the lab, in basis points. */
  bulkBp: BasisPoints;
  version: number;
  status: "draft" | "approved" | "retired";
  note: string;
  by: string;
}
export interface BatchStage {
  processId: string;
  machineId: string;
  at: Moment;
  by: string;
  note: string;
}
export interface Dose {
  itemId: string;
  lotId: string;
  qty: Milli;
  at: Moment;
  /** A top-up after a shade check. */
  add: boolean;
}
export interface ShadeCheck {
  at: Moment;
  /** Measured colour, hundredths of L*, a*, b*. */
  lab: [number, number, number];
  /** CMC(2:1) difference from the standard, in hundredths. */
  de: number;
  result: "pass" | "add" | "strip";
  note: string;
  by: string;
}
/** A lot of grey cloth going through the process house together. */
export interface ProcBatch extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  itemId: string;
  greyId: string;
  lotId: string;
  shadeId: string;
  orderId: string;
  routeId: string;
  recipeId: string;
  machineId: string;
  /** Grey taken in, by lot, with the rolls that came. */
  grey: { lotId: string; qty: Milli; pkgIds: string[] }[];
  /** The batch labels made when it started, one for each grey lot. */
  pkgIds: string[];
  qty: Milli;
  kg: Milli;
  stages: BatchStage[];
  doses: Dose[];
  checks: ShadeCheck[];
  /** Width in hundredths of a cm, weight in grams a square metre, shrinkage in basis points (minus is shrinking). */
  finish?: { widthCm: number; gsm: number; shrinkL: BasisPoints; shrinkW: BasisPoints };
  planStart: Moment;
  planHours: number;
  status: "planned" | "running" | "done" | "cancelled";
  productionId: string;
  note: string;
  by: string;
}
/** One day at the effluent plant. Readings in hundredths. */
export interface EtpLog extends Row {
  date: Day;
  unitId: string;
  waterKl: Milli;
  effluentKl: Milli;
  recycledKl: Milli;
  sludgeKg: Milli;
  inlet: Record<string, number>;
  outlet: Record<string, number>;
  note: string;
  by: string;
}

/* ---------- garments ---------- */
export interface Lay extends Row {
  number: string;
  date: Day;
  entityId: string;
  unitId: string;
  orderId: string;
  itemId: string;
  shadeId: string;
  fabricId: string;
  /** Shade band of the rolls in the lay, so pieces of one garment match. */
  band: string;
  rollIds: string[];
  markerM: Milli;
  markerEffBp: BasisPoints;
  plies: number;
  ratio: { size: string; n: number }[];
  pcs: number;
  bundleSize: number;
  fabricQty: Milli;
  status: "planned" | "cut" | "cancelled";
  productionId: string;
  note: string;
  by: string;
}
/** What a sewing line is making, and how its people are spread over the operations. */
export interface LinePlan extends Row {
  unitId: string;
  lineId: string;
  orderId: string;
  itemId: string;
  startedOn: Day;
  operators: number;
  targetEffBp: BasisPoints;
  alloc: { opId: string; operators: number }[];
  status: "running" | "done";
  by: string;
}
/** A line's output hour by hour, from 09:00. */
export interface LineDay extends Row {
  date: Day;
  unitId: string;
  lineId: string;
  orderId: string;
  itemId: string;
  operators: number;
  target: number;
  hours: number[];
  defects: number[];
  by: string;
}

/* ---------- quality ---------- */
export interface QcPlan extends Master {
  stage: "incoming" | "process" | "final";
  dept: Dept | "";
  itemKind: ItemKind | "";
  checks: { name: string; method: string; unit: string; min?: number; max?: number; every: string }[];
  about: string;
}
export interface QcCheck extends Row {
  number: string;
  date: Day;
  stage: "incoming" | "process";
  unitId: string;
  planId: string;
  refType: "grn" | "lot" | "batch" | "line" | "pkg";
  refId: string;
  itemId: string;
  lotId: string;
  sample: number;
  /** Readings in hundredths, in the plan's order. */
  readings: { name: string; value: number; ok: boolean }[];
  result: "pass" | "fail" | "hold";
  note: string;
  by: string;
}
export interface AqlInspection extends Row {
  number: string;
  date: Day;
  unitId: string;
  orderId: string;
  itemId: string;
  shadeId: string;
  lotQty: number;
  cartons: number;
  code: string;
  sample: number;
  /** Acceptable quality levels in hundredths: 250 is 2.5. */
  aqlMajor: number;
  aqlMinor: number;
  found: { defectId: string; level: "critical" | "major" | "minor"; count: number }[];
  pkgIds: string[];
  result: "pass" | "fail";
  inspector: string;
  note: string;
  by: string;
}
export interface FabricTest extends Row {
  number: string;
  date: Day;
  unitId: string;
  itemId: string;
  lotId: string;
  batchId: string;
  orderId: string;
  results: { test: string; method: string; value: string; need: string; ok: boolean }[];
  result: "pass" | "fail";
  lab: string;
  note: string;
  by: string;
}
export interface Ncr extends Row {
  number: string;
  date: Day;
  unitId: string;
  dept: Dept | "";
  source: "inspection" | "complaint" | "audit" | "floor" | "supplier";
  refId: string;
  what: string;
  qty: string;
  severity: "minor" | "major" | "critical";
  containment: string;
  cause: string;
  correction: string;
  corrective: string;
  preventive: string;
  ownerId: string;
  dueOn: Day;
  status: "open" | "action" | "verify" | "closed";
  closedOn: Day;
  verifiedBy: string;
  by: string;
}
export interface Hold extends Row {
  number: string;
  date: Day;
  unitId: string;
  itemId: string;
  lotId: string;
  fromId: string;
  holdId: string;
  qty: Milli;
  pkgIds: string[];
  /** Orders' claims taken off the goods while they are held; given back on release. */
  claims: { orderId: string; qty: Milli }[];
  reason: string;
  ncrId: string;
  status: "held" | "released" | "rejected";
  decidedOn: Day;
  decidedBy: string;
  decision: string;
  by: string;
}
export interface Certificate extends Row {
  kind: "site" | "product";
  standard: string;
  issuer: string;
  number: string;
  scope: string;
  unitIds: string[];
  orderId: string;
  lotIds: string[];
  validFrom: Day;
  validTo: Day;
  note: string;
  by: string;
}
export interface Complaint extends Row {
  number: string;
  date: Day;
  partyId: string;
  orderId: string;
  itemId: string;
  category: "shade" | "measurement" | "stitching" | "fabric" | "packing" | "late" | "other";
  what: string;
  qty: number;
  severity: "minor" | "major" | "critical";
  claim: Minor;
  currency: string;
  status: "open" | "investigating" | "answered" | "closed";
  ncrId: string;
  answer: string;
  settled: Minor;
  closedOn: Day;
  by: string;
}

/* ---------- planning and time-and-action ---------- */
/** What a time-and-action task waits for. Tasks with an event are ticked off by the records themselves. */
export const TNA_EVENTS = ["confirm", "labdip", "techpack", "pp", "yarn", "grey", "fabric", "cut", "sewing", "aql", "packed", "ship"] as const;
export type TnaEvent = (typeof TNA_EVENTS)[number];
export interface TnaTemplate extends Master {
  kind: SaleKind;
  /** Usual days from confirming to shipping, for orders with little time. */
  leadDays: number;
  /** Offset is days from the ship date: -30 is a month before. */
  tasks: { id: string; name: string; role: string; offset: number; event: TnaEvent | ""; critical: boolean }[];
  /** Production stages, as offsets from the ship date. */
  stages: { dept: Dept; from: number; to: number }[];
}
export interface PlanTask {
  id: string;
  name: string;
  role: string;
  event: TnaEvent | "";
  critical: boolean;
  /** The date it is planned for now, and the date first planned. */
  planned: Day;
  original: Day;
  /** Done by hand; done by an event is worked out from the records. */
  done: Day;
  doneBy: string;
  note: string;
}
export interface PlanStage {
  dept: Dept;
  itemId: string;
  qty: Milli;
  start: Day;
  end: Day;
  originalStart: Day;
  originalEnd: Day;
}
export interface OrderPlan extends Row {
  orderId: string;
  templateId: string;
  tasks: PlanTask[];
  stages: PlanStage[];
  replans: { date: Day; at: string; by: string; reason: string; was: Day; now: Day }[];
  status: "active" | "done" | "cancelled";
  by: string;
}

/* ---------- job work ---------- */
export interface JobOrder extends Row {
  number: string;
  date: Day;
  /** Out: our goods go to a job worker. In: a party's goods come to us. */
  way: "out" | "in";
  unitId: string;
  partyId: string;
  process: string;
  sendItemId: string;
  getItemId: string;
  /** What goes out (or comes in), in the sent item's unit. */
  qty: Milli;
  /** Charge per unit of the item made, in paise. */
  rate: Paise;
  /** Loss allowed on weight, in basis points. More is a shortage the job worker pays for. */
  lossBp: BasisPoints;
  dueOn: Day;
  orderId: string;
  partyRef: string;
  status: "open" | "closed" | "cancelled";
  note: string;
  by: string;
}
export interface JobMove extends Row {
  number: string;
  date: Day;
  jobId: string;
  /** send: our goods out on a challan; receive: back from the job worker; take: a party's goods in; work: done on them; return: back to the party. */
  kind: "send" | "receive" | "take" | "work" | "return";
  itemId: string;
  lotId: string;
  qty: Milli;
  kg: Milli;
  pkgIds: string[];
  /** Value of our goods moved; nothing for a party's. */
  value: Paise;
  /** On a receipt: weight lost within the allowance, the shortage beyond it, and what the shortage is worth. */
  lossKg: Milli;
  shortKg: Milli;
  shortValue: Paise;
  productionId: string;
  vehicle: string;
  partyRef: string;
  billId: string;
  note: string;
  by: string;
}
export interface JobBill extends Row {
  number: string;
  date: Day;
  jobId: string;
  /** In: the job worker's bill to us. Out: our bill to the party. */
  way: "in" | "out";
  moveIds: string[];
  qty: Milli;
  rate: Paise;
  charges: Paise;
  recovery: Paise;
  net: Paise;
  partyRef: string;
  voucherId: string;
  by: string;
}

/* ---------- costing ---------- */
export const COST_KINDS = ["yarn", "fabric", "knit", "garment"] as const;
export type CostKind = (typeof COST_KINDS)[number];
export interface CostSheet extends Row {
  number: string;
  date: Day;
  kind: CostKind;
  itemId: string;
  orderId: string;
  version: number;
  /** What the calculator was given, each a whole number in its own unit. */
  inputs: Record<string, number>;
  /** The cost of one unit, line by line, in paise. */
  lines: { key: string; label: string; basis: string; amount: Paise }[];
  cost: Paise;
  /** Selling price of one unit in rupees, from the order or the quote; nothing if not yet priced. */
  price: Paise;
  status: "draft" | "approved" | "retired";
  note: string;
  by: string;
}

/* ---------- floor ---------- */
export interface Stop extends Row {
  date: Day;
  shift: string;
  unitId: string;
  dept: Dept;
  machineId: string;
  reasonId: string;
  from: Moment;
  /** Empty while the machine is still stopped. */
  to: Moment | "";
  minutes: number;
  breakdownId: string;
  note: string;
  by: string;
}
export interface Breakdown extends Row {
  number: string;
  date: Day;
  unitId: string;
  dept: Dept;
  machineId: string;
  what: string;
  urgent: boolean;
  photo: string;
  status: "open" | "working" | "closed";
  openedAt: Moment;
  takenAt: Moment | "";
  takenBy: string;
  closedAt: Moment | "";
  closedBy: string;
  action: string;
  by: string;
}
export interface FloorCheck extends Row {
  number: string;
  date: Day;
  shift: string;
  unitId: string;
  dept: Dept;
  machineId: string;
  pkgId: string;
  defectId: string;
  what: string;
  photo: string;
  status: "open" | "closed";
  action: string;
  closedBy: string;
  closedOn: Day;
  at: Moment;
  by: string;
}
export interface Punch extends Row {
  userId: string;
  unitId: string;
  date: Day;
  shift: string;
  kind: "in" | "out";
  at: Moment;
  /** Metres from the gate; -1 when the place was not shared. */
  distance: number;
  inside: boolean;
  how: "location" | "demo" | "none";
  note: string;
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
  productions: Production;
  laydowns: Laydown;
  spinLots: SpinLot;
  spinShifts: SpinShift;
  labTests: LabTest;
  warpSets: WarpSet;
  loomRuns: LoomRun;
  loomShifts: LoomShift;
  inspections: Inspection;
  knitRuns: KnitRun;
  stops: Stop;
  breakdowns: Breakdown;
  floorChecks: FloorCheck;
  punches: Punch;
  recipes: Recipe;
  procBatches: ProcBatch;
  etpLogs: EtpLog;
  lays: Lay;
  linePlans: LinePlan;
  lineDays: LineDay;
  qcPlans: QcPlan;
  qcChecks: QcCheck;
  aqls: AqlInspection;
  fabricTests: FabricTest;
  ncrs: Ncr;
  holds: Hold;
  certs: Certificate;
  complaints: Complaint;
  tnaTemplates: TnaTemplate;
  orderPlans: OrderPlan;
  jobOrders: JobOrder;
  jobMoves: JobMove;
  jobBills: JobBill;
  costSheets: CostSheet;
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
  pkgs: { indexes: { code: (r) => r.code, lot: (r) => r.lotId, item: (r) => r.itemId, kind: (r) => r.kind, open: (r) => (r.status === "open" ? r.locationId : undefined) } },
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
  productions: { indexes: { ref: (r) => r.refId || undefined, kind: (r) => r.kind, date: (r) => `${r.dept}|${r.date}`, order: (r) => r.orderId || undefined } },
  laydowns: { indexes: { mix: (r) => r.mixItemId, lot: (r) => r.lotId } },
  spinLots: { indexes: { status: (r) => r.status, lot: (r) => r.lotId } },
  spinShifts: { indexes: { date: (r) => r.date, key: (r) => `${r.date}|${r.shift}|${r.processId}` } },
  labTests: { indexes: { lot: (r) => r.spinLotId || undefined } },
  warpSets: { indexes: { status: (r) => r.status, lot: (r) => r.lotId, order: (r) => r.orderId || undefined } },
  loomRuns: { indexes: { loom: (r) => r.loomId, status: (r) => r.status, beam: (r) => r.beamId, order: (r) => r.orderId || undefined, set: (r) => r.setId } },
  loomShifts: { indexes: { date: (r) => r.date, key: (r) => `${r.date}|${r.shift}` } },
  inspections: { indexes: { pkg: (r) => r.pkgId, date: (r) => `${r.dept}|${r.date}`, run: (r) => r.runId || undefined } },
  knitRuns: { indexes: { status: (r) => r.status, order: (r) => r.orderId || undefined, lot: (r) => r.lotId } },
  stops: { indexes: { machine: (r) => r.machineId, date: (r) => `${r.dept}|${r.date}`, open: (r) => (r.to ? undefined : r.dept) } },
  breakdowns: { indexes: { status: (r) => r.status, machine: (r) => r.machineId } },
  floorChecks: { indexes: { status: (r) => r.status, dept: (r) => r.dept } },
  punches: { indexes: { date: (r) => r.date, user: (r) => r.userId } },
  recipes: { indexes: { shade: (r) => r.shadeId, sample: (r) => r.sampleId || undefined } },
  procBatches: { indexes: { status: (r) => r.status, order: (r) => r.orderId || undefined, date: (r) => r.date, lot: (r) => r.lotId } },
  etpLogs: { indexes: { date: (r) => r.date } },
  lays: { indexes: { status: (r) => r.status, order: (r) => r.orderId || undefined, date: (r) => r.date } },
  linePlans: { indexes: { line: (r) => r.lineId, status: (r) => r.status, order: (r) => r.orderId || undefined } },
  lineDays: { indexes: { date: (r) => r.date, line: (r) => r.lineId } },
  qcPlans: {},
  qcChecks: { indexes: { date: (r) => r.date, ref: (r) => r.refId || undefined } },
  aqls: { indexes: { order: (r) => r.orderId || undefined, date: (r) => r.date } },
  fabricTests: { indexes: { date: (r) => r.date, batch: (r) => r.batchId || undefined, order: (r) => r.orderId || undefined } },
  ncrs: { indexes: { status: (r) => r.status, ref: (r) => r.refId || undefined } },
  holds: { indexes: { status: (r) => r.status } },
  certs: {},
  complaints: { indexes: { status: (r) => r.status, order: (r) => r.orderId || undefined, party: (r) => r.partyId } },
  tnaTemplates: {},
  orderPlans: { indexes: { order: (r) => r.orderId, status: (r) => r.status } },
  jobOrders: { indexes: { status: (r) => r.status, party: (r) => r.partyId, way: (r) => r.way } },
  jobMoves: { indexes: { job: (r) => r.jobId } },
  jobBills: { indexes: { job: (r) => r.jobId } },
  costSheets: { indexes: { item: (r) => r.itemId, order: (r) => r.orderId || undefined } },
};
