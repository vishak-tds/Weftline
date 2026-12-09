import { Pill } from "./kit";
import type { Tone } from "./tone";

/** The words and colour for every document status, in one place. */
const MAP = {
  inquiry: { open: ["info", "Open"], quoted: ["info", "Quoted"], won: ["good", "Won"], lost: ["plain", "Lost"] },
  quote: { draft: ["plain", "Draft"], waiting: ["warn", "Waiting for approval"], sent: ["info", "With the buyer"], accepted: ["good", "Accepted"], lost: ["plain", "Not taken"] },
  order: { draft: ["plain", "Draft"], waiting: ["warn", "Waiting for approval"], confirmed: ["good", "Confirmed"], shipped: ["plain", "Shipped"], cancelled: ["bad", "Cancelled"] },
  amendment: { waiting: ["warn", "Waiting for approval"], applied: ["good", "Applied"], rejected: ["bad", "Rejected"] },
  sample: { requested: ["plain", "Asked for"], working: ["info", "Being made"], sent: ["info", "With the buyer"], approved: ["good", "Approved"], rejected: ["bad", "Rejected, redo"], dropped: ["plain", "Dropped"] },
  techpack: { draft: ["plain", "Draft"], issued: ["good", "Issued"] },
  indent: { waiting: ["warn", "Waiting for approval"], approved: ["info", "Approved, to buy"], rejected: ["bad", "Rejected"], ordered: ["good", "Ordered"], cancelled: ["plain", "Cancelled"] },
  rfq: { open: ["info", "Open"], awarded: ["good", "Awarded"], cancelled: ["plain", "Cancelled"] },
  po: { waiting: ["warn", "Waiting for approval"], open: ["info", "Open"], received: ["good", "Received"], closed: ["plain", "Closed short"], rejected: ["bad", "Rejected"], cancelled: ["plain", "Cancelled"] },
  contract: { waiting: ["warn", "Waiting for approval"], open: ["info", "Open"], closed: ["good", "Completed"], rejected: ["bad", "Rejected"], cancelled: ["plain", "Cancelled"] },
  gate: { inside: ["warn", "Inside, to receive"], received: ["info", "Received, still inside"], left: ["plain", "Left"] },
  grn: { posted: ["good", "Posted"], cancelled: ["bad", "Cancelled"] },
  transfer: { sent: ["warn", "On the way"], received: ["good", "Received"] },
  reservation: { active: ["info", "Held"], released: ["plain", "Released"], used: ["good", "Used"] },
  count: { counting: ["info", "Counting"], waiting: ["warn", "Waiting for approval"], posted: ["good", "Posted"], rejected: ["bad", "Rejected"], cancelled: ["plain", "Cancelled"] },
  gatepass: { out: ["warn", "Out"], closed: ["plain", "Closed"] },
  production: { posted: ["good", "Posted"], reversed: ["bad", "Taken back"] },
  spinlot: { running: ["info", "Running"], closed: ["plain", "Closed"] },
  lab: { ok: ["good", "Within limits"], watch: ["warn", "Near a limit"], out: ["bad", "Outside limits"] },
  warpset: { warped: ["warn", "Warped, to size"], ready: ["good", "On beams"], cancelled: ["bad", "Taken back"] },
  beam: { store: ["good", "In store"], planned: ["info", "Planned"], running: ["plain", "On a loom"] },
  grade: { A: ["good", "A"], B: ["warn", "B"], C: ["bad", "C"], hold: ["warn", "On hold"] },
  knitrun: { planned: ["plain", "Planned"], running: ["info", "Running"], done: ["good", "Finished"], cancelled: ["bad", "Cancelled"] },
  breakdown: { open: ["bad", "Not taken up"], working: ["warn", "Being repaired"], closed: ["good", "Closed"] },
  check: { open: ["warn", "Open"], closed: ["good", "Closed"] },
  machine: { running: ["good", "Running"], stopped: ["bad", "Stopped"], maintenance: ["warn", "Maintenance"] },
  pkg: { open: ["good", "In stock"], used: ["plain", "Used"], shipped: ["plain", "Shipped"] },
  batch: { planned: ["plain", "Planned"], running: ["info", "On the floor"], done: ["good", "Finished"], cancelled: ["bad", "Cancelled"] },
  recipe: { draft: ["warn", "Draft"], approved: ["good", "Approved"], retired: ["plain", "Retired"] },
  shade: { pass: ["good", "Passed"], add: ["warn", "Top-up"], strip: ["bad", "Strip and redye"] },
  lay: { planned: ["info", "Planned"], cut: ["good", "Cut"], cancelled: ["bad", "Cancelled"] },
  bundle: { cut: ["plain", "Cut, waiting"], line: ["info", "On the line"], sewn: ["warn", "Sewn, to check"], checked: ["good", "Checked"], packed: ["plain", "Packed"] },
  lineplan: { running: ["info", "Running"], done: ["plain", "Finished"] },
  result: { pass: ["good", "Passed"], fail: ["bad", "Failed"], hold: ["warn", "On hold"] },
  ncr: { open: ["bad", "Open"], action: ["warn", "Being put right"], verify: ["info", "To be checked"], closed: ["good", "Closed"] },
  hold: { held: ["warn", "On hold"], released: ["good", "Released"], rejected: ["bad", "Rejected"] },
  complaint: { open: ["bad", "Open"], investigating: ["warn", "Looking into it"], answered: ["info", "Answered"], closed: ["good", "Closed"] },
  cert: { valid: ["good", "Valid"], soon: ["warn", "Ends soon"], ended: ["bad", "Ended"] },
  severity: { minor: ["plain", "Minor"], major: ["warn", "Major"], critical: ["bad", "Critical"] },
  plan: { late: ["bad", "Late"], risk: ["warn", "At risk"], ok: ["good", "On plan"], done: ["plain", "Done"] },
  task: { done: ["good", "Done"], doneLate: ["warn", "Done late"], late: ["bad", "Late"], due: ["info", "Due within a week"], open: ["plain", "Coming"] },
  stage: { done: ["good", "Done"], running: ["info", "Running"], late: ["bad", "Behind"], waiting: ["plain", "Not started"] },
  job: { waiting: ["plain", "Nothing moved yet"], out: ["info", "Goods at the other side"], back: ["warn", "Back, not billed"], billed: ["good", "Billed"], closed: ["plain", "Closed"], cancelled: ["bad", "Cancelled"] },
  costsheet: { draft: ["warn", "Draft"], approved: ["good", "Approved"], retired: ["plain", "Retired"] },
  shortage: { late: ["bad", "Late"], soon: ["warn", "Order now"], ok: ["good", "In time"] },
} as const satisfies Record<string, Record<string, readonly [Tone, string]>>;

export type StatusOf = keyof typeof MAP;
export const statusText = (of: StatusOf, value: string): string => (MAP[of] as Record<string, readonly [Tone, string]>)[value]?.[1] ?? value;
export const statusOptions = (of: StatusOf): { value: string; label: string }[] => Object.entries(MAP[of]).map(([value, x]) => ({ value, label: (x as readonly [Tone, string])[1] }));
export function Status({ of, value, className }: { of: StatusOf; value: string; className?: string }) {
  const hit = (MAP[of] as Record<string, readonly [Tone, string]>)[value];
  return (
    <Pill tone={hit?.[0] ?? "plain"} className={className}>
      {hit?.[1] ?? value}
    </Pill>
  );
}
