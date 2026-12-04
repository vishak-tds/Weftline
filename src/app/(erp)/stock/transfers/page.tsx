"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { diffDays, fmtDay } from "@/engine/dates";
import { fmtMoney0, fmtQ, fmtQu } from "@/engine/num";
import { receiveTransfer, sendTransfer } from "@/domain/inventory/commands";
import type { Transfer } from "@/domain/schema";
import { MovesCard, VoucherCard } from "@/ui/docs";
import { Button, Drawer, Pill } from "@/ui/kit";
import { FArea, FDate, FPick, FText, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";
import { StockLines, blank, toLines } from "../lines";

interface Shown {
  t: Transfer;
  from: string;
  to: string;
  what: string;
  value: number;
}

export default function TransfersPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("transfers")
        .filter((t) => t.tenantId === tenant.id)
        .map((t): Shown => {
          const first = r.get("items", t.lines[0]?.itemId ?? "")?.name ?? "";
          return { t, from: r.get("locations", t.fromId)?.name ?? "", to: r.get("locations", t.toId)?.name ?? "", what: t.lines.length > 1 ? `${first} and ${t.lines.length - 1} more` : first, value: t.lines.reduce((a, l) => a + l.value, 0) };
        })
        .sort((a, b) => Number(b.t.status === "sent") - Number(a.t.status === "sent") || (a.t.number < b.t.number ? 1 : -1)),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Transfer", value: (x) => x.t.number },
    { key: "date", label: "Sent", value: (x) => x.t.date, cell: (x) => fmtDay(x.t.date) },
    { key: "from", label: "From", value: (x) => x.from },
    { key: "to", label: "To", value: (x) => x.to },
    { key: "what", label: "Goods", value: (x) => x.what },
    { key: "value", label: "Value", right: true, value: (x) => x.value / 100, cell: (x) => fmtMoney0(x.value) },
    {
      key: "status",
      label: "Status",
      value: (x) => statusText("transfer", x.t.status),
      cell: (x) => (x.t.lines.some((l) => l.received !== undefined && l.received < l.qty) ? <Pill tone="warn">Received short</Pill> : <Status of="transfer" value={x.t.status} />),
    },
  ];
  const open = rows.find((x) => x.t.id === id);
  const late = rows.filter((x) => x.t.status === "sent" && diffDays(today, x.t.date) > 2).length;
  return (
    <AreaPage
      area="stock"
      title="Transfers"
      sub={`Stock moving between our own stores. Between units it stays on the way until it is received${late ? `; ${late} ${late === 1 ? "has" : "have"} been on the way over two days` : ""}.`}
      access={{ module: "inventory" }}
      tools={
        can("inventory", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> Send stock
          </Button>
        )
      }
    >
      <List rows={rows} columns={columns} rowKey={(x) => x.t.id} rowLabel={(x) => x.t.number} onOpen={(x) => setId(x.t.id)} searchHint="Search transfers" filters={[{ key: "status", label: "Status", options: statusOptions("transfer"), test: (x, v) => x.t.status === v }]} exportName={can("inventory", "export") ? "transfers" : undefined} />
      <Drawer open={!!open} onClose={() => setId("")} width={700} title={open?.t.number ?? ""} sub={open && `${open.from} to ${open.to}`}>
        {open && <View key={open.t.id} x={open} />}
      </Drawer>
      <Drawer open={fresh === "1" && can("inventory", "create")} onClose={() => setFresh("")} width={720} title="Send stock">
        {fresh === "1" && <Form onDone={setId} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ x }: { x: Shown }) {
  const { t } = x;
  const can = useCan();
  const [receiving, setReceiving] = useState(false);
  const { items, lots, codes } = useQuery(
    (r) => ({
      items: Object.fromEntries(t.lines.map((l) => [l.itemId, r.get("items", l.itemId)])),
      lots: Object.fromEntries(t.lines.map((l) => [l.lotId, r.get("lots", l.lotId)?.code ?? ""])),
      codes: t.lines.flatMap((l) => (l.pkgIds ?? []).map((id) => r.get("pkgs", id)?.code ?? "")),
    }),
    [t],
  );
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="transfer" value={t.status} />
        <span className="flex-1" />
        {t.status === "sent" && can("inventory", "create") && !receiving && (
          <Button small variant="dark" onClick={() => setReceiving(true)}>
            Receive
          </Button>
        )}
      </div>
      {receiving && <Receive t={t} names={t.lines.map((l) => `${items[l.itemId]?.name}${lots[l.lotId] ? `, lot ${lots[l.lotId]}` : ""}`)} uoms={t.lines.map((l) => items[l.itemId]?.uom ?? "")} onDone={() => setReceiving(false)} />}
      <Facts
        rows={[
          ["Sent", fmtDay(t.date)],
          ["Received", t.receivedOn ? fmtDay(t.receivedOn) : "On the way"],
          ["Vehicle", t.vehicle],
          ["Value", fmtMoney0(x.value)],
        ]}
      />
      {t.note && <p className="rounded-[18px] bg-well px-4 py-3 whitespace-pre-line">{t.note}</p>}
      <Lines label="Goods moved" head={["Item", "Lot", "Sent", "Received"]} right={[2, 3]} rows={t.lines.map((l, i) => ({ key: String(i), note: items[l.itemId]?.code, cells: [items[l.itemId]?.name, lots[l.lotId], fmtQu(l.qty, items[l.itemId]?.uom), l.received === undefined ? "–" : fmtQ(l.received, items[l.itemId]?.uom)] }))} />
      {codes.length > 0 && <p className="tnum text-[13px] text-muted">Packages: {codes.join(", ")}</p>}
      <MovesCard type="transfer" id={t.id} card={false} />
      {t.voucherId && <VoucherCard type="transfer" id={t.id} card={false} />}
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={t.id} />
      </div>
    </div>
  );
}

function Receive({ t, names, uoms, onDone }: { t: Transfer; names: string[]; uoms: string[]; onDone: () => void }) {
  const run = useRun();
  const { today } = useMe();
  const form = useForm({ date: today, note: "", received: t.lines.map((l) => l.qty as number | undefined) });
  const { v, f, set, errors } = form;
  const short = t.lines.some((l, n) => (v.received[n] ?? 0) < l.qty);
  const save = () => {
    const res = run(receiveTransfer, { id: t.id, date: v.date, note: v.note, received: v.received.map((x) => x ?? 0) }, "Received.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Receive the transfer">
      <FormError message={errors[""]} />
      {t.lines.map((l, n) => (
        <div key={n} className="grid grid-cols-[minmax(0,1fr)_160px] items-center gap-3">
          <span className="min-w-0">
            <span className="block truncate">{names[n]}</span>
            <span className="block text-[12.5px] text-muted">
              {fmtQu(l.qty, uoms[n])} sent
            </span>
          </span>
          <NumInput aria-label={`Received of ${names[n]}`} scale={1000} unit={uoms[n]} value={v.received[n]} onChange={(x) => set({ received: v.received.map((y, k) => (k === n ? x : y)) })} />
        </div>
      ))}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FDate label="Date" required min={t.date} max={today} {...f("date")} />
        {short && <FArea label="Why it is short" required {...f("note")} />}
      </div>
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Go back</Button>
        <Button variant="dark" type="submit">
          Receive
        </Button>
      </div>
    </form>
  );
}

function Form({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const opt = useOptions();
  const form = useForm({ date: today, fromId: "", toId: "", vehicle: "", note: "", lines: [blank(0)] });
  const { v, f, set, errors } = form;
  const save = () => {
    const res = run(sendTransfer, { date: v.date, fromId: v.fromId, toId: v.toId, vehicle: v.vehicle, note: v.note, lines: toLines(v.lines) }, "Sent.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="From" required options={opt.locations} value={v.fromId} error={errors.fromId} onChange={(fromId) => set({ fromId, lines: [blank(0)] })} />
        <FPick label="To" required options={opt.allLocations.filter((l) => l.value !== v.fromId)} {...f("toId")} />
        <FText label="Vehicle" {...f("vehicle")} />
        <FDate label="Date" required max={today} {...f("date")} />
      </div>
      <StockLines locationId={v.fromId} lines={v.lines} errors={errors} onChange={(lines) => set({ lines })} />
      <FArea label="Note" {...f("note")} />
      <Button variant="dark" type="submit">
        Send
      </Button>
    </form>
  );
}
