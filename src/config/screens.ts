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
  { id: "planning", name: "Planning", icon: "calendar-range" },
  { id: "supply", name: "Supply", icon: "truck" },
  { id: "stock", name: "Stock", icon: "boxes" },
  { id: "make", name: "Production", icon: "factory" },
  { id: "spinning", name: "Spinning", icon: "spool", under: "make" },
  { id: "weaving", name: "Weaving", icon: "grid-3x3", under: "make" },
  { id: "knitting", name: "Knitting", icon: "circle-dot-dashed", under: "make" },
  { id: "processing", name: "Processing", icon: "droplets", under: "make" },
  { id: "garments", name: "Garments", icon: "shirt", under: "make" },
  { id: "jobwork", name: "Job work", icon: "repeat" },
  { id: "quality", name: "Quality", icon: "badge-check" },
  { id: "costing", name: "Costing", icon: "indian-rupee" },
  { id: "approvals", name: "Approvals", icon: "stamp" },
  { id: "masters", name: "Masters", icon: "library" },
  { id: "settings", name: "Settings", icon: "settings" },
] as const;
export type AreaId = (typeof AREAS)[number]["id"];
/** The area a department sits under for people who work across departments. */
export const parentArea = (id: AreaId): AreaId | undefined => {
  const a = AREAS.find((x) => x.id === id);
  return a && "under" in a ? a.under : undefined;
};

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

/** The phone screens. They also open on a computer. */
export const FLOOR_SCREENS: { id: string; path: string; title: string; about: string; icon: string; keywords?: string; module?: ModuleId; action?: Action }[] = [
  { id: "home", path: "/floor", title: "Floor app", about: "The shift on a phone", icon: "smartphone" },
  { id: "clock", path: "/floor/clock", title: "Clock in or out", about: "At the gate, with your location", icon: "clock", keywords: "attendance punch", action: "create" },
  { id: "production", path: "/floor/production", title: "Enter production", about: "This shift, machine by machine", icon: "clipboard-plus", keywords: "output picks doff" },
  { id: "stop", path: "/floor/stop", title: "Stop or start a machine", about: "With the reason", icon: "octagon-pause", keywords: "stoppage downtime", action: "create" },
  { id: "scan", path: "/floor/scan", title: "Scan a package", about: "Bale, cone, beam or roll", icon: "scan-line", keywords: "barcode qr", module: "inventory" },
  { id: "issue", path: "/floor/issue", title: "Issue to the floor", about: "Yarn from the godown to the machines", icon: "arrow-up-from-line", keywords: "yarn weft material", action: "create" },
  { id: "qc", path: "/floor/qc", title: "Quality photo", about: "Show a fault to the quality team", icon: "camera", keywords: "defect picture", action: "create" },
  { id: "approvals", path: "/floor/approvals", title: "Approvals on the floor", about: "Decide from the phone", icon: "stamp", keywords: "approve", module: "overview", action: "approve" },
  { id: "breakdown", path: "/floor/breakdown", title: "Report a breakdown", about: "Calls the maintenance team", icon: "wrench", keywords: "repair", action: "create" },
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
  { id: "make.hub", path: "/make", title: "Production overview", tab: "Overview", about: "Floors, machines stopped and work waiting", area: "make", module: "daily", icon: "factory", keywords: "production dashboard floor" },
  { id: "daily.list", path: "/daily", title: "Daily reports", about: "Output, stops and waste, shift by shift", area: "make", module: "daily", icon: "clipboard-list", keywords: "production dpr shift efficiency" },
  { id: "daily.new", path: "/daily/new", title: "New daily report", about: "Enter a shift's production", area: "make", module: "daily", action: "create", icon: "clipboard-plus", keywords: "enter add production" },
  { id: "make.register", path: "/make/register", title: "Production entries", tab: "Entries", about: "What went in, what came out and what was lost", area: "make", module: "daily", icon: "scroll-text", keywords: "register batch doff laydown weight balance voucher" },
  { id: "make.stops", path: "/make/stops", title: "Stoppages", about: "Machines standing and why", area: "make", module: "floor", icon: "octagon-pause", keywords: "stop downtime loss reason" },
  { id: "make.breakdowns", path: "/make/breakdowns", title: "Breakdowns", about: "Reported from the floor, taken up and closed", area: "make", module: "floor", icon: "wrench", keywords: "maintenance repair machine" },
  { id: "make.checks", path: "/make/checks", title: "Quality notes", about: "What the floor saw, with photos", area: "make", module: "floor", icon: "camera", keywords: "quality photo defect qc" },
  { id: "make.clock", path: "/make/clock", title: "Clock-ins", about: "Who clocked in on the floor, and where", area: "make", module: "floor", icon: "clock", keywords: "attendance punch gate location" },
  { id: "make.calculator", path: "/make/calculator", title: "Textile calculator", tab: "Calculator", about: "Count, cover, weight, warp and production sums", area: "make", module: "daily", icon: "calculator", keywords: "count gsm cover factor tex denier formula" },
  { id: "spinning.hub", path: "/spinning", title: "Spinning floor", tab: "Overview", about: "Fibre in process, stages, frames and realisation", area: "spinning", module: "spinning", icon: "spool", keywords: "yarn dashboard" },
  { id: "spinning.laydown", path: "/spinning/laydown", title: "Laydown planner", tab: "Laydown", about: "Choose bales so the mix stays even", area: "spinning", module: "spinning", icon: "blend", keywords: "bale hvi micronaire mixing cotton" },
  { id: "spinning.stages", path: "/spinning/stages", title: "Process stages", tab: "Stages", about: "Blowroom to autoconer, shift by shift", area: "spinning", module: "spinning", icon: "workflow", keywords: "card draw comb speed frame production" },
  { id: "spinning.frames", path: "/spinning/frames", title: "Ring frames", tab: "Frames", about: "Output, grams per spindle and breaks", area: "spinning", module: "spinning", icon: "gauge", keywords: "doff spindle gps end breakage" },
  { id: "spinning.lots", path: "/spinning/lots", title: "Yarn lots", tab: "Lots", about: "Counts running, packed and tested", area: "spinning", module: "spinning", icon: "layers", keywords: "yarn lot count" },
  { id: "spinning.packing", path: "/spinning/packing", title: "Cone packing", tab: "Packing", about: "Cones into bags and pallets", area: "spinning", module: "spinning", icon: "package-plus", keywords: "cone bag pallet yarn pack" },
  { id: "spinning.lab", path: "/spinning/lab", title: "Spinning laboratory", tab: "Lab", about: "Count, strength, evenness and neps", area: "spinning", module: "spinning", icon: "flask-conical", keywords: "uster csp cv test quality" },
  { id: "spinning.waste", path: "/spinning/waste", title: "Waste and realisation", tab: "Waste", about: "What the fibre became", area: "spinning", module: "spinning", icon: "recycle", keywords: "noil comber realisation yield loss" },
  { id: "weaving.hub", path: "/weaving", title: "Weaving floor", tab: "Overview", about: "Looms, beams, cloth and faults", area: "weaving", module: "weaving", icon: "grid-3x3", keywords: "loom dashboard" },
  { id: "weaving.shed", path: "/weaving/shed", title: "Live loom shed", tab: "Loom shed", about: "Every loom as it runs now", area: "weaving", module: "weaving", icon: "activity", keywords: "live loom monitor simulated" },
  { id: "weaving.warping", path: "/weaving/warping", title: "Warping and sizing", tab: "Warping", about: "Warp sets, size and beams made", area: "weaving", module: "weaving", icon: "layers", keywords: "warp set sizing sectional beam" },
  { id: "weaving.beams", path: "/weaving/beams", title: "Beams", about: "In store, planned and on looms", area: "weaving", module: "weaving", icon: "disc-3", keywords: "weavers beam stock" },
  { id: "weaving.looms", path: "/weaving/looms", title: "Loom plan", tab: "Looms", about: "What each loom weaves now and next", area: "weaving", module: "weaving", icon: "calendar-clock", keywords: "loom allocation gaiting plan" },
  { id: "weaving.picks", path: "/weaving/picks", title: "Picks", about: "Picks, breaks and efficiency by shift", area: "weaving", module: "weaving", icon: "gauge", keywords: "loom shift efficiency warp weft break" },
  { id: "weaving.doffs", path: "/weaving/doffs", title: "Doffing", about: "Cloth cut from the looms", area: "weaving", module: "weaving", icon: "scissors", keywords: "doff cut roll grey" },
  { id: "weaving.inspection", path: "/weaving/inspection", title: "Grey inspection", tab: "Inspection", about: "Faults, points and grades", area: "weaving", module: "weaving", icon: "scan-search", keywords: "four point fault grade roll" },
  { id: "knitting.hub", path: "/knitting", title: "Knitting floor", tab: "Overview", about: "Machines, programmes and yarn", area: "knitting", module: "knitting", icon: "circle-dot-dashed", keywords: "circular knit dashboard" },
  { id: "knitting.machines", path: "/knitting/machines", title: "Knitting machines", tab: "Machines", about: "Dia, gauge, programme and output", area: "knitting", module: "knitting", icon: "circle-dot-dashed", keywords: "dia gauge feeder needle" },
  { id: "knitting.programmes", path: "/knitting/programmes", title: "Knit programmes", tab: "Programmes", about: "What to knit, on which machines, by when", area: "knitting", module: "knitting", icon: "clipboard-list", keywords: "programme plan loop length" },
  { id: "knitting.rolls", path: "/knitting/rolls", title: "Knit rolls", tab: "Rolls", about: "Rolls taken off the machines", area: "knitting", module: "knitting", icon: "disc-3", keywords: "doff roll weight" },
  { id: "knitting.yarn", path: "/knitting/yarn", title: "Yarn for knitting", tab: "Yarn", about: "Needed, on the floor and wasted", area: "knitting", module: "knitting", icon: "spool", keywords: "yarn consumption issue waste" },
  { id: "knitting.inspection", path: "/knitting/inspection", title: "Knit inspection", tab: "Inspection", about: "Faults, points and grades", area: "knitting", module: "knitting", icon: "scan-search", keywords: "needle line hole fault grade" },
  { id: "processing.hub", path: "/processing", title: "Process house", tab: "Overview", about: "Batches, shade, loss and water", area: "processing", module: "processing", icon: "droplets", keywords: "dyeing processing dashboard" },
  { id: "processing.batches", path: "/processing/batches", title: "Process batches", tab: "Batches", about: "Batch cards from grey to finished", area: "processing", module: "processing", icon: "layers", keywords: "batch card dyeing lot route" },
  { id: "processing.plan", path: "/processing/plan", title: "Machine plan", tab: "Plan", about: "What each range and jet runs, hour by hour", area: "processing", module: "processing", icon: "calendar-clock", keywords: "gantt schedule soft flow jigger pad" },
  { id: "processing.recipes", path: "/processing/recipes", title: "Dye recipes", tab: "Recipes", about: "From the approved lab dip to bulk", area: "processing", module: "processing", icon: "flask-conical", keywords: "recipe lab to bulk owf gpl liquor" },
  { id: "processing.kitchen", path: "/processing/kitchen", title: "Dye kitchen", tab: "Kitchen", about: "Recipes and top-ups to weigh out", area: "processing", module: "processing", icon: "scale", keywords: "dispensing weigh dyes chemicals" },
  { id: "processing.shade", path: "/processing/shade", title: "Shade panel", tab: "Shade", about: "Colour difference of every batch", area: "processing", module: "processing", icon: "pipette", keywords: "delta e cmc shade band spectro" },
  { id: "processing.printing", path: "/processing/printing", title: "Printing", about: "Print batches, designs and strike-offs", area: "processing", module: "processing", icon: "stamp", keywords: "rotary print screen strike off" },
  { id: "processing.finishing", path: "/processing/finishing", title: "Finishing and shrinkage", tab: "Finishing", about: "Width, weight, shrinkage and loss", area: "processing", module: "processing", icon: "ruler", keywords: "stenter sanforise compacting shrinkage gsm width" },
  { id: "processing.inspection", path: "/processing/inspection", title: "Finished inspection", tab: "Inspection", about: "Faults, points and grades", area: "processing", module: "processing", icon: "scan-search", keywords: "four point fault grade finished roll" },
  { id: "processing.effluent", path: "/processing/effluent", title: "Effluent plant", tab: "Effluent", about: "Water in, treated, reused and tested", area: "processing", module: "processing", icon: "waves", keywords: "etp water cod bod ph" },
  { id: "garments.hub", path: "/garments", title: "Garment factory", tab: "Overview", about: "Orders, lines, faults and packing", area: "garments", module: "garments", icon: "shirt", keywords: "garment dashboard" },
  { id: "garments.cutting", path: "/garments/cutting", title: "Cutting", about: "Markers, lays and bundles cut", area: "garments", module: "garments", icon: "scissors", keywords: "marker lay plies ratio cut" },
  { id: "garments.bundles", path: "/garments/bundles", title: "Bundle tracking", tab: "Bundles", about: "Every bundle from cutting to packing", area: "garments", module: "garments", icon: "kanban", keywords: "bundle ticket wip line" },
  { id: "garments.lines", path: "/garments/lines", title: "Line balance", tab: "Lines", about: "People per operation by standard minutes", area: "garments", module: "garments", icon: "git-fork", keywords: "smv line balancing operation bottleneck" },
  { id: "garments.hourly", path: "/garments/hourly", title: "Hourly board", tab: "Hourly", about: "Output and faults, line by line, hour by hour", area: "garments", module: "garments", icon: "timer", keywords: "hour production board target dhu" },
  { id: "garments.checking", path: "/garments/checking", title: "Checking", about: "Sewn bundles checked, rework and rejects", area: "garments", module: "garments", icon: "list-checks", keywords: "trimming checking rework reject dhu" },
  { id: "garments.packing", path: "/garments/packing", title: "Packing and cartons", tab: "Packing", about: "Ratio and solid packing into cartons", area: "garments", module: "garments", icon: "package", keywords: "carton ratio solid pack" },
  { id: "planning.hub", path: "/planning", title: "Planning overview", tab: "Overview", about: "Orders at risk, late tasks, shortages and load", area: "planning", module: "planning", icon: "calendar-range", keywords: "plan dashboard ppc" },
  { id: "planning.tna", path: "/planning/tna", title: "Time and action", tab: "T&A", about: "Every order's dates, from lab dip to shipping", area: "planning", module: "planning", icon: "list-todo", keywords: "t&a tna critical path milestone delay replan" },
  { id: "planning.capacity", path: "/planning/capacity", title: "Capacity plan", tab: "Capacity", about: "Load against capacity, week by week, and each order's stages", area: "planning", module: "planning", icon: "gantt-chart", keywords: "gantt load capacity schedule stage" },
  { id: "planning.materials", path: "/planning/materials", title: "Material plan", tab: "Materials", about: "What open orders need, all the way down to cotton", area: "planning", module: "planning", icon: "network", keywords: "mrp bom explosion shortage net requirement" },
  { id: "planning.templates", path: "/planning/templates", title: "Time-and-action templates", tab: "Templates", about: "Tasks and stages, counted back from the ship date", area: "planning", module: "planning", icon: "layout-template", keywords: "t&a template offset" },
  { id: "jobwork.hub", path: "/jobwork", title: "Job work overview", tab: "Overview", about: "Goods out with job workers and parties' goods with us", area: "jobwork", module: "jobwork", icon: "repeat", keywords: "job work dashboard" },
  { id: "jobwork.orders", path: "/jobwork/orders", title: "Job orders", tab: "Orders", about: "Work given out and work taken in", area: "jobwork", module: "jobwork", icon: "clipboard-list", keywords: "job order outsource subcontract" },
  { id: "jobwork.challans", path: "/jobwork/challans", title: "Job work challans", tab: "Challans", about: "Goods sent, received back, taken in and returned", area: "jobwork", module: "jobwork", icon: "file-text", keywords: "delivery challan receipt" },
  { id: "jobwork.bills", path: "/jobwork/bills", title: "Job work bills", tab: "Bills", about: "Charges, shortages recovered and what is owed", area: "jobwork", module: "jobwork", icon: "receipt-indian-rupee", keywords: "job work bill charge recovery" },
  { id: "jobwork.stock", path: "/jobwork/stock", title: "Stock with others", tab: "Party stock", about: "Whose goods are where, and for how long", area: "jobwork", module: "jobwork", icon: "warehouse", keywords: "party stock ageing one year" },
  { id: "jobwork.itc04", path: "/jobwork/itc04", title: "ITC-04 details", tab: "ITC-04", about: "Goods sent to and received from job workers, by half-year", area: "jobwork", module: "jobwork", icon: "file-spreadsheet", keywords: "itc04 itc-04 gst return job work" },
  { id: "quality.hub", path: "/quality", title: "Quality overview", tab: "Overview", about: "First quality, final inspection and open issues", area: "quality", module: "quality", icon: "badge-check", keywords: "quality dashboard" },
  { id: "quality.plans", path: "/quality/plans", title: "Quality plans", tab: "Plans", about: "What is checked, how and how often", area: "quality", module: "quality", icon: "clipboard-list", keywords: "inspection plan control limits" },
  { id: "quality.checks", path: "/quality/checks", title: "Incoming and in-process checks", tab: "Checks", about: "Readings against the plan", area: "quality", module: "quality", icon: "list-checks", keywords: "incoming inspection in process check" },
  { id: "quality.fourpoint", path: "/quality/fourpoint", title: "Four-point map", tab: "Four-point", about: "Where the faults lie on a roll", area: "quality", module: "quality", icon: "map", keywords: "4 point fault map fabric inspection" },
  { id: "quality.aql", path: "/quality/aql", title: "Final inspection", tab: "AQL", about: "Garment lots sampled by AQL", area: "quality", module: "quality", icon: "shield-check", keywords: "aql final audit sampling" },
  { id: "quality.lab", path: "/quality/lab", title: "Fabric laboratory", tab: "Lab", about: "Fastness, shrinkage and strength tests", area: "quality", module: "quality", icon: "flask-conical", keywords: "lab test fastness rubbing washing" },
  { id: "quality.ncr", path: "/quality/ncr", title: "Non-conformance and action", tab: "NCR", about: "What went wrong, why, and what stops it", area: "quality", module: "quality", icon: "triangle-alert", keywords: "ncr capa corrective preventive root cause" },
  { id: "quality.holds", path: "/quality/holds", title: "Quality holds", tab: "Holds", about: "Goods kept back until someone decides", area: "quality", module: "quality", icon: "hand", keywords: "hold quarantine release reject" },
  { id: "quality.certificates", path: "/quality/certificates", title: "Certificates", about: "Site and product certificates", area: "quality", module: "quality", icon: "award", keywords: "gots oeko tex certificate audit" },
  { id: "quality.complaints", path: "/quality/complaints", title: "Buyer complaints", tab: "Complaints", about: "Claims, answers and settlement", area: "quality", module: "quality", icon: "message-square-warning", keywords: "complaint claim buyer return" },
  { id: "costing.hub", path: "/costing", title: "Order profit", tab: "Profit", about: "Every order: planned against what it is really costing", area: "costing", module: "costing", icon: "indian-rupee", keywords: "profitability margin order profit" },
  { id: "costing.sheets", path: "/costing/sheets", title: "Cost sheets", tab: "Cost sheets", about: "Pre-costing for yarn, fabric and garments", area: "costing", module: "costing", icon: "calculator", keywords: "pre cost costing sheet cm smv" },
  { id: "costing.variance", path: "/costing/variance", title: "Cost variance", tab: "Variance", about: "Planned against actual, element by element", area: "costing", module: "costing", icon: "scale", keywords: "variance actual standard" },
  { id: "costing.valuation", path: "/costing/valuation", title: "Stock valuation", tab: "Valuation", about: "Stock at value, beside the books", area: "costing", module: "costing", icon: "boxes", keywords: "inventory valuation closing stock" },
  ...FLOOR_SCREENS.map((f): Screen => ({ id: `floor.${f.id}`, path: f.path, title: f.title, about: f.about, area: "make", module: f.module ?? "floor", action: f.action, icon: f.icon, keywords: `floor phone ${f.keywords ?? ""}`, quiet: true })),
  { id: "masters", path: "/masters", title: "All masters", about: "Everything the other screens are built from", area: "masters", module: "masters", icon: "library", keywords: "setup data" },
  ...MASTERS.map((m): Screen => ({ id: `masters.${m.id}`, path: `/masters/${m.id}`, title: m.title, about: m.about, area: "masters", module: "masters", icon: m.icon, keywords: m.group, quiet: true })),
  { id: "approvals", path: "/approvals", title: "Approvals", about: "Documents waiting for a decision", area: "approvals", module: "overview", icon: "stamp", keywords: "approve reject pending" },
  ...SETTINGS.map((s): Screen => ({ id: `settings.${s.slug}`, path: `/settings/${s.slug}`, title: s.title, about: s.about, area: "settings", module: s.slug === "demo" ? "overview" : "settings", icon: s.icon, keywords: s.keywords })),
];

export const AREA_TINT: Record<AreaId, Tint> = { overview: "group", orders: "group", planning: "group", jobwork: "office", costing: "office", supply: "office", stock: "office", make: "group", spinning: "spinning", weaving: "weaving", knitting: "knitting", processing: "processing", garments: "garments", quality: "group", masters: "office", approvals: "group", settings: "office" };
