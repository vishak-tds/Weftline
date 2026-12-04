"use client";

import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";
import { useState } from "react";
import { floats, fullRepeat } from "@/domain/pd/weave";
import { saveDesign } from "@/domain/pd/commands";
import type { Design } from "@/domain/schema";
import { Button, Drawer, Empty, Pill, Segmented } from "@/ui/kit";
import { FPick, FSelect, FText, useForm } from "@/ui/fields";
import { formKeys } from "@/ui/form";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { Facts, FormError, History, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Cloth } from "./canvas";

const KIND = { weave: "Weave", print: "Print", style: "Style" } as const;
type Kind = keyof typeof KIND;

export default function DesignsPage() {
  const { tenant } = useMe();
  const can = useCan();
  const router = useRouter();
  const [id, setId] = useParam("id");
  const [fresh, setFresh] = useParam("new");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | Kind>("all");
  const rows = useQuery(
    (r) =>
      r
        .all("designs")
        .filter((d) => d.tenantId === tenant.id)
        .map((d) => ({ d, buyer: r.get("parties", d.partyId)?.name ?? "", item: r.get("items", d.itemId)?.name ?? "" }))
        .sort((a, b) => (a.d.code < b.d.code ? -1 : 1)),
    [tenant.id],
  );
  const shown = rows.filter((x) => (kind === "all" || x.d.kind === kind) && `${x.d.code} ${x.d.name} ${x.d.tags} ${x.d.season} ${x.buyer}`.toLowerCase().includes(q.toLowerCase().trim()));
  const open = rows.find((x) => x.d.id === id);
  return (
    <AreaPage
      area="orders"
      title="Design library"
      sub="Weaves, prints and styles, with the buyer they belong to."
      access={{ module: "pd" }}
      tools={
        can("pd", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> New design
          </Button>
        )
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="relative w-full sm:w-[320px]">
          <span className="sr-only">Search designs</span>
          <Search size={16} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" aria-hidden />
          <input className="input !rounded-full !pl-10" type="search" placeholder="Search designs" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <Segmented label="Kind" value={kind} onChange={setKind} options={[{ value: "all", label: "All" }, ...(Object.keys(KIND) as Kind[]).map((k) => ({ value: k, label: KIND[k] }))]} />
        <span className="ml-auto text-[13px] text-muted" aria-live="polite">
          {shown.length} of {rows.length}
        </span>
      </div>
      {shown.length === 0 ? (
        <div className="card">
          <Empty title="Nothing matches">Change the search or the kind.</Empty>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 min-[87rem]:grid-cols-4">
          {shown.map(({ d, buyer, item }) => (
            <li key={d.id}>
              <button type="button" onClick={() => (d.kind === "weave" ? router.push(`/orders/designs/${d.id}`) : setId(d.id))} className="card block h-full w-full overflow-hidden text-left transition-shadow hover:shadow-pop" aria-label={`Open ${d.code}`}>
                {d.weave ? <Cloth weave={d.weave} thread={4} height={150} flush /> : <Palette colours={d.colours} />}
                <span className="block p-4">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{d.name}</span>
                      <span className="block truncate text-[13px] text-muted">
                        {d.code} · {d.season}
                      </span>
                    </span>
                    <Pill>{KIND[d.kind]}</Pill>
                  </span>
                  <span className="mt-2 block truncate text-[13px] text-muted">{buyer || item || "House design"}</span>
                  {d.weave && <span className="mt-1 block truncate text-[13px]">{`${d.weave.shafts} shafts, ${fullRepeat(d.weave).ends} × ${fullRepeat(d.weave).picks} repeat, float ${Math.max(floats(d.weave).warp, floats(d.weave).weft)}`}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Drawer open={!!open} onClose={() => setId("")} title={open?.d.name ?? ""} sub={open && `${open.d.code} · ${KIND[open.d.kind]}`}>
        {open && <View d={open.d} buyer={open.buyer} item={open.item} />}
      </Drawer>
      <Drawer open={fresh === "1" && can("pd", "create")} onClose={() => setFresh("")} title="New design">
        {fresh === "1" && <Form onDone={(d) => (d.kind === "weave" ? router.push(`/orders/designs/${d.id}`) : setId(d.id))} />}
      </Drawer>
    </AreaPage>
  );
}

function Palette({ colours }: { colours: string[] }) {
  return (
    <span className="flex h-[150px] border-b border-line" aria-hidden>
      {(colours.length ? colours : ["#e9eef5"]).map((c, i) => (
        <span key={i} className="flex-1" style={{ background: c }} />
      ))}
    </span>
  );
}

function View({ d, buyer, item }: { d: Design; buyer: string; item: string }) {
  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-[18px]">
        {d.weave ? <Cloth weave={d.weave} thread={4} height={150} flush /> : <Palette colours={d.colours} />}
      </div>
      <Facts
        rows={[
          ["Buyer", buyer || "House design"],
          ["Item", item],
          ["Season", d.season],
          ["Tags", d.tags],
          ["Colours", `${d.colours.length}`],
          ["Status", d.active ? "Open" : "Closed"],
        ]}
      />
      <div>
        <h3 className="mb-3 text-[15px] font-medium">History</h3>
        <History id={d.id} />
      </div>
    </div>
  );
}

function Form({ onDone }: { onDone: (d: Design) => void }) {
  const run = useRun();
  const opt = useOptions();
  const form = useForm({ code: "", name: "", kind: "weave" as Kind, partyId: "", itemId: "", season: "SS27", tags: "", colours: "#1f4e9e, #ffffff" });
  const { v, f, set, errors } = form;
  const save = () => {
    const res = run(saveDesign, { ...v, id: "", active: true, colours: v.colours.split(/[\s,]+/).filter(Boolean) }, "Design saved.");
    if (res.ok) onDone(res.out);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} onKeyDown={formKeys(save)} className="space-y-5">
      <FormError message={errors[""]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FText label="Code" required {...f("code")} />
        <FText label="Name" required {...f("name")} />
        <FSelect label="Kind" options={(Object.keys(KIND) as Kind[]).map((k) => ({ value: k, label: KIND[k] }))} value={v.kind} onChange={(k) => set({ kind: k as Kind, itemId: "" })} />
        <FText label="Season" {...f("season")} />
        <FPick label="Buyer" clearable placeholder="House design" options={opt.parties("customer")} {...f("partyId")} />
        <FPick label="Item" clearable placeholder="None" options={v.kind === "style" ? opt.items("garment") : opt.items("grey", "finished")} {...f("itemId")} />
        <FText label="Colours" wide hint="Colour codes, for example #1f4e9e, #ffffff" {...f("colours")} />
        <FText label="Tags" wide {...f("tags")} />
      </div>
      <Button variant="dark" type="submit">
        {v.kind === "weave" ? "Save and draw the weave" : "Save design"}
      </Button>
    </form>
  );
}
