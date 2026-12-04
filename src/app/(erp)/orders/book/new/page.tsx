"use client";

import { useSearchParams } from "next/navigation";
import { AreaPage } from "@/ui/page";
import { useQuery } from "@/ui/provider";
import { OrderForm } from "../form";

export default function NewOrderPage() {
  const quoteId = useSearchParams().get("quote") ?? "";
  const quote = useQuery((r) => (quoteId ? r.get("quotes", quoteId) : undefined), [quoteId]);
  return (
    <AreaPage area="orders" tab="/orders/book" title="New order" sub={quote ? `From quote ${quote.number}` : "Saved as a draft first. Confirming it checks credit and value."} access={{ module: "sales", action: "create" }}>
      <OrderForm key={quoteId} mode="new" quoteId={quoteId} />
    </AreaPage>
  );
}
