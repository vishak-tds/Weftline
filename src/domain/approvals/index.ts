import { z } from "zod";
import type { Paise } from "@/engine/num";
import { must, command, newId, notify, rule, type Ctx, type R, type T } from "../core";

/** What happens to a document when its approval is decided. Modules register themselves here. */
export interface ApprovalHandler {
  approve: (tx: T, ctx: Ctx, docId: string) => void;
  reject: (tx: T, ctx: Ctx, docId: string, note: string) => void;
  href: (docId: string) => string;
}
const handlers = new Map<string, ApprovalHandler>();
export function registerApproval(docType: string, h: ApprovalHandler): void {
  handlers.set(docType, h);
}
export const approvalHref = (docType: string, docId: string): string => handlers.get(docType)?.href(docId) ?? "/approvals";

/** Opens an approval if a rule asks for one. Returns true when the document must wait. */
export function requestApproval(tx: T, ctx: Ctx, d: { docType: string; docId: string; title: string; detail: string; amount: Paise }): boolean {
  const rules = tx
    .by("approvalRules", "docType", d.docType)
    .filter((x) => x.tenantId === ctx.tenantId && x.active && (x.always || d.amount >= x.minAmount))
    .sort((a, b) => b.minAmount - a.minAmount);
  const hit = rules[0];
  if (!hit) return false;
  const id = newId(tx, "apr");
  tx.insert("approvals", {
    id,
    tenantId: ctx.tenantId,
    ...d,
    roleId: hit.roleId,
    status: "pending",
    requestedBy: ctx.userId,
    at: ctx.now,
    decidedBy: "",
    decidedAt: "",
    note: "",
  });
  notify(tx, ctx, { roleId: hit.roleId, tone: "info", title: "Approval needed", body: d.title, href: "/approvals", approvalId: id });
  return true;
}

/** True while a decision is still awaited on a document. */
export const isWaiting = (r: R, docType: string, docId: string): boolean => r.by("approvals", "doc", `${docType}|${docId}`).some((a) => a.status === "pending");

/** Closes open requests when the document itself is withdrawn or turned down elsewhere. */
export function withdrawApprovals(tx: T, ctx: Ctx, docType: string, docId: string, note: string): void {
  for (const a of tx.by("approvals", "doc", `${docType}|${docId}`)) {
    if (a.status !== "pending") continue;
    tx.update("approvals", a.id, { status: "rejected", decidedBy: ctx.userId, decidedAt: ctx.now, note });
    for (const n of tx.all("notices")) if (n.approvalId === a.id) tx.remove("notices", n.id);
  }
}

export const decideApproval = command({
  name: "approvals.decide",
  module: "overview",
  action: "approve",
  input: z.object({ id: z.string(), approve: z.boolean(), note: z.string() }),
  run: (tx, i, ctx) => {
    const a = must(tx, "approvals", i.id);
    rule(a.status === "pending", "This has already been decided.");
    const user = must(tx, "users", ctx.userId);
    rule(user.roleId === a.roleId || user.roleId === "role_md", "This approval is waiting for another role.");
    rule(a.requestedBy !== ctx.userId, "You cannot approve your own request.");
    rule(i.approve || i.note.trim().length > 0, "Say why you are rejecting it.", "note");
    const h = handlers.get(a.docType);
    rule(h, `No handler for ${a.docType}.`);
    if (i.approve) h.approve(tx, ctx, a.docId);
    else h.reject(tx, ctx, a.docId, i.note);
    for (const n of tx.all("notices")) if (n.approvalId === a.id) tx.remove("notices", n.id);
    const requester = tx.get("users", a.requestedBy);
    if (requester) {
      notify(tx, ctx, {
        roleId: requester.roleId,
        tone: i.approve ? "good" : "bad",
        title: i.approve ? "Approved" : "Rejected",
        body: i.note ? `${a.title}: ${i.note}` : a.title,
        href: h.href(a.docId),
      });
    }
    return tx.update("approvals", a.id, {
      status: i.approve ? "approved" : "rejected",
      decidedBy: ctx.userId,
      decidedAt: ctx.now,
      note: i.note,
    });
  },
  summary: (i, o) => `${i.approve ? "Approved" : "Rejected"}: ${o.title}`,
  ref: (i) => i.id,
});
