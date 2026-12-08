"use client";

import { Plus } from "lucide-react";
import type { Unit } from "@/domain/schema";
import { Button, Drawer } from "@/ui/kit";
import { EntryDrawer, EntryList, NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";
import { useCan } from "@/ui/provider";
import { DoffForm } from "./form";

export default function DoffsPage() {
  const u = useUnit("weaving");
  return (
    <AreaPage area="weaving" title="Doffing" sub="Cloth cut from the looms as rolls. Each roll gets a label and waits for grey inspection." access={{ module: "weaving" }}>
      {u ? <Doffs unit={u.unit} mine={u.mine} /> : <NoUnit dept="weaving" />}
    </AreaPage>
  );
}
function Doffs({ unit, mine }: { unit: Unit; mine: boolean }) {
  const can = useCan();
  const [id, setId] = useParam("id");
  const [adding, setAdding] = useParam("new");
  return (
    <>
      <EntryList
        depts={["weaving"]}
        kinds={["weave", "fell"]}
        module="weaving"
        onOpen={setId}
        search="Search doffs"
        actions={
          can("weaving", "create") &&
          mine && (
            <Button variant="dark" onClick={() => setAdding("1")}>
              <Plus size={16} aria-hidden /> Doff rolls
            </Button>
          )
        }
      />
      <EntryDrawer id={id} onClose={() => setId("")} />
      <Drawer open={adding === "1"} onClose={() => setAdding("")} width={760} title="Doff rolls" sub={unit.name}>
        {adding === "1" && <DoffForm unit={unit} onDone={(i) => (setAdding(""), setId(i))} />}
      </Drawer>
    </>
  );
}
