"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { fmtDayShort } from "@/engine/dates";
import { fmtPct, fmtQty, fmtQu, milli, type Milli } from "@/engine/num";
import { approveRecipe, recipeNeed, saveRecipe } from "@/domain/processing/commands";
import { METHOD_NAME } from "@/domain/processing/queries";
import { labToHex } from "@/domain/textile/calc";
import type { Recipe } from "@/domain/schema";
import { Button, Drawer, Round, cx } from "@/ui/kit";
import { FArea, FNum, FPick, FSelect, useForm } from "@/ui/fields";
import { NumInput } from "@/ui/form";
import { List, type Column } from "@/ui/list";
import { NoUnit, useUnit } from "@/ui/make";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, Lines, Picker, Swatch, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

export default function RecipesPage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Dye recipes" sub="A recipe starts from the approved lab dip. Dyes go on the weight of the cloth, chemicals by the litre of liquor, and bulk runs at its own strength against the lab." access={{ module: "processing" }}>
      {u ? <Recipes mine={u.mine} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}

interface Row {
  x: Recipe;
  shade?: { code: string; name: string; hex: string };
  item: string;
  batches: number;
}
function Recipes({ mine }: { mine: boolean }) {
  const can = useCan();
  const { tenant } = useMe();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  const [editing, setEditing] = useState("");
  const rows = useQuery(
    (r) =>
      r
        .all("recipes")
        .filter((x) => x.tenantId === tenant.id)
        .sort((a, b) => (a.number === b.number ? b.version - a.version : a.number < b.number ? 1 : -1))
        .map((x): Row => ({ x, shade: r.get("shades", x.shadeId), item: r.get("items", x.itemId)?.name ?? "", batches: r.all("procBatches").filter((b) => b.recipeId === x.id && b.status !== "cancelled").length })),
    [tenant.id],
  );
  const columns: Column<Row>[] = [
    { key: "number", label: "Recipe", value: (x) => `${x.x.number} v${x.x.version}` },
    { key: "shade", label: "Shade", value: (x) => x.shade?.name ?? "", cell: (x) => <span className="inline-flex items-center gap-2"><Swatch hex={x.shade?.hex} /> {x.shade?.code} {x.shade?.name}</span> },
    { key: "item", label: "Quality", value: (x) => x.item, roomy: true },
    { key: "method", label: "Method", value: (x) => METHOD_NAME[x.x.method], wideOnly: true },
    { key: "batches", label: "Batches", right: true, value: (x) => x.batches, wideOnly: true },
    { key: "status", label: "Status", value: (x) => statusText("recipe", x.x.status), cell: (x) => <Status of="recipe" value={x.x.status} /> },
  ];
  const open = rows.find((x) => x.x.id === id);
  const edit = rows.find((x) => x.x.id === editing);
  return (
    <>
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.x.id}
        rowLabel={(x) => `${x.x.number} v${x.x.version}`}
        onOpen={(x) => setId(x.x.id)}
        searchHint="Search recipes, shade or quality"
        filters={[{ key: "status", label: "Status", options: statusOptions("recipe"), test: (x, v) => x.x.status === v }]}
        exportName={can("processing", "export") ? "dye-recipes" : undefined}
        actions={
          can("processing", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> New recipe
            </Button>
          )
        }
      />
      <Drawer open={!!open} onClose={() => setId("")} width={720} title={open ? `${open.x.number} v${open.x.version}` : ""} sub={open ? `${open.shade?.name}, ${open.item}` : undefined}>
        {open && <One row={open} mine={mine} onEdit={() => (setId(""), setEditing(open.x.id))} />}
      </Drawer>
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={720} title="New recipe">
        {adding === "1" && <Form onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
      <Drawer open={!!edit} onClose={() => setEditing("")} width={720} title={edit?.x.status === "draft" ? `Change ${edit.x.number}` : `New version of ${edit?.x.number ?? ""}`} sub={edit?.x.status === "approved" ? "The approved recipe stays as it is until the new version is approved." : undefined}>
        {edit && <Form was={edit.x} onDone={(i) => (setEditing(""), setId(i))} />}
      </Drawer>
    </>
  );
}

function One({ row, mine, onEdit }: { row: Row; mine: boolean; onEdit: () => void }) {
  const can = useCan();
  const run = useRun();
  const x = row.x;
  const [kg, setKg] = useState<Milli | undefined>(milli(500));
  const d = useQuery(
    (r) => ({
      lines: x.lines.map((l) => ({ ...l, item: r.get("items", l.itemId) })),
      sample: x.sampleId ? r.get("samples", x.sampleId) : undefined,
      by: r.get("users", x.by)?.name ?? "",
      batches: r
        .all("procBatches")
        .filter((b) => b.recipeId === x.id && b.status !== "cancelled")
        .sort((a, b) => (a.number < b.number ? 1 : -1))
        .slice(0, 12),
      items: new Map(r.all("items").map((i) => [i.id, i])),
    }),
    [x],
  );
  const dip = d.sample?.rounds.flatMap((rd) => rd.options).find((o) => o.decision === "approved");
  const need = kg ? recipeNeed(x, kg) : [];
  const ratio = x.method === "pad" ? `${fmtPct(x.liquor * 100, 0)} pick-up` : `1:${(x.liquor / 100).toFixed(x.liquor % 100 ? 1 : 0)}`;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status of="recipe" value={x.status} />
        <span className="flex-1" />
        {mine && can("processing", "create") && x.status !== "retired" && (
          <Button small onClick={onEdit}>
            {x.status === "draft" ? "Change" : "New version"}
          </Button>
        )}
        {x.status === "draft" && can("processing", "approve") && (
          <Button small variant="dark" onClick={() => run(approveRecipe, { id: x.id }, "Recipe approved for bulk.")}>
            Approve for bulk
          </Button>
        )}
      </div>
      <Facts
        rows={[
          ["Shade", <span key="s" className="inline-flex items-center gap-2"><Swatch hex={row.shade?.hex} /> {row.shade?.code} {row.shade?.name}</span>],
          ["Quality", row.item],
          ["Method", METHOD_NAME[x.method]],
          ["Liquor", ratio],
          ["Bulk strength", `${fmtPct(x.bulkBp, 0)} of the lab`],
          ["Lab dip", d.sample ? <Link key="l" className="underline underline-offset-2" href={`/orders/samples?id=${d.sample.id}`}>{d.sample.number}{dip ? `, option ${dip.code}` : ""}</Link> : "None"],
          ["Made", `${fmtDayShort(x.date)} by ${d.by}`],
        ]}
      />
      {dip?.lab && (
        <p className="flex items-center gap-2 text-[13.5px]">
          <Swatch hex={labToHex([dip.lab[0] / 100, dip.lab[1] / 100, dip.lab[2] / 100])} size={20} /> Batches are matched to the lab dip: L* {(dip.lab[0] / 100).toFixed(2)}, a* {(dip.lab[1] / 100).toFixed(2)}, b* {(dip.lab[2] / 100).toFixed(2)}.
        </p>
      )}
      <section>
        <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
          <h3 className="text-[15px] font-medium">Recipe</h3>
          <label className="flex items-center gap-2 text-[13.5px]">
            For a batch of
            <NumInput aria-label="Batch weight" className="w-[130px]" scale={1000} dp={0} unit="kg" value={kg} onChange={setKg} />
          </label>
        </div>
        <Lines
          label="Recipe"
          head={["Dye or chemical", "Amount", "For this batch"]}
          right={[1, 2]}
          rows={d.lines.map((l, n) => ({ key: l.itemId, cells: [l.item?.name ?? "", l.unit === "owf" ? `${fmtQty(l.amount, 3)}% on weight` : `${fmtQty(l.amount, 2)} g/l`, need[n] ? fmtQu(need[n]!.qty, l.item?.uom) : "–"] }))}
        />
        <p className="mt-2 text-[13px] text-muted">Dyes: weight of cloth × per cent × bulk strength. Chemicals: weight of cloth × liquor × grams a litre.</p>
      </section>
      {x.note && <p className="whitespace-pre-line text-[14px]">{x.note}</p>}
      <section>
        <h3 className="mb-2 text-[15px] font-medium">Batches on this recipe</h3>
        {d.batches.length === 0 ? (
          <p className="text-muted">None yet.</p>
        ) : (
          <Lines
            label="Batches on this recipe"
            head={["Batch", "Planned", "Grey", "First check", "Status"]}
            right={[2, 3]}
            rows={d.batches.map((b) => ({
              key: b.id,
              cells: [
                <Link key="b" className="underline underline-offset-2" href={`/processing/batches?id=${b.id}`}>{b.number}</Link>,
                fmtDayShort(b.date),
                fmtQu(b.qty, d.items.get(b.greyId)?.uom),
                b.checks[0] ? `ΔE ${(b.checks[0].de / 100).toFixed(2)}` : "–",
                <Status key="s" of="batch" value={b.status} />,
              ],
            }))}
          />
        )}
      </section>
      <History id={x.id} />
    </div>
  );
}

interface LineDraft {
  key: number;
  itemId: string;
  unit: "owf" | "gpl";
  amount?: Milli;
}
function Form({ was, onDone }: { was?: Recipe; onDone: (id: string) => void }) {
  const run = useRun();
  const { today, tenant } = useMe();
  const o = useOptions();
  const k = useQuery(
    (r) => ({
      finished: r.by("items", "kind", "finished").filter((i) => i.tenantId === tenant.id && i.active),
      colours: [...r.by("items", "kind", "dye"), ...r.by("items", "kind", "chemical")].filter((i) => i.tenantId === tenant.id && i.active),
      samples: r.all("samples").filter((s) => s.tenantId === tenant.id && (s.type === "labdip" || s.type === "strikeoff") && s.status === "approved"),
    }),
    [tenant.id],
  );
  const form = useForm({
    shadeId: was?.shadeId ?? "",
    itemId: was?.itemId ?? "",
    sampleId: was?.sampleId ?? "",
    method: (was?.method ?? "exhaust") as Recipe["method"],
    liquor: (was?.liquor ?? 600) as number | undefined,
    bulkBp: (was?.bulkBp ?? 9500) as number | undefined,
    lines: (was?.lines ?? [{ itemId: "", unit: "owf" as const, amount: undefined }]).map((l, n): LineDraft => ({ key: n, ...l })),
    note: was?.note ?? "",
  });
  const { v, errors } = form;
  const samples = k.samples.filter((s) => !v.shadeId || s.shadeId === v.shadeId);
  const kindOf = (id: string) => k.colours.find((i) => i.id === id)?.kind;
  const put = (key: number, p: Partial<LineDraft>) => form.set({ lines: v.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) });
  const pickItem = (itemId: string) => {
    const f = k.finished.find((i) => i.id === itemId);
    form.set({ itemId, method: f?.uom === "kg" ? "exhaust" : /print/i.test(String(f?.attrs.finish)) ? "print" : "pad", liquor: f?.uom === "kg" ? 600 : 70 });
  };
  const save = () => {
    const res = run(
      saveRecipe,
      { id: was?.id ?? "", date: was?.date ?? today, shadeId: v.shadeId, itemId: v.itemId, sampleId: v.sampleId, method: v.method, liquor: v.liquor ?? 0, bulkBp: v.bulkBp ?? 0, lines: v.lines.filter((l) => l.itemId || l.amount).map((l) => ({ itemId: l.itemId, unit: l.unit, amount: l.amount ?? 0 })), note: v.note },
      was?.status === "approved" ? "New version saved as a draft." : "Recipe saved.",
    );
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FPick label="Shade" required options={o.shades} value={v.shadeId} onChange={(shadeId) => form.set({ shadeId, sampleId: "" })} error={errors.shadeId} />
        <FPick label="Finished quality" required options={k.finished.map((i) => ({ value: i.id, label: i.name, note: String(i.attrs.finish ?? "") }))} value={v.itemId} onChange={pickItem} error={errors.itemId} />
      </div>
      <FPick label="Approved lab dip" clearable placeholder={samples.length ? "None" : "No approved lab dip for this shade"} options={samples.map((s) => ({ value: s.id, label: s.number, note: s.type === "strikeoff" ? "Strike-off" : "Lab dip" }))} {...form.f("sampleId")} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FSelect label="Method" required options={Object.entries(METHOD_NAME).map(([value, label]) => ({ value, label }))} value={v.method} onChange={(m) => form.set({ method: m as Recipe["method"] })} error={errors.method} />
        <FNum key={v.method === "pad" ? "pad" : "bath"} label={v.method === "pad" ? "Pick-up" : "Liquor, litres a kg"} required scale={v.method === "pad" ? 1 : 100} dp={v.method === "pad" ? 0 : 1} unit={v.method === "pad" ? "%" : "l/kg"} hint={v.method === "pad" ? "Liquor taken up by the cloth" : "6 is a 1:6 liquor"} {...form.f("liquor")} />
        <FNum label="Bulk strength" required scale={100} dp={0} unit="%" hint="Against the lab recipe" {...form.f("bulkBp")} />
      </div>
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Dyes and chemicals</legend>
        <div className="space-y-2">
          {v.lines.map((l, n) => (
            <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_120px_130px_auto] gap-2">
              <Picker label={`Line ${n + 1}`} value={l.itemId} options={k.colours.filter((c) => c.id === l.itemId || !v.lines.some((z) => z.itemId === c.id)).map((c) => ({ value: c.id, label: c.name, note: c.kind === "dye" ? "Dye" : "Chemical" }))} onChange={(itemId) => put(l.key, { itemId, unit: kindOf(itemId) === "dye" ? "owf" : "gpl" })} aria-invalid={errors[`lines.${n}.itemId`] ? true : undefined} />
              <select aria-label={`Unit of line ${n + 1}`} className="input" value={l.unit} disabled={kindOf(l.itemId) === "chemical"} onChange={(e) => put(l.key, { unit: e.target.value as "owf" | "gpl" })}>
                <option value="owf">% on weight</option>
                <option value="gpl">g a litre</option>
              </select>
              <NumInput aria-label={`Amount of line ${n + 1}`} scale={1000} dp={3} unit={l.unit === "owf" ? "%" : "g/l"} value={l.amount} onChange={(amount) => put(l.key, { amount })} aria-invalid={errors[`lines.${n}.amount`] ? true : undefined} />
              <Round label={`Remove line ${n + 1}`} disabled={v.lines.length === 1} onClick={() => form.set({ lines: v.lines.filter((z) => z.key !== l.key) })}>
                <Trash2 size={15} />
              </Round>
            </div>
          ))}
        </div>
        <Button small className="mt-2" onClick={() => form.set({ lines: [...v.lines, { key: Math.max(...v.lines.map((z) => z.key)) + 1, itemId: "", unit: "gpl" }] })}>
          <Plus size={15} aria-hidden /> Add a line
        </Button>
        {(errors.lines || Object.keys(errors).some((e) => e.startsWith("lines."))) && <p className={cx("mt-2 text-[13px] text-bad-ink")}>{errors.lines ?? Object.entries(errors).find(([e]) => e.startsWith("lines."))?.[1]}</p>}
      </fieldset>
      <FArea label="Note" {...form.f("note")} />
      <FormError message={errors[""]} />
      <div className="flex justify-end">
        <Button variant="dark" onClick={save}>
          {was?.status === "approved" ? "Save new version" : "Save recipe"}
        </Button>
      </div>
    </div>
  );
}
