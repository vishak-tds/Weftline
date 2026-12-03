"use client";

import type { ComponentType } from "react";
import { notFound, useParams } from "next/navigation";
import { SETTINGS } from "@/config/screens";
import { Page } from "@/ui/page";
import { useCan } from "@/ui/provider";
import { Company, Units } from "./company";
import { Roles, Users } from "./people";
import { ApprovalRules, Audit, DemoControls, Numbering, Periods } from "./system";

const BODY: Record<string, ComponentType> = {
  company: Company,
  units: Units,
  users: Users,
  roles: Roles,
  approvals: ApprovalRules,
  numbering: Numbering,
  periods: Periods,
  audit: Audit,
  demo: DemoControls,
};

export default function SettingsPage() {
  const { slug } = useParams<{ slug: string }>();
  const can = useCan();
  const s = SETTINGS.find((x) => x.slug === slug);
  const Body = BODY[slug];
  if (!s || !Body) notFound();
  const open = can("settings");
  // Demo controls are for everyone; the rest of Settings follows the role.
  const tabs = SETTINGS.filter((x) => open || x.slug === "demo").map((x) => ({ href: `/settings/${x.slug}`, label: x.title }));
  return (
    <Page tint="office" title={s.title} sub={s.about} tabs={tabs} tabsLabel="Settings" access={{ module: slug === "demo" ? "overview" : "settings" }}>
      <Body />
    </Page>
  );
}
