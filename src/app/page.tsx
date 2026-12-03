"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useMaybeUser } from "@/ui/provider";

export default function Entry() {
  const me = useMaybeUser();
  const router = useRouter();
  useEffect(() => router.replace(me ? me.role.home : "/sign-in"), [me, router]);
  return <div className="sky min-h-dvh" />;
}
