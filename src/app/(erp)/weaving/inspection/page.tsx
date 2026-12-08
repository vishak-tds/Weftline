"use client";

import { InspectionScreen } from "@/ui/inspect";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";

export default function InspectionPage() {
  const u = useUnit("weaving");
  return (
    <AreaPage area="weaving" title="Grey inspection" sub="Each roll is checked on the frame, fault by fault, and graded on the four-point system." access={{ module: "weaving" }}>
      {u ? <InspectionScreen dept="weaving" unit={u.unit} mine={u.mine} /> : <NoUnit dept="weaving" />}
    </AreaPage>
  );
}
