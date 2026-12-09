"use client";

import { InspectionScreen } from "@/ui/inspect";
import { NoUnit, useUnit } from "@/ui/make";
import { AreaPage } from "@/ui/page";

export default function InspectionPage() {
  const u = useUnit("processing");
  return (
    <AreaPage area="processing" title="Finished inspection" sub="Each finished roll is checked on the frame, fault by fault, and graded on the four-point system. Noting how far a fault lies from the edge puts it on the roll map in Quality." access={{ module: "processing" }}>
      {u ? <InspectionScreen dept="processing" unit={u.unit} mine={u.mine} /> : <NoUnit dept="processing" />}
    </AreaPage>
  );
}
