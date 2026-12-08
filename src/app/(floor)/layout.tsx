import { Suspense, type ReactNode } from "react";
import { Frame } from "@/ui/frame";

export default function FloorLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="sky min-h-dvh" />}>
      <Frame floor>{children}</Frame>
    </Suspense>
  );
}
