import { BRAND } from "@/config/brand";
import { ACTIONS, MODULES, type Action, type ModuleId, type Perms } from "@/config/modules";
import type { AppDb } from "@/domain/core";
import type { Account, AccountType, ApprovalRule, Location, NumberSeries, Role, Unit, User } from "@/domain/schema";

export const TENANT = "t_nilvaya";
export const GO_LIVE = "2026-08-01";
export const TODAY = "2026-12-03";
export const NOW = `${TODAY}T10:34`;

export const ENT_FAB = "ent_fab";
export const ENT_APP = "ent_app";

const all: Action[] = [...ACTIONS];
const see: Action[] = ["view", "export"];
const work: Action[] = ["view", "create", "edit", "export"];
const run: Action[] = ["view", "create", "edit", "post", "cancel", "export"];
const lead: Action[] = ["view", "create", "edit", "approve", "post", "cancel", "export"];
const boss: Action[] = ["view", "approve", "export"];

const everything = (a: Action[]): Perms => Object.fromEntries(MODULES.map((m) => [m.id, a])) as Perms;
const perms = (base: Action[], over: Partial<Record<ModuleId, Action[]>>): Perms => ({
  ...(Object.fromEntries((["overview", "daily", "masters", "reports"] as ModuleId[]).map((m) => [m, base])) as Perms),
  ...over,
});

const floor = (dept: "spinning" | "weaving" | "knitting" | "processing" | "garments"): Perms => ({ overview: ["view"], daily: ["view", "create"], floor: work, [dept]: ["view", "create"], inventory: ["view", "create"], quality: ["view", "create"] });

const ROLES: [string, string, string, string, Perms][] = [
  ["role_md", "Managing director", "Sees everything, approves, does not post entries.", "/hub/group", everything(boss)],
  ["role_admin", "System administrator", "Runs settings, users and masters.", "/settings/company", { ...everything(see), masters: all, settings: all, console: all }],
  ["role_cfo", "Finance head", "Books, tax, costing and period locks.", "/hub/group", perms(see, { overview: boss, masters: work, settings: ["view", "post", "cancel", "export"], accounts: all, gst: all, costing: all, jobwork: run, planning: see, payroll: boss, sales: see, procurement: boss, inventory: see, dispatch: see, export: all })],
  ["role_merch", "Merchandising head", "Buyers, orders, samples and dates.", "/hub/group", perms(see, { masters: work, sales: lead, pd: lead, planning: lead, dispatch: see, export: work, costing: work, jobwork: see, quality: see, inventory: see })],
  ["role_purchase", "Purchase manager", "Indents, quotes, orders and suppliers.", "/hub/group", perms(see, { overview: boss, masters: work, procurement: lead, inventory: see, jobwork: run, planning: see, quality: see, sales: ["view"] })],
  ["role_stores", "Stores manager", "Receipts, issues, transfers and stock takes.", "/hub/group", perms(see, { inventory: run, procurement: ["view", "create", "export"], dispatch: work, jobwork: run })],
  ["role_spinning", "Spinning manager", "Mixing to cone packing.", "/hub/spinning", perms(see, { overview: boss, daily: run, spinning: lead, floor: lead, inventory: work, quality: work, maintenance: work, procurement: ["view", "create"] })],
  ["role_weaving", "Weaving manager", "Warping to grey inspection.", "/hub/weaving", perms(see, { overview: boss, daily: run, weaving: lead, floor: lead, inventory: work, quality: work, maintenance: work, jobwork: run, planning: see, procurement: ["view", "create"] })],
  ["role_knitting", "Knitting manager", "Circular knitting.", "/hub/knitting", perms(see, { overview: boss, daily: run, knitting: lead, floor: lead, inventory: work, quality: work, maintenance: work, jobwork: run, planning: see, procurement: ["view", "create"] })],
  ["role_processing", "Processing manager", "Dyeing, printing and finishing.", "/hub/processing", perms(see, { overview: boss, daily: run, processing: lead, floor: lead, inventory: work, quality: work, utilities: work, maintenance: work, jobwork: run, planning: see, procurement: ["view", "create"] })],
  ["role_garments", "Garment manager", "Cutting to packing.", "/hub/garments", perms(see, { overview: boss, daily: run, garments: lead, floor: lead, inventory: work, quality: work, planning: work, jobwork: run, procurement: ["view", "create"] })],
  ["role_quality", "Quality head", "Inspection, laboratory, holds and complaints.", "/hub/group", perms(see, { quality: lead, floor: work, masters: work, spinning: see, weaving: see, knitting: see, processing: see, garments: see, inventory: see })],
  ["role_hr", "HR manager", "People, attendance, leave and payroll.", "/hub/group", perms(see, { hr: lead, payroll: run, floor: see })],
  ["role_maint", "Maintenance head", "Machines, breakdowns, spares and utilities.", "/hub/group", perms(see, { masters: work, floor: work, spinning: ["view"], weaving: ["view"], knitting: ["view"], maintenance: lead, utilities: lead, inventory: work, procurement: ["view", "create"] })],
  ["role_floor_spn", "Spinning supervisor", "Runs a spinning shift from a phone.", "/floor", floor("spinning")],
  ["role_floor_wvg", "Weaving supervisor", "Runs a loom shed shift from a phone.", "/floor", floor("weaving")],
  ["role_floor_knt", "Knitting supervisor", "Runs a knitting shift from a phone.", "/floor", floor("knitting")],
  ["role_floor_prc", "Processing supervisor", "Runs a process house shift from a phone.", "/floor", floor("processing")],
  ["role_floor_gmt", "Line supervisor", "Runs sewing lines and the hourly board from a phone.", "/floor", floor("garments")],
];

const USERS: [string, string, string, string, string, string[]][] = [
  ["user_md", "Meera Raghunathan", "Managing Director", "role_md", "meera", []],
  ["user_admin", "Rohan Iyer", "Systems Manager", "role_admin", "rohan", []],
  ["user_cfo", "Karthik Balan", "Chief Financial Officer", "role_cfo", "karthik", []],
  ["user_merch", "Farah Qureshi", "Head of Merchandising", "role_merch", "farah", []],
  ["user_purchase", "Suresh Palani", "Purchase Manager", "role_purchase", "suresh", []],
  ["user_stores", "Divya Nair", "Stores Manager", "role_stores", "divya", []],
  ["user_spin", "Manoj Kulkarni", "General Manager, Spinning", "role_spinning", "manoj", ["unit_spn"]],
  ["user_weave", "Lakshmi Venkat", "General Manager, Weaving", "role_weaving", "lakshmi", ["unit_wvg"]],
  ["user_knit", "Joseph Mathew", "Manager, Knitting", "role_knitting", "joseph", ["unit_knt"]],
  ["user_process", "Hetal Mistry", "General Manager, Processing", "role_processing", "hetal", ["unit_prc"]],
  ["user_garment", "Nisha Thomas", "General Manager, Garments", "role_garments", "nisha", ["unit_gmt"]],
  ["user_quality", "Imran Sheikh", "Head of Quality", "role_quality", "imran", []],
  ["user_hr", "Priya Menon", "HR Manager", "role_hr", "priya", []],
  ["user_maint", "Gurpreet Gill", "Head of Maintenance", "role_maint", "gurpreet", []],
  ["user_floor_spn", "Selvi Murugan", "Shift Supervisor, Spinning", "role_floor_spn", "selvi", ["unit_spn"]],
  ["user_floor_wvg", "Arjun Das", "Shift Supervisor, Weaving", "role_floor_wvg", "arjun", ["unit_wvg"]],
  ["user_floor_wvg2", "Kavitha Raj", "Grey Inspector, Weaving", "role_floor_wvg", "kavitha", ["unit_wvg"]],
  ["user_floor_knt", "Bala Subramani", "Shift Supervisor, Knitting", "role_floor_knt", "bala", ["unit_knt"]],
  ["user_floor_prc", "Dhaval Solanki", "Shift Supervisor, Processing", "role_floor_prc", "dhaval", ["unit_prc"]],
  ["user_floor_gmt", "Anitha Selvam", "Line Supervisor, Garments", "role_floor_gmt", "anitha", ["unit_gmt"]],
];

/** Identity numbers are placeholders that cannot belong to a real taxpayer. */
const UNITS: [string, string, string, string, Unit["dept"], string, string, string, string, string[]][] = [
  ["unit_ho", "HO", "Head office", ENT_FAB, "office", "Coimbatore", "Tamil Nadu", "33", "33ZZZCN0001Z1ZX", ["G"]],
  ["unit_spn", "SPN", "Spinning mill", ENT_FAB, "spinning", "Udumalpet", "Tamil Nadu", "33", "33ZZZCN0001Z1ZX", ["A", "B", "C"]],
  ["unit_wvg", "WVG", "Weaving shed", ENT_FAB, "weaving", "Palladam", "Tamil Nadu", "33", "33ZZZCN0001Z1ZX", ["A", "B", "C"]],
  ["unit_knt", "KNT", "Knitting unit", ENT_FAB, "knitting", "Tiruppur", "Tamil Nadu", "33", "33ZZZCN0001Z1ZX", ["A", "B", "C"]],
  ["unit_prc", "PRC", "Process house", ENT_FAB, "processing", "Ahmedabad", "Gujarat", "24", "24ZZZCN0001Z1ZY", ["A", "B", "C"]],
  ["unit_gmt", "GMT", "Garment factory", ENT_APP, "garments", "Tiruppur", "Tamil Nadu", "33", "33ZZZCN0002Z1ZW", ["G"]],
];

/** Made-up gates near each town, for clocking in. */
const SITES: Record<string, { lat: number; lng: number; radiusM: number }> = {
  unit_ho: { lat: 11.0168, lng: 76.9558, radiusM: 150 },
  unit_spn: { lat: 10.5856, lng: 77.2476, radiusM: 250 },
  unit_wvg: { lat: 10.9901, lng: 77.2863, radiusM: 250 },
  unit_knt: { lat: 11.1085, lng: 77.3411, radiusM: 200 },
  unit_prc: { lat: 23.0225, lng: 72.5714, radiusM: 250 },
  unit_gmt: { lat: 11.1271, lng: 77.3567, radiusM: 200 },
};

/** id, code, name, unit, kind, what it is used for */
const LOCATIONS: [string, string, string, string, Location["kind"], Location["use"]][] = [
  ["loc_spn_bale", "SPN-BALE", "Bale godown", "unit_spn", "store", "bale"],
  ["loc_spn_yarn", "SPN-YARN", "Yarn godown", "unit_spn", "store", "yarn"],
  ["loc_spn_wip", "SPN-WIP", "Spinning floor", "unit_spn", "wip", "floor"],
  ["loc_spn_stores", "SPN-STR", "Spinning stores", "unit_spn", "store", "stores"],
  ["loc_spn_waste", "SPN-WST", "Spinning waste yard", "unit_spn", "store", "waste"],
  ["loc_spn_hold", "SPN-HOLD", "Spinning quality hold", "unit_spn", "qc", "hold"],
  ["loc_wvg_yarn", "WVG-YARN", "Weaving yarn store", "unit_wvg", "store", "yarn"],
  ["loc_wvg_wip", "WVG-WIP", "Loom shed", "unit_wvg", "wip", "floor"],
  ["loc_wvg_beam", "WVG-BEAM", "Beam store", "unit_wvg", "wip", "beam"],
  ["loc_wvg_grey", "WVG-GREY", "Grey godown", "unit_wvg", "store", "grey"],
  ["loc_wvg_qc", "WVG-QC", "Grey inspection", "unit_wvg", "qc", "qc"],
  ["loc_wvg_stores", "WVG-STR", "Weaving stores", "unit_wvg", "store", "stores"],
  ["loc_wvg_waste", "WVG-WST", "Weaving waste yard", "unit_wvg", "store", "waste"],
  ["loc_wvg_hold", "WVG-HOLD", "Weaving quality hold", "unit_wvg", "qc", "hold"],
  ["loc_knt_yarn", "KNT-YARN", "Knitting yarn store", "unit_knt", "store", "yarn"],
  ["loc_knt_wip", "KNT-WIP", "Knitting floor", "unit_knt", "wip", "floor"],
  ["loc_knt_grey", "KNT-GREY", "Knit grey godown", "unit_knt", "store", "grey"],
  ["loc_knt_qc", "KNT-QC", "Knit inspection", "unit_knt", "qc", "qc"],
  ["loc_knt_stores", "KNT-STR", "Knitting stores", "unit_knt", "store", "stores"],
  ["loc_knt_waste", "KNT-WST", "Knitting waste yard", "unit_knt", "store", "waste"],
  ["loc_knt_hold", "KNT-HOLD", "Knitting quality hold", "unit_knt", "qc", "hold"],
  ["loc_prc_grey", "PRC-GREY", "Grey receipt", "unit_prc", "store", "grey"],
  ["loc_prc_dye", "PRC-DYE", "Dye and chemical store", "unit_prc", "store", "dyes"],
  ["loc_prc_stores", "PRC-STR", "Process house stores", "unit_prc", "store", "stores"],
  ["loc_prc_wip", "PRC-WIP", "Process floor", "unit_prc", "wip", "floor"],
  ["loc_prc_fin", "PRC-FIN", "Finished godown", "unit_prc", "store", "finished"],
  ["loc_prc_qc", "PRC-QC", "Finished inspection", "unit_prc", "qc", "qc"],
  ["loc_prc_hold", "PRC-HOLD", "Processing quality hold", "unit_prc", "qc", "hold"],
  ["loc_prc_waste", "PRC-WST", "Process house waste yard", "unit_prc", "store", "waste"],
  ["loc_gmt_fab", "GMT-FAB", "Fabric store", "unit_gmt", "store", "finished"],
  ["loc_gmt_trim", "GMT-TRIM", "Trim store", "unit_gmt", "store", "trims"],
  ["loc_gmt_stores", "GMT-STR", "Garment stores", "unit_gmt", "store", "stores"],
  ["loc_gmt_wip", "GMT-WIP", "Sewing floor", "unit_gmt", "wip", "floor"],
  ["loc_gmt_pack", "GMT-PACK", "Packed goods", "unit_gmt", "store", "goods"],
  ["loc_gmt_hold", "GMT-HOLD", "Garment quality hold", "unit_gmt", "qc", "hold"],
  ["loc_gmt_waste", "GMT-WST", "Cutting waste yard", "unit_gmt", "store", "waste"],
  ["loc_transit", "TRANSIT", "Goods in transit", "unit_ho", "transit", ""],
];

/** code, name, type, group, posting key */
const ACCOUNTS: [string, string, AccountType, string, string][] = [
  ["1010", "Plant and machinery", "asset", "Fixed assets", "fa.plant"],
  ["1020", "Buildings", "asset", "Fixed assets", "fa.building"],
  ["1030", "Vehicles and office equipment", "asset", "Fixed assets", "fa.other"],
  ["1090", "Accumulated depreciation", "asset", "Fixed assets", "fa.depr"],
  ["1110", "Cotton and fibre", "asset", "Inventory", "inv.cotton"],
  ["1120", "Yarn", "asset", "Inventory", "inv.yarn"],
  ["1130", "Grey fabric", "asset", "Inventory", "inv.grey"],
  ["1140", "Finished fabric", "asset", "Inventory", "inv.finished"],
  ["1150", "Garments", "asset", "Inventory", "inv.garment"],
  ["1160", "Dyes and chemicals", "asset", "Inventory", "inv.dyes"],
  ["1170", "Trims and packing", "asset", "Inventory", "inv.trims"],
  ["1180", "Spares and fuel", "asset", "Inventory", "inv.spares"],
  ["1190", "Saleable waste", "asset", "Inventory", "inv.waste"],
  ["1195", "Work in progress", "asset", "Inventory", "inv.wip"],
  ["1210", "Trade debtors", "asset", "Receivables", "debtors"],
  ["1220", "Export incentives receivable", "asset", "Receivables", "incentives"],
  ["1230", "Advances to suppliers", "asset", "Receivables", "adv.supplier"],
  ["1240", "Inter-company balance", "asset", "Receivables", "intercompany"],
  ["1310", "Cash in hand", "asset", "Cash and bank", "cash"],
  ["1320", "Current account", "asset", "Cash and bank", "bank.main"],
  ["1330", "Foreign currency account", "asset", "Cash and bank", "bank.fx"],
  ["1410", "GST input credit", "asset", "Duties and taxes", "gst.input"],
  ["2010", "Trade creditors", "liability", "Payables", "creditors"],
  ["2020", "Goods received, not billed", "liability", "Payables", "grni"],
  ["2030", "Advances from customers", "liability", "Payables", "adv.customer"],
  ["2040", "Wages and salaries payable", "liability", "Payables", "wages.payable"],
  ["2110", "Term loans", "liability", "Borrowings", "loan.term"],
  ["2120", "Cash credit", "liability", "Borrowings", "loan.cc"],
  ["2130", "Packing credit", "liability", "Borrowings", "loan.pc"],
  ["2210", "GST output", "liability", "Duties and taxes", "gst.output"],
  ["2220", "TDS payable", "liability", "Duties and taxes", "tds.payable"],
  ["2230", "PF and ESI payable", "liability", "Duties and taxes", "pf.payable"],
  ["3010", "Share capital", "equity", "Capital", "equity.capital"],
  ["3020", "Reserves and surplus", "equity", "Capital", "equity.reserves"],
  ["3090", "Opening balance difference", "equity", "Capital", "equity.opening"],
  ["4010", "Yarn sales", "income", "Sales", "sales.yarn"],
  ["4020", "Fabric sales", "income", "Sales", "sales.fabric"],
  ["4030", "Garment sales", "income", "Sales", "sales.garment"],
  ["4040", "Job work income", "income", "Sales", "sales.jobwork"],
  ["4050", "Waste sales", "income", "Sales", "sales.waste"],
  ["4110", "Export incentives", "income", "Other income", "inc.incentives"],
  ["4120", "Exchange gain or loss", "income", "Other income", "inc.fx"],
  ["5010", "Material consumed", "expense", "Direct cost", "exp.material"],
  ["5020", "Job work charges", "expense", "Direct cost", "exp.jobwork"],
  ["5030", "Wages", "expense", "Direct cost", "exp.wages"],
  ["5040", "Power and fuel", "expense", "Direct cost", "exp.power"],
  ["5050", "Stores and spares", "expense", "Direct cost", "exp.stores"],
  ["5060", "Process waste and loss", "expense", "Direct cost", "exp.loss"],
  ["5090", "Making cost absorbed into stock", "expense", "Direct cost", "exp.absorbed"],
  ["5110", "Salaries", "expense", "Overheads", "exp.salaries"],
  ["5120", "Freight and forwarding", "expense", "Overheads", "exp.freight"],
  ["5130", "Commission", "expense", "Overheads", "exp.commission"],
  ["5140", "Repairs and maintenance", "expense", "Overheads", "exp.repairs"],
  ["5150", "Depreciation", "expense", "Overheads", "exp.depr"],
  ["5160", "Interest and bank charges", "expense", "Overheads", "exp.interest"],
  ["5170", "Stock difference", "expense", "Overheads", "exp.stockdiff"],
];

const SERIES: [string, string, string, number][] = [
  ["voucher", "Vouchers", "V", 5],
  ["dpr", "Daily production reports", "DPR", 5],
  ["inquiry", "Inquiries", "INQ", 5],
  ["quote", "Quotes", "QTN", 5],
  ["order", "Sales orders", "SO", 5],
  ["sample", "Samples", "SMP", 5],
  ["indent", "Indents", "IND", 5],
  ["rfq", "Requests for quotation", "RFQ", 5],
  ["po", "Purchase orders", "PO", 5],
  ["contract", "Cotton contracts", "CC", 4],
  ["gate", "Gate entries", "GE", 5],
  ["grn", "Goods receipts", "GRN", 5],
  ["preturn", "Purchase returns", "PRN", 5],
  ["transfer", "Stock transfers", "ST", 5],
  ["issue", "Stock issues", "ISS", 5],
  ["count", "Stock counts", "CNT", 4],
  ["gatepass", "Gate passes", "GP", 5],
  ["prod.laydown", "Laydowns", "LD", 4],
  ["prod.cone", "Cone packing", "CP", 5],
  ["prod.spinwaste", "Spinning waste", "SW", 5],
  ["prod.warp", "Warp sets", "WP", 4],
  ["prod.size", "Sizing", "SZ", 4],
  ["prod.weave", "Cloth doffs", "DF", 5],
  ["prod.fell", "Finished beams", "FB", 5],
  ["prod.knit", "Knit doffs", "KD", 5],
  ["programme", "Knitting programmes", "KP", 4],
  ["lab", "Laboratory tests", "LT", 5],
  ["inspection", "Roll inspections", "INSP", 5],
  ["breakdown", "Breakdowns", "BD", 4],
  ["check", "Floor quality notes", "QN", 4],
  ["recipe", "Dye recipes", "RCP", 4],
  ["batch", "Process batches", "PB", 5],
  ["prod.dye", "Finished batches", "FIN", 5],
  ["lay", "Lays", "LAY", 4],
  ["prod.cut", "Cutting entries", "CUT", 5],
  ["prod.pack", "Packing entries", "PKG", 5],
  ["qc", "Quality checks", "QC", 5],
  ["aql", "Final inspections", "FI", 4],
  ["ftest", "Fabric test reports", "TR", 4],
  ["ncr", "Non-conformances", "NCR", 4],
  ["hold", "Quality holds", "HLD", 4],
  ["complaint", "Buyer complaints", "CMP", 4],
  ["joborder", "Job orders", "JWO", 4],
  ["jobmove", "Job work challans", "JWC", 5],
  ["jobbill", "Job work bills", "JWB", 4],
  ["prod.jobwork", "Job work entries", "JW", 4],
  ["costsheet", "Cost sheets", "CS", 4],
];

const RULES: [string, string, boolean, number, string][] = [
  ["party", "New party", true, 0, "role_cfo"],
  ["party", "New party with a high credit limit", false, 500_000_000, "role_md"],
  ["quote", "Quote under the margin floor", true, 0, "role_cfo"],
  ["order.credit", "Order over the credit limit", true, 0, "role_cfo"],
  ["order", "Large sales order", false, 2_000_000_000, "role_md"],
  ["amend", "Order amendment", false, 250_000_000, "role_md"],
  ["indent", "Indent", true, 0, "role_purchase"],
  ["po", "Purchase order", false, 50_000_000, "role_cfo"],
  ["po", "Large purchase order", false, 1_000_000_000, "role_md"],
  ["contract", "Cotton contract", true, 0, "role_md"],
  ["count", "Stock count difference", false, 1_000_000, "role_cfo"],
];

/** The rows that must exist before any command can run. */
export function bootstrap(db: AppDb): void {
  db.tx((tx) => {
    tx.insert("tenants", {
      id: TENANT,
      name: BRAND.group,
      short: BRAND.groupShort,
      country: "India",
      currency: "INR",
      modules: MODULES.map((m) => m.id),
      goLive: GO_LIVE,
      financeMode: "both",
    });
    const entity = (id: string, code: string, name: string, pan: string) =>
      tx.insert("entities", {
        id,
        tenantId: TENANT,
        code,
        name,
        active: true,
        pan,
        cin: "Not set (demo)",
        stateCode: "33",
        address: "14 Mill Road, Coimbatore 641000, Tamil Nadu",
      });
    entity(ENT_FAB, "NTL", BRAND.entityFabrics, "ZZZCN0001Z");
    entity(ENT_APP, "NAE", BRAND.entityApparel, "ZZZCN0002Z");
    for (const [id, code, name, entityId, dept, city, state, stateCode, gstin, shifts] of UNITS) {
      tx.insert("units", { id, tenantId: TENANT, code, name, active: true, entityId, dept, city, state, stateCode, gstin, shifts, site: SITES[id] });
    }
    for (const [id, code, name, unitId, kind, use] of LOCATIONS) tx.insert("locations", { id, tenantId: TENANT, code, name, active: true, unitId, kind, use });
    for (const [id, name, about, home, p] of ROLES) {
      tx.insert("roles", { id, tenantId: TENANT, code: id.toUpperCase(), name, active: true, about, home, perms: p } satisfies Role);
    }
    for (const [id, name, title, roleId, mail, unitIds] of USERS) {
      tx.insert("users", { id, tenantId: TENANT, code: id.toUpperCase(), name, active: true, email: `${mail}@${BRAND.mailDomain}`, roleId, unitIds, title } satisfies User);
    }
    for (const [docType, label, prefix, width] of SERIES) {
      tx.insert("series", { id: `ser_${docType}`, tenantId: TENANT, docType, label, prefix, width, next: {} } satisfies NumberSeries);
    }
    RULES.forEach(([docType, label, always, minAmount, roleId], n) =>
      tx.insert("approvalRules", { id: `rule_${n + 1}`, tenantId: TENANT, docType, label, always, minAmount, roleId, active: true } satisfies ApprovalRule),
    );
    for (const [code, name, type, group, key] of ACCOUNTS) {
      tx.insert("accounts", { id: `acc_${key.replace(/\W/g, "_")}`, tenantId: TENANT, code, name, active: true, type, group, key } satisfies Account);
    }
    tx.insert("settings", { id: "demo.today", value: TODAY });
    tx.insert("settings", { id: "demo.now", value: NOW });
  });
}
