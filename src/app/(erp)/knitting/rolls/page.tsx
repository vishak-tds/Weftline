"use client";

import { Plus } from "lucide-react";
import type { Unit } from "@/domain/schema";
import { Button, Drawer } from "@/ui/kit";
import { EntryDrawer, EntryList, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useCan } from "@/ui/provider";
import { LabelLink, RollForm } from "./form";

export default function RollsPage() {
  const u = useUnit("knitting");
  return (
    <AreaPage area="knitting" title="Knit rolls" sub="Rolls taken off the machines, weighed and labelled for inspection." access={{ module: "knitting" }}>
      {u ? <Rolls unit={u.unit} mine={u.mine} /> : <NoUnit dept="knitting" />}
    </AreaPage>
  );
}
function Rolls({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  return (
    <>
      <EntryList
        depts={["knitting"]}
        kinds={["knit"]}
        module="knitting"
        onOpen={setId}
        search="Search roll entries"
        actions={
          can("knitting", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Knit rolls
            </Button>
          )
        }
      />
      <EntryDrawer id={id} onClose={() => setId("")} extra={(p) => <LabelLink p={p} />} />
      <Drawer open={!!adding} onClose={() => setAdding("")} width={720} title="Knit rolls" sub={unit.name}>
        {!!adding && <RollForm unit={unit} runId={adding === "1" ? "" : adding} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}
