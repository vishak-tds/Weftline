"use client";

import { useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import { addDays, diffDays, fmtDay, nDays } from "@/engine/dates";
import { fmtQty } from "@/engine/num";
import { CHASE_DAYS, COLOUR_TYPES, DESIGN_TYPES, GARMENT_TYPES, SAMPLE_NAME, decideSample, dipDelta, dropSample, requestSample, sendSample, startSample } from "@/domain/pd/commands";
import { sizesOf } from "@/domain/sales/queries";
import { labToHex } from "@/domain/textile/calc";
import { SAMPLE_TYPES, type Sample, type SampleType, type Shade } from "@/domain/schema";
import { Button, ButtonLink, Drawer, Pill, Round, cx } from "@/ui/kit";
import { FArea, FDate, FNum, FPick, FSelect, FText, useForm } from "@/ui/fields";
import { NumInput, formKeys } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Picker, ReasonButton, Swatch, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  s: Sample;
  party: string;
  item: string;
  shade?: Shade;
  order: string;
  held: number;
}
/** A usual pass limit for a lab dip. The buyer's own answer is what counts. */
const DE_PASS = 1;
const toMake = (s: Sample) => ["requested", "working", "rejected"].includes(s.status);

export default function SamplesPage() {
  const { tenant, today } = useMe();
  const can = useCan();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("samples")
        .filter((s) => s.tenantId === tenant.id)
        .map((s): Shown => {
          const last = s.rounds[s.rounds.length - 1];
          return { s, party: r.get("parties", s.partyId)?.name ?? "", item: r.get("items", s.itemId)?.name ?? "", shade: r.get("shades", s.shadeId), order: r.get("salesOrders", s.orderId)?.buyerPo ?? "", held: s.status === "sent" && last ? diffDays(today, last.sentOn) : 0 };
        })
        .sort((a, b) => (a.s.number < b.s.number ? 1 : -1)),
    [tenant.id, today],
  );
  const columns: Column<Shown>[] = [
    { key: "number", label: "Sample", value: (x) => x.s.number },
    { key: "type", label: "Type", value: (x) => SAMPLE_NAME[x.s.type] },
    { key: "party", label: "Buyer", value: (x) => x.party },
    {
      key: "for",
      label: "For",
      value: (x) => (x.shade ? `${x.shade.code} ${x.shade.name}` : x.item),
      cell: (x) =>
        x.shade ? (
          <span className="flex items-center gap-2">
            <Swatch hex={x.shade.hex} /> {x.shade.code} {x.shade.name}
          </span>
        ) : (
          x.item
        ),
    },
    { key: "order", label: "Order", value: (x) => x.order, wideOnly: true },
    { key: "round", label: "Rounds", right: true, value: (x) => x.s.rounds.length, roomy: true },
    { key: "due", label: "Due", value: (x) => x.s.dueOn, cell: (x) => (toMake(x.s) && x.s.dueOn < today ? <Pill tone="warn">{fmtDay(x.s.dueOn)}, late</Pill> : fmtDay(x.s.dueOn)) },
    {
      key: "status",
      label: "Status",
      value: (x) => statusText("sample", x.s.status),
      cell: (x) => (x.held > CHASE_DAYS ? <Pill tone="warn">Chase, {nDays(x.held)}</Pill> : <Status of="sample" value={x.s.status} />),
    },
  ];
  const open = rows.find((x) => x.s.id === id);
  return (
    <AreaPage
      area="orders"
      title="Samples"
      sub="Each round keeps what was sent, its measured colour and recipe, and what the buyer said."
      access={{ module: "pd" }}
      tools={
        can("pd", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> Ask for a sample
          </Button>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.s.id}
        rowLabel={(x) => x.s.number}
        onOpen={(x) => setId(x.s.id)}
        searchHint="Search samples"
        filters={[
          { key: "status", label: "Status", options: statusOptions("sample"), test: (x, v) => x.s.status === v },
          { key: "type", label: "Type", options: SAMPLE_TYPES.map((t) => ({ value: t, label: SAMPLE_NAME[t] })), test: (x, v) => x.s.type === v },
        ]}
        exportName={can("pd", "export") ? "samples" : undefined}
      />
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open ? `${SAMPLE_NAME[open.s.type]} ${open.s.number}` : ""} sub={open?.party}>
        {open && <View key={open.s.id} x={open} />}
      </Drawer>
      <Drawer open={!!fresh && can("pd", "create")} onClose={() => setFresh("")} width={640} title="Ask for a sample">
        {fresh && <Form orderId={fresh === "1" ? "" : fresh} onDone={setId} />}
      </Drawer>
    </AreaPage>
  );
}

function View({ x }: { x: Shown }) {
  const { s, shade } = x;
  const run = useRun();
  const can = useCan();
  const [step, setStep] = useState<"" | "send" | "decide">("");
  const { items, design } = useQuery((r) => ({ items: Object.fromEntries(r.all("items").map((i) => [i.id, i.name])), design: r.get("designs", s.designId) }), [s.designId]);
  const facts: [string, ReactNode][] = [["For", x.item]];
  if (s.size) facts.push(["Size", s.size]);
  if (shade) {
    facts.push([
      "Target shade",
      <span key="t" className="flex items-center gap-2">
        <Swatch hex={shade.hex} /> {shade.code} {shade.name}
      </span>,
    ]);
    facts.push(["Target L* a* b*", `${(shade.labL / 100).toFixed(1)}, ${(shade.labA / 100).toFixed(1)}, ${(shade.labB / 100).toFixed(1)}`]);
  }
  if (design) facts.push(["Design", `${design.code} ${design.name}`]);
  facts.push(["Due", fmtDay(s.dueOn)]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="sample" value={s.status} />
        {x.held > CHASE_DAYS && <Pill tone="warn">For {nDays(x.held)}</Pill>}
        <span className="flex-1" />
        {s.status === "requested" && can("pd", "edit") && (
          <Button small onClick={() => run(startSample, { id: s.id }, "Work started.")}>
            Start work
          </Button>
        )}
        {toMake(s) && can("pd", "edit") && step === "" && (
          <Button small variant="dark" onClick={() => setStep("send")}>
            Send round {s.rounds.length + 1}
          </Button>
        )}
        {s.status === "sent" && can("pd", "approve") && step === "" && (
          <Button small variant="dark" onClick={() => setStep("decide")}>
            Enter the buyer&apos;s answer
          </Button>
        )}
        {!["approved", "dropped"].includes(s.status) && can("pd", "cancel") && <ReasonButton small label="Drop" title={`Drop ${s.number}?`} confirm="Drop the sample" done="Sample dropped." onRun={(reason) => run(dropSample, { id: s.id, reason })} />}
      </div>
      {step === "send" && <Send s={s} shade={shade} onDone={() => setStep("")} />}
      {step === "decide" && <Decide s={s} onDone={() => setStep("")} />}
      <Facts rows={facts} />
      {x.order && (
        <ButtonLink small href={`/orders/book/${s.orderId}?view=samples`}>
          Open order {x.order}
        </ButtonLink>
      )}
      {s.note && <p className="rounded-[18px] bg-well px-4 py-3 whitespace-pre-line">{s.note}</p>}
      <div className="space-y-4">
        <h3 className="text-[15px] font-medium">Rounds</h3>
        {s.rounds.length === 0 && <p className="text-muted">Nothing has been sent yet.</p>}
        {[...s.rounds].reverse().map((r) => (
          <section key={r.round} className="rounded-[20px] border border-line p-4" aria-label={`Round ${r.round}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">
                Round {r.round}
                <span className="ml-2 font-normal text-muted">
                  sent {fmtDay(r.sentOn)}
                  {r.courier ? `, ${r.courier}` : ""}
                </span>
              </p>
              {r.result ? (
                <Pill tone={r.result === "approved" ? "good" : "bad"}>
                  {r.result === "approved" ? "Approved" : "Rejected"} {fmtDay(r.decidedOn)}
                </Pill>
              ) : (
                <Pill tone="info">No answer yet</Pill>
              )}
            </div>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {r.options.map((o) => {
                const de = o.lab && shade ? dipDelta(shade, o.lab) : undefined;
                return (
                  <li key={o.code} className="rounded-2xl bg-well p-3">
                    <div className="flex items-center gap-3">
                      {o.lab && shade && (
                        <span className="flex h-12 w-20 flex-none overflow-hidden rounded-xl border border-black/10" aria-hidden>
                          <span className="flex-1" style={{ background: labToHex([shade.labL / 100, shade.labA / 100, shade.labB / 100]) }} />
                          <span className="flex-1" style={{ background: labToHex([o.lab[0] / 100, o.lab[1] / 100, o.lab[2] / 100]) }} />
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="font-medium">
                          Option {o.code}
                          {o.decision && <span className={cx("ml-2 text-[12.5px] font-normal", o.decision === "approved" ? "text-good-ink" : "text-bad-ink")}>{o.decision === "approved" ? "accepted" : "not accepted"}</span>}
                        </p>
                        {de !== undefined && (
                          <p className="tnum text-[13px]">
                            ΔE {de.toFixed(2)} <span className="text-muted">{de <= DE_PASS ? "within 1.0" : "over 1.0"}</span>
                          </p>
                        )}
                        {o.note && <p className="text-[13px] text-muted">{o.note}</p>}
                      </div>
                    </div>
                    {o.recipe.length > 0 && (
                      <ul className="mt-2 text-[12.5px] text-muted">
                        {o.recipe.map((y) => (
                          <li key={y.itemId} className="flex justify-between gap-2">
                            <span className="truncate">{items[y.itemId]}</span>
                            <span className="tnum flex-none">{fmtQty(y.gpl, 2)} g/l</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            {r.comment && <p className="mt-3">{r.comment}</p>}
          </section>
        ))}
        {s.type === "labdip" && s.rounds.length > 0 && <p className="text-[12.5px] text-muted">Left half is the target, right half is the dip as measured. Screen colours are a guide. ΔE is CIE76 under D65.</p>}
      </div>
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={s.id} />
      </div>
    </div>
  );
}

interface OptionDraft {
  key: number;
  code: string;
  note: string;
  L?: number;
  a?: number;
  b?: number;
  recipe: { itemId: string; gpl?: number }[];
}
function Send({ s, shade, onDone }: { s: Sample; shade?: Shade; onDone: () => void }) {
  const run = useRun();
  const opt = useOptions();
  const dip = s.type === "labdip";
  const form = useForm({ courier: "", options: (dip ? ["A", "B", "C"] : ["A"]).map((code, i): OptionDraft => ({ key: i, code, note: "", recipe: [] })) });
  const { v, f, set, errors } = form;
  const put = (key: number, p: Partial<OptionDraft>) => set({ options: v.options.map((o) => (o.key === key ? { ...o, ...p } : o)) });
  const measured = (o: OptionDraft): [number, number, number] | undefined => (o.L !== undefined && o.a !== undefined && o.b !== undefined ? [o.L, o.a, o.b] : undefined);
  const save = () => {
    const res = run(
      sendSample,
      {
        id: s.id,
        courier: v.courier,
        options: v.options.map((o) => ({ code: o.code, note: o.note, ...(dip && measured(o) ? { lab: measured(o)! } : {}), recipe: o.recipe.filter((x) => x.itemId).map((x) => ({ itemId: x.itemId, gpl: x.gpl ?? 0 })) })),
      },
      "Sent to the buyer.",
    );
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-4 rounded-[20px] border border-line p-4" aria-label="Send a round">
      <FormError message={errors[""]} />
      <FText label="Courier and number" {...f("courier")} />
      {v.options.map((o, n) => {
        const lab = measured(o);
        const de = shade && lab ? dipDelta(shade, lab) : undefined;
        return (
          <fieldset key={o.key} className="rounded-2xl bg-well p-3">
            <legend className="sr-only">Option {o.code}</legend>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="font-medium">
                Option {o.code}
                {de !== undefined && <span className="tnum ml-2 text-[13px] font-normal">ΔE {de.toFixed(2)}</span>}
              </span>
              {v.options.length > 1 && (
                <Round label={`Remove option ${o.code}`} onClick={() => set({ options: v.options.filter((y) => y.key !== o.key) })}>
                  <Trash2 size={14} />
                </Round>
              )}
            </div>
            {dip && (
              <div className="grid grid-cols-3 gap-2">
                <FNum label="L*" scale={100} value={o.L} onChange={(L) => put(o.key, { L })} error={errors[`options.${n}.lab`]} />
                <FNum label="a*" scale={100} value={o.a} onChange={(a) => put(o.key, { a })} />
                <FNum label="b*" scale={100} value={o.b} onChange={(b) => put(o.key, { b })} />
              </div>
            )}
            <div className="mt-2">
              <FText label="Note" value={o.note} onChange={(note) => put(o.key, { note })} />
            </div>
            {dip && (
              <div className="mt-3 space-y-2">
                {o.recipe.map((y, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <Picker label={`Dye or chemical ${i + 1} of option ${o.code}`} value={y.itemId} options={opt.items("dye", "chemical")} onChange={(itemId) => put(o.key, { recipe: o.recipe.map((z, k) => (k === i ? { ...z, itemId } : z)) })} />
                    </span>
                    <span className="w-28 flex-none">
                      <NumInput aria-label={`Amount ${i + 1} of option ${o.code}`} value={y.gpl} scale={1000} unit="g/l" onChange={(gpl) => put(o.key, { recipe: o.recipe.map((z, k) => (k === i ? { ...z, gpl } : z)) })} />
                    </span>
                  </div>
                ))}
                <Button small onClick={() => put(o.key, { recipe: [...o.recipe, { itemId: "" }] })}>
                  <Plus size={14} aria-hidden /> Add to recipe {o.code}
                </Button>
              </div>
            )}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {v.options.length < 6 && (
          <Button small onClick={() => set({ options: [...v.options, { key: Math.max(...v.options.map((o) => o.key)) + 1, code: [..."ABCDEF"].find((c) => !v.options.some((o) => o.code === c)) ?? "F", note: "", recipe: [] }] })}>
            <Plus size={14} aria-hidden /> Add an option
          </Button>
        )}
        <span className="flex-1" />
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="dark" type="submit">
          Send to buyer
        </Button>
      </div>
    </form>
  );
}

function Decide({ s, onDone }: { s: Sample; onDone: () => void }) {
  const run = useRun();
  const last = s.rounds[s.rounds.length - 1]!;
  const form = useForm({ approved: [] as string[], comment: "" });
  const { v, f, set, errors } = form;
  const save = () => {
    const res = run(decideSample, { id: s.id, approved: v.approved, comment: v.comment }, v.approved.length ? "Approved." : "Recorded as rejected. Send another round.");
    if (res.ok) onDone();
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-4 rounded-[20px] border border-line p-4">
      <FormError message={errors.comment ? undefined : errors[""]} />
      <div>
        <p className="mb-2 text-[13px] font-medium">Which options did the buyer accept?</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Accepted options">
          {last.options.map((o) => {
            const on = v.approved.includes(o.code);
            return (
              <button key={o.code} type="button" aria-pressed={on} onClick={() => set({ approved: on ? v.approved.filter((c) => c !== o.code) : [...v.approved, o.code] })} className={cx("h-10 rounded-full border px-4", on ? "border-deep bg-deep text-white" : "border-line-2 bg-white hover:border-mid")}>
                Option {o.code}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-[12.5px] text-muted">Choose none if all were rejected.</p>
      </div>
      <FArea label="What the buyer said" {...f("comment")} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button variant="dark" onClick={save}>
          {v.approved.length ? `Approve option ${v.approved.join(", ")}` : "Record as rejected"}
        </Button>
      </div>
    </div>
  );
}

function Form({ orderId, onDone }: { orderId: string; onDone: (id: string) => void }) {
  const run = useRun();
  const { today } = useMe();
  const opt = useOptions();
  const ref = useQuery(
    (r) => ({
      orders: Object.fromEntries(r.all("salesOrders").map((o) => [o.id, { partyId: o.partyId, itemId: o.lines[0]?.itemId ?? "" }])),
      sizes: Object.fromEntries(r.all("items").filter((i) => i.kind === "garment").map((i) => [i.id, sizesOf(r, i)])),
    }),
    [],
  );
  const form = useForm(() => ({ type: "labdip" as SampleType, partyId: ref.orders[orderId]?.partyId ?? "", orderId, itemId: ref.orders[orderId]?.itemId ?? "", shadeId: "", designId: "", size: "", dueOn: addDays(today, 10), note: "" }));
  const { v, f, set, errors } = form;
  const save = () => {
    const res = run(requestSample, v, "Sample asked for.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  const garment = GARMENT_TYPES.includes(v.type);
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FSelect label="Type" options={SAMPLE_TYPES.map((t) => ({ value: t, label: SAMPLE_NAME[t] }))} value={v.type} onChange={(t) => set({ type: t as SampleType, size: "", shadeId: "", designId: "" })} />
        <FPick label="For order" clearable placeholder="None" options={opt.openOrders} value={v.orderId} error={errors.orderId} onChange={(o) => set({ orderId: o, partyId: ref.orders[o]?.partyId ?? v.partyId, itemId: ref.orders[o]?.itemId ?? v.itemId })} />
        <FPick label="Buyer" required options={opt.parties("customer")} {...f("partyId")} />
        <FPick label="Item" required options={garment ? opt.items("garment") : opt.items("yarn", "grey", "finished", "garment")} {...f("itemId")} />
        {COLOUR_TYPES.includes(v.type) && <FPick label="Shade to match" required options={opt.shades} {...f("shadeId")} />}
        {DESIGN_TYPES.includes(v.type) && <FPick label="Design" required options={opt.designs} {...f("designId")} />}
        {garment && <FSelect label="Size" required empty="Choose" options={(ref.sizes[v.itemId] ?? []).filter(Boolean).map((z) => ({ value: z, label: z }))} {...f("size")} />}
        <FDate label="Due" required min={today} {...f("dueOn")} />
        <FArea label="Note" wide {...f("note")} />
      </div>
      <Button variant="dark" type="submit">
        Ask for the sample
      </Button>
    </form>
  );
}
