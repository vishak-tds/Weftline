"use client";

import { InspectionScreen } from "@/ui/inspect";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";

export default function InspectionPage() {
  const u = useUnit("knitting");
  return (
    <AreaPage area="knitting" title="Knit inspection" sub="Each roll is checked on the frame, fault by fault, and graded on the four-point system. Knits are weighed, so length comes from the weight." access={{ module: "knitting" }}>
      {u ? <InspectionScreen dept="knitting" unit={u.unit} mine={u.mine} /> : <NoUnit dept="knitting" />}
    </AreaPage>
  );
}
