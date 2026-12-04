"use client";

import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { fmtDay } from "@/engine/dates";
import { fmtQty } from "@/engine/num";
import { saveTechPack } from "@/domain/pd/commands";
import type { TechPack } from "@/domain/schema";
import { Button, Drawer } from "@/ui/kit";
import { FPick, useForm } from "@/ui/fields";
import { List, type Column } from "@/ui/list";
import { useOptions } from "@/ui/options";
import { AreaPage } from "@/ui/page";
import { FormError, useParam } from "@/ui/parts";
import { useCan, useMe, useQuery, useRun } from "@/ui/provider";
import { Status, statusOptions, statusText } from "@/ui/status";

interface Shown {
  p: TechPack;
  code: string;
  name: string;
  party: string;
  newest: boolean;
  smv: number;
}

export default function TechPacksPage() {
  const { tenant } = useMe();
  const can = useCan();
  const router = useRouter();
  const [fresh, setFresh] = useParam("new");
  const rows = useQuery(
    (r) =>
      r
        .all("techPacks")
        .filter((p) => p.tenantId === tenant.id)
        .map((p): Shown => {
          const item = r.get("items", p.itemId);
          const versions = r.by("techPacks", "item", p.itemId);
          return { p, code: item?.code ?? "", name: item?.name ?? "", party: r.get("parties", p.partyId)?.name ?? "", newest: versions.every((v) => v.version <= p.version), smv: p.ops.reduce((a, o) => a + o.smv, 0) };
        })
        .sort((a, b) => a.code.localeCompare(b.code) || b.p.version - a.p.version),
    [tenant.id],
  );
  const columns: Column<Shown>[] = [
    { key: "code", label: "Style", value: (x) => x.code },
    { key: "name", label: "Name", value: (x) => x.name },
    { key: "party", label: "Buyer", value: (x) => x.party },
    { key: "version", label: "Version", right: true, value: (x) => x.p.version },
    { key: "bom", label: "Materials", right: true, value: (x) => x.p.bom.length, wideOnly: true },
    { key: "ops", label: "Operations", right: true, value: (x) => x.p.ops.length, wideOnly: true },
    { key: "smv", label: "Sewing minutes", right: true, value: (x) => x.smv / 1000, cell: (x) => fmtQty(x.smv, 2) },
    { key: "issued", label: "Issued", value: (x) => x.p.issuedOn, cell: (x) => (x.p.issuedOn ? fmtDay(x.p.issuedOn) : "–") },
    { key: "status", label: "Status", value: (x) => statusText("techpack", x.p.status), cell: (x) => <Status of="techpack" value={x.p.status} /> },
  ];
  return (
    <AreaPage
      area="orders"
      title="Tech packs"
      sub="Materials, measurements and sewing steps for each style. An issued version is fixed."
      access={{ module: "pd" }}
      tools={
        can("pd", "create") && (
          <Button variant="dark" onClick={() => setFresh("1")}>
            <Plus size={16} aria-hidden /> New tech pack
          </Button>
        )
      }
    >
      <List
        rows={rows}
        columns={columns}
        rowKey={(x) => x.p.id}
        rowLabel={(x) => `${x.code} version ${x.p.version}`}
        onOpen={(x) => router.push(`/orders/techpacks/${x.p.id}`)}
        searchHint="Search tech packs"
        filters={[
          { key: "status", label: "Status", options: statusOptions("techpack"), test: (x, v) => x.p.status === v },
          { key: "newest", label: "Version", options: [{ value: "newest", label: "Newest only" }], test: (x) => x.newest },
        ]}
        exportName={can("pd", "export") ? "tech-packs" : undefined}
      />
      <Drawer open={fresh === "1" && can("pd", "create")} onClose={() => setFresh("")} title="New tech pack">
        {fresh === "1" && <Form onDone={(id) => router.replace(`/orders/techpacks/${id}`)} />}
      </Drawer>
    </AreaPage>
  );
}

function Form({ onDone }: { onDone: (id: string) => void }) {
  const run = useRun();
  const opt = useOptions();
  const form = useForm({ itemId: "", partyId: "" });
  const save = () => {
    const res = run(saveTechPack, { ...form.v, id: "", bom: [], measures: [], ops: [], wash: "", packing: "" }, "Tech pack started.");
    if (res.ok) onDone(res.out.id);
    else form.setErrors({ ...res.fields, "": res.message });
  };
  return (
    <form noValidate onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <FormError message={form.errors.itemId ? undefined : form.errors[""]} />
      <FPick label="Style" required options={opt.items("garment")} {...form.f("itemId")} />
      <FPick label="Buyer" clearable placeholder="None" options={opt.parties("customer")} {...form.f("partyId")} />
      <Button variant="dark" type="submit">
        Start the tech pack
      </Button>
    </form>
  );
}
