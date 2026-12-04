import { z } from "zod";
import { must, command, newId, rule, zDay, zNonNeg, zPos } from "../core";
import { postStock } from "../ledgers/stock";
import { INVENTORY_KEY, postVoucher, type PostLine } from "../ledgers/gl";

/** Go-live balances. Stock goes through the stock ledger and the books in the same step. */
export const postOpening = command({
  name: "org.postOpening",
  module: "settings",
  action: "post",
  input: z.object({
    entityId: z.string(),
    date: zDay,
    stock: z.array(z.object({ itemId: z.string(), locationId: z.string(), lot: z.string().min(1), qty: zPos, value: zNonNeg })),
    balances: z.array(z.object({ account: z.string(), dr: zNonNeg, cr: zNonNeg, partyId: z.string().optional() })),
  }),
  run: (tx, i, ctx) => {
    must(tx, "entities", i.entityId);
    const docId = newId(tx, "opn");
    const inv = new Map<string, number>();
    for (const s of i.stock) {
      const item = must(tx, "items", s.itemId);
      const loc = must(tx, "locations", s.locationId);
      rule(must(tx, "units", loc.unitId).entityId === i.entityId, `${loc.name} belongs to another company.`);
      const lotId = newId(tx, "lot");
      tx.insert("lots", { id: lotId, tenantId: ctx.tenantId, code: s.lot, itemId: item.id, attrs: {}, createdOn: i.date });
      postStock(tx, ctx, { date: i.date, itemId: item.id, lotId, locationId: loc.id, qty: s.qty, value: s.value, docType: "opening", docId, reason: "Opening stock" });
      const key = INVENTORY_KEY[item.kind];
      inv.set(key, (inv.get(key) ?? 0) + s.value);
    }
    const lines: PostLine[] = [...inv.entries()].map(([account, dr]) => ({ account, dr }));
    for (const b of i.balances) lines.push({ account: b.account, partyId: b.partyId, dr: b.dr, cr: b.cr });
    const gap = lines.reduce((a, l) => a + (l.dr ?? 0) - (l.cr ?? 0), 0);
    if (gap > 0) lines.push({ account: "equity.opening", cr: gap });
    if (gap < 0) lines.push({ account: "equity.opening", dr: -gap });
    return postVoucher(tx, ctx, {
      entityId: i.entityId,
      type: "opening",
      date: i.date,
      narration: "Opening balances at go-live",
      refType: "opening",
      refId: docId,
      lines,
    });
  },
  summary: (i, _o, r) => `Opening balances for ${r.get("entities", i.entityId)?.name}: ${i.stock.length} stock lines`,
});
