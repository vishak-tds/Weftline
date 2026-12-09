/** Every module in the product. `milestone` says when it ships; anything above BUILT stays out of sight. */
export const BUILT_MILESTONE = 4;

export const ACTIONS = ["view", "create", "edit", "approve", "post", "cancel", "export"] as const;
export type Action = (typeof ACTIONS)[number];
export const ACTION_NAME: Record<Action, string> = { view: "See", create: "Create", edit: "Change", approve: "Approve", post: "Post", cancel: "Cancel", export: "Export" };

export const MODULES = [
  { id: "overview", name: "Overview", milestone: 1 },
  { id: "daily", name: "Daily reports", milestone: 1 },
  { id: "masters", name: "Masters", milestone: 1 },
  { id: "settings", name: "Settings", milestone: 1 },
  { id: "sales", name: "Sales and merchandising", milestone: 2 },
  { id: "pd", name: "Product development", milestone: 2 },
  { id: "procurement", name: "Procurement", milestone: 2 },
  { id: "inventory", name: "Inventory", milestone: 2 },
  { id: "spinning", name: "Spinning", milestone: 3 },
  { id: "weaving", name: "Weaving", milestone: 3 },
  { id: "knitting", name: "Knitting", milestone: 3 },
  { id: "floor", name: "Floor app", milestone: 3 },
  { id: "processing", name: "Processing", milestone: 4 },
  { id: "garments", name: "Garments", milestone: 4 },
  { id: "quality", name: "Quality", milestone: 4 },
  { id: "planning", name: "Planning and T&A", milestone: 5 },
  { id: "jobwork", name: "Job work", milestone: 5 },
  { id: "costing", name: "Costing", milestone: 5 },
  { id: "dispatch", name: "Dispatch", milestone: 6 },
  { id: "export", name: "Export", milestone: 6 },
  { id: "accounts", name: "Accounts", milestone: 6 },
  { id: "gst", name: "GST and TDS", milestone: 6 },
  { id: "hr", name: "HR", milestone: 7 },
  { id: "payroll", name: "Payroll", milestone: 7 },
  { id: "maintenance", name: "Maintenance", milestone: 7 },
  { id: "utilities", name: "Utilities", milestone: 7 },
  { id: "reports", name: "Reports", milestone: 8 },
  { id: "console", name: "Console", milestone: 8 },
  { id: "portal", name: "Portals", milestone: 8 },
] as const;

export type ModuleId = (typeof MODULES)[number]["id"];
export type Perms = Partial<Record<ModuleId, Action[]>>;

export const DEPTS = ["spinning", "weaving", "knitting", "processing", "garments"] as const;
export type Dept = (typeof DEPTS)[number];
/** Departments that own a header colour. "group" and "office" are not production departments. */
export type Tint = Dept | "group" | "office";

export const DEPT_INFO: Record<Dept, { name: string; uom: string; uomLong: string; machine: string; machines: string }> = {
  spinning: { name: "Spinning", uom: "kg", uomLong: "kg of yarn", machine: "ring frame", machines: "ring frames" },
  weaving: { name: "Weaving", uom: "m", uomLong: "metres of grey", machine: "loom", machines: "looms" },
  knitting: { name: "Knitting", uom: "kg", uomLong: "kg of knit", machine: "knitting machine", machines: "knitting machines" },
  processing: { name: "Processing", uom: "m", uomLong: "metres finished", machine: "range", machines: "ranges and jets" },
  garments: { name: "Garments", uom: "pcs", uomLong: "pieces packed", machine: "line", machines: "sewing lines" },
};
