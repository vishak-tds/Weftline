import type { Action, Dept, ModuleId, Tint } from "./modules";
import { DEPTS, DEPT_INFO } from "./modules";
import { MASTERS } from "@/domain/masters/defs";

/** Every screen in the product: drives navigation, the Ctrl+K palette, access and the screen test. */
export interface Screen {
  id: string;
  path: string;
  title: string;
  about: string;
  area: AreaId;
  module: ModuleId;
  action?: Action;
  icon: string;
  keywords?: string;
  /** Left out of the area menu, still in the palette. */
  quiet?: boolean;
}

export const AREAS = [
  { id: "overview", name: "Overview", icon: "layout-dashboard" },
  { id: "make", name: "Production", icon: "factory" },
  { id: "masters", name: "Masters", icon: "library" },
  { id: "approvals", name: "Approvals", icon: "stamp" },
  { id: "settings", name: "Settings", icon: "settings" },
] as const;
export type AreaId = (typeof AREAS)[number]["id"];

export const HUB_IDS = ["group", ...DEPTS] as const;
export type HubId = (typeof HUB_IDS)[number];

const DEPT_ICON: Record<Dept, string> = { spinning: "spool", weaving: "grid-3x3", knitting: "circle-dot-dashed", processing: "droplets", garments: "shirt" };
export const hubIcon = (id: HubId): string => (id === "group" ? "building-2" : DEPT_ICON[id]);
export const hubName = (id: HubId): string => (id === "group" ? "Group" : DEPT_INFO[id].name);

export const SETTINGS: { slug: string; title: string; about: string; icon: string; keywords?: string }[] = [
  { slug: "company", title: "Company", about: "Legal entities, finance mode and modules", icon: "building-2", keywords: "entity pan cin tally books" },
  { slug: "units", title: "Units and locations", about: "Mills, shifts, stores and floors", icon: "map-pin", keywords: "gstin warehouse godown" },
  { slug: "users", title: "Users", about: "People, roles and unit access", icon: "users" },
  { slug: "roles", title: "Roles", about: "What each role may do", icon: "shield-check", keywords: "permissions rights matrix" },
  { slug: "approvals", title: "Approval rules", about: "What waits, and for whom", icon: "stamp" },
  { slug: "numbering", title: "Numbering", about: "Prefixes and number length", icon: "hash", keywords: "series" },
  { slug: "periods", title: "Periods", about: "Lock finished months", icon: "lock", keywords: "close month" },
  { slug: "audit", title: "Audit log", about: "Every change, by whom and when", icon: "scroll-text", keywords: "history trail" },
  { slug: "demo", title: "Demo controls", about: "Reset the data or move the date", icon: "flask-conical", keywords: "reset advance day clock restart" },
];

export const SCREENS: Screen[] = [
  ...HUB_IDS.map(
    (id): Screen => ({
      id: `hub.${id}`,
      path: `/hub/${id}`,
      title: id === "group" ? "Group overview" : `${DEPT_INFO[id].name} overview`,
      about: id === "group" ? "All departments, stock and cash" : `Output, efficiency and stops in ${DEPT_INFO[id].name.toLowerCase()}`,
      area: "overview",
      module: "overview",
      icon: hubIcon(id),
      keywords: "home dashboard hub",
    }),
  ),
  { id: "daily.list", path: "/daily", title: "Daily reports", about: "Output, stops and waste, shift by shift", area: "make", module: "daily", icon: "clipboard-list", keywords: "production dpr shift efficiency" },
  { id: "daily.new", path: "/daily/new", title: "New daily report", about: "Enter a shift's production", area: "make", module: "daily", action: "create", icon: "clipboard-plus", keywords: "enter add production" },
  { id: "masters", path: "/masters", title: "All masters", about: "Everything the other screens are built from", area: "masters", module: "masters", icon: "library", keywords: "setup data" },
  ...MASTERS.map((m): Screen => ({ id: `masters.${m.id}`, path: `/masters/${m.id}`, title: m.title, about: m.about, area: "masters", module: "masters", icon: m.icon, keywords: m.group, quiet: true })),
  { id: "approvals", path: "/approvals", title: "Approvals", about: "Documents waiting for a decision", area: "approvals", module: "overview", icon: "stamp", keywords: "approve reject pending" },
  ...SETTINGS.map((s): Screen => ({ id: `settings.${s.slug}`, path: `/settings/${s.slug}`, title: s.title, about: s.about, area: "settings", module: s.slug === "demo" ? "overview" : "settings", icon: s.icon, keywords: s.keywords })),
];

export const AREA_TINT: Record<AreaId, Tint> = { overview: "group", make: "group", masters: "office", approvals: "group", settings: "office" };
