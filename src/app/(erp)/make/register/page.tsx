"use client";

import { PROD_KINDS } from "@/domain/schema";
import { EntryDrawer, EntryList } from "@/ui/make";
import { AreaPage } from "@/ui/page";
import { useParam } from "@/ui/parts";

const FLOORS = ["spinning", "weaving", "knitting"] as const;

export default function RegisterPage() {
  const [id, setId] = useParam("id");
  return (
    <AreaPage area="make" title="Production entries" sub="Every laydown, doff, set and roll: what went in, what came out and what was lost. Each entry balances to the gram." access={{ module: "daily" }}>
      <EntryList depts={FLOORS} kinds={PROD_KINDS} module="daily" onOpen={setId} search="Search entries, cloth or yarn" />
      <EntryDrawer id={id} onClose={() => setId("")} />
    </AreaPage>
  );
}
