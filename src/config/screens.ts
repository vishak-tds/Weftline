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
  /** Short name on the area's tabs. */
  tab?: string;
  /** Left out of the area menu, still in the palette. */
  quiet?: boolean;
}

export const AREAS = [
  { id: "overview", name: "Overview", icon: "layout-dashboard" },
  { id: "orders", name: "Orders", icon: "shopping-bag" },
  { id: "supply", name: "Supply", icon: "truck" },
  { id: "stock", name: "Stock", icon: "boxes" },
  { id: "make", name: "Production", icon: "factory" },
  { id: "approvals", name: "Approvals", icon: "stamp" },
  { id: "masters", name: "Masters", icon: "library" },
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
  { id: "orders.hub", path: "/orders", title: "Orders overview", tab: "Overview", about: "Order book, shipments due and quotes out", area: "orders", module: "sales", icon: "shopping-bag", keywords: "sales dashboard merchandising" },
  { id: "orders.inquiries", path: "/orders/inquiries", title: "Inquiries", about: "What buyers have asked for", area: "orders", module: "sales", icon: "message-square", keywords: "enquiry lead" },
  { id: "orders.quotes", path: "/orders/quotes", title: "Quotes", about: "Prices offered, with cost and margin", area: "orders", module: "sales", icon: "badge-percent", keywords: "quotation price margin" },
  { id: "orders.book", path: "/orders/book", title: "Order book", about: "Every sales order and its stage", area: "orders", module: "sales", icon: "clipboard-list", keywords: "sales order so buyer po" },
  { id: "orders.new", path: "/orders/book/new", title: "New order", about: "Enter an order by colour and size", area: "orders", module: "sales", action: "create", icon: "clipboard-plus", keywords: "enter add sales order matrix", quiet: true },
  { id: "orders.customers", path: "/orders/customers", title: "Customers and credit", tab: "Customers", about: "Credit limits, what is owed and agents", area: "orders", module: "sales", icon: "handshake", keywords: "buyer credit limit agent commission" },
  { id: "orders.designs", path: "/orders/designs", title: "Design library", tab: "Designs", about: "Weaves, prints and styles", area: "orders", module: "pd", icon: "swatch-book", keywords: "weave peg plan draft dobby print" },
  { id: "orders.samples", path: "/orders/samples", title: "Samples", about: "Lab dips, strike-offs, fit and PP samples", area: "orders", module: "pd", icon: "pipette", keywords: "lab dip strike off handloom buyer approval" },
  { id: "orders.techpacks", path: "/orders/techpacks", title: "Tech packs", about: "Materials, measurements and sewing operations", area: "orders", module: "pd", icon: "ruler", keywords: "bom measurement smv" },
  { id: "supply.hub", path: "/supply", title: "Supply overview", tab: "Overview", about: "Orders due in, late suppliers, stock to reorder", area: "supply", module: "procurement", icon: "truck", keywords: "purchase procurement dashboard" },
  { id: "supply.indents", path: "/supply/indents", title: "Indents", about: "What the units need bought", area: "supply", module: "procurement", icon: "list-plus", keywords: "requisition request" },
  { id: "supply.rfqs", path: "/supply/rfqs", title: "Supplier quotes", about: "Offers asked for and compared", area: "supply", module: "procurement", icon: "scale", keywords: "rfq quotation compare" },
  { id: "supply.orders", path: "/supply/orders", title: "Purchase orders", about: "Orders to suppliers and what is still due", area: "supply", module: "procurement", icon: "receipt-indian-rupee", keywords: "po buy" },
  { id: "supply.order.new", path: "/supply/orders/new", title: "New purchase order", about: "Order from a supplier, with or without an indent", area: "supply", module: "procurement", action: "post", icon: "receipt-indian-rupee", keywords: "po buy raise", quiet: true },
  { id: "supply.contracts", path: "/supply/contracts", title: "Cotton contracts", about: "Candy rate, quality limits and call-offs", area: "supply", module: "procurement", icon: "cloud", keywords: "candy bale cotton" },
  { id: "supply.gate", path: "/supply/gate", title: "Gate entry", tab: "Gate", about: "Vehicles in and out", area: "supply", module: "procurement", icon: "door-open", keywords: "vehicle truck security challan" },
  { id: "supply.receipts", path: "/supply/receipts", title: "Goods receipts", tab: "Receipts", about: "What came in, accepted and rejected", area: "supply", module: "inventory", icon: "package-check", keywords: "grn receive inward" },
  { id: "supply.receive", path: "/supply/receipts/new", title: "Receive goods", about: "Post a goods receipt against a gate entry", area: "supply", module: "inventory", action: "post", icon: "package-plus", keywords: "grn new inward bale list", quiet: true },
  { id: "supply.returns", path: "/supply/returns", title: "Returns to suppliers", tab: "Returns", about: "Rejected and returned goods", area: "supply", module: "inventory", icon: "undo-2", keywords: "purchase return debit" },
  { id: "supply.suppliers", path: "/supply/suppliers", title: "Supplier rating", tab: "Suppliers", about: "On time, accepted and complete", area: "supply", module: "procurement", icon: "star", keywords: "vendor score performance" },
  { id: "stock.hand", path: "/stock", title: "Stock on hand", tab: "On hand", about: "Quantity, value, held and free", area: "stock", module: "inventory", icon: "boxes", keywords: "inventory balance lot" },
  { id: "stock.ledger", path: "/stock/ledger", title: "Stock ledger", tab: "Ledger", about: "Every movement of an item", area: "stock", module: "inventory", icon: "book-open", keywords: "movement card" },
  { id: "stock.packages", path: "/stock/packages", title: "Packages", about: "Bales, bags, beams, rolls and cartons", area: "stock", module: "inventory", icon: "package", keywords: "bale bag beam roll carton" },
  { id: "stock.trace", path: "/stock/trace", title: "Trace", about: "From a carton back to its bales, or forward", area: "stock", module: "inventory", icon: "route", keywords: "traceability genealogy origin" },
  { id: "stock.transfers", path: "/stock/transfers", title: "Transfers", about: "Stock moving between stores and units", area: "stock", module: "inventory", icon: "arrow-left-right", keywords: "stock transfer in transit" },
  { id: "stock.issues", path: "/stock/issues", title: "Issues", about: "Stock given to production and maintenance", area: "stock", module: "inventory", icon: "arrow-up-from-line", keywords: "consume issue slip" },
  { id: "stock.held", path: "/stock/held", title: "Held for orders", tab: "Held", about: "Stock reserved for sales orders", area: "stock", module: "inventory", icon: "lock", keywords: "reservation allocate" },
  { id: "stock.counts", path: "/stock/counts", title: "Stock counts", tab: "Counts", about: "Count sheets, differences and approval", area: "stock", module: "inventory", icon: "list-checks", keywords: "stock take physical verification" },
  { id: "stock.ageing", path: "/stock/ageing", title: "Stock ageing", tab: "Ageing", about: "How long stock has been lying", area: "stock", module: "inventory", icon: "hourglass", keywords: "old slow moving" },
  { id: "stock.passes", path: "/stock/passes", title: "Gate passes", about: "Goods sent out, returnable or not", area: "stock", module: "inventory", icon: "ticket", keywords: "returnable rgp nrgp" },
  { id: "stock.labels", path: "/stock/labels", title: "Labels", about: "Barcode and QR labels for packages", area: "stock", module: "inventory", icon: "barcode", keywords: "print barcode qr sticker" },
  { id: "stock.scan", path: "/stock/scan", title: "Scan", about: "Look up a code by camera, picture or typing", area: "stock", module: "inventory", icon: "scan-line", keywords: "camera barcode qr lookup" },
  { id: "daily.list", path: "/daily", title: "Daily reports", about: "Output, stops and waste, shift by shift", area: "make", module: "daily", icon: "clipboard-list", keywords: "production dpr shift efficiency" },
  { id: "daily.new", path: "/daily/new", title: "New daily report", about: "Enter a shift's production", area: "make", module: "daily", action: "create", icon: "clipboard-plus", keywords: "enter add production" },
  { id: "masters", path: "/masters", title: "All masters", about: "Everything the other screens are built from", area: "masters", module: "masters", icon: "library", keywords: "setup data" },
  ...MASTERS.map((m): Screen => ({ id: `masters.${m.id}`, path: `/masters/${m.id}`, title: m.title, about: m.about, area: "masters", module: "masters", icon: m.icon, keywords: m.group, quiet: true })),
  { id: "approvals", path: "/approvals", title: "Approvals", about: "Documents waiting for a decision", area: "approvals", module: "overview", icon: "stamp", keywords: "approve reject pending" },
  ...SETTINGS.map((s): Screen => ({ id: `settings.${s.slug}`, path: `/settings/${s.slug}`, title: s.title, about: s.about, area: "settings", module: s.slug === "demo" ? "overview" : "settings", icon: s.icon, keywords: s.keywords })),
];

export const AREA_TINT: Record<AreaId, Tint> = { overview: "group", orders: "group", supply: "office", stock: "office", make: "group", masters: "office", approvals: "group", settings: "office" };
