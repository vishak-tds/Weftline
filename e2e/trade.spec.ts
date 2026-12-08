import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { as, become, pick, ready, saved, watch } from "./helpers";

const text = (p: Page, name: string, value: string) => p.getByRole("textbox", { name, exact: true }).fill(value);

test("an order becomes an indent, a purchase order, a receipt, stock and a voucher", async ({ page }) => {
  test.setTimeout(300_000);
  const bad = watch(page);

  // The merchandiser enters and confirms the order.
  await as(page, "user_merch");
  await page.goto("/orders/book/new");
  await ready(page);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Choose the buyer.").first()).toBeVisible();
  await pick(page, "Buyer", "Brightwater");
  await page.getByRole("textbox", { name: "Buyer's order number" }).fill("E2E-77001");
  await page.getByRole("textbox", { name: "Destination" }).fill("Portland");
  await pick(page, "Item 1", "ST-1042");
  await page.getByRole("textbox", { name: /^Rate/ }).fill("7.35");
  await pick(page, "Add a colour", "Sky");
  const cells = page.getByRole("region", { name: /^Quantities of/ }).getByRole("textbox");
  const n = await cells.count();
  expect(n).toBeGreaterThan(3);
  for (let i = 0; i < n; i++) await cells.nth(i).fill("100");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/orders\/book\/so_/);
  const orderUrl = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Confirm order" }).click();
  await expect(page.getByText("Order confirmed.")).toBeVisible();

  // The garment manager asks for what is short, keeping only the buttons and the thread.
  await become(page, "user_garment");
  await page.goto(`/supply/indents?new=${orderUrl.split("/").pop()}`);
  await ready(page);
  const indent = page.getByRole("dialog", { name: "New indent" });
  await expect(indent).toBeVisible();
  for (let guard = 0; guard < 12; guard++) {
    const rows = indent.getByRole("button", { name: /^Item \d+:/ });
    const names = await rows.allInnerTexts();
    const k = names.findIndex((x) => !/T-BTN18|T-THR120/.test(x));
    if (k < 0) break;
    await indent.getByRole("button", { name: `Remove item ${k + 1}`, exact: true }).click();
  }
  await expect(indent.getByRole("button", { name: /^Item \d+:/ })).toHaveCount(2);
  await indent.getByRole("button", { name: "Raise indent" }).click();
  await expect(page.getByText(/Indent raised/)).toBeVisible();
  const raised = page.getByRole("dialog");
  await expect(raised.getByText("Waiting for approval").first()).toBeVisible();
  const indentNumber = await raised.getByRole("heading").first().innerText();
  const indentUrl = page.url();

  // The purchase manager approves it and makes the order from it.
  await become(page, "user_purchase");
  await page.goto("/approvals");
  await ready(page);
  await page.getByRole("button", { name: new RegExp(`^Open Indent ${indentNumber}`) }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Approved.")).toBeVisible();
  await page.goto(indentUrl);
  await ready(page);
  await expect(raised.getByText("Approved, to buy")).toBeVisible();
  await raised.getByRole("link", { name: "Make a purchase order" }).click();

  // The indent fills the order: items, quantities, last price and supplier.
  await expect(page).toHaveURL(/\/supply\/orders\/new\?indent=/);
  await ready(page);
  await expect(page.getByText(/From indent IND\//)).toHaveCount(2);
  await page.getByRole("button", { name: "Make the order" }).click();
  await expect(page).toHaveURL(/\/supply\/orders\/po_/);
  const poUrl = new URL(page.url()).pathname;
  const poNumber = await page.locator("h1").first().innerText();
  await expect(page.getByText("This order waits for approval")).toHaveCount(0);

  // The store takes the vehicle in and receives the goods, turning some buttons away.
  await become(page, "user_stores");
  await page.goto(`/supply/gate?new=${poUrl.split("/").pop()}`);
  await ready(page);
  const gate = page.getByRole("dialog", { name: "Vehicle in" });
  await gate.getByRole("button", { name: "Save gate entry" }).click();
  await expect(gate.getByText(/Enter the vehicle/).first()).toBeVisible();
  await text(page, "Vehicle number", "TN 37 AB 1234");
  await text(page, "Supplier's challan", "E2E-DC-1");
  await gate.getByRole("button", { name: "Save gate entry" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Receive the goods" }).click();
  await expect(page).toHaveURL(/\/supply\/receipts\/new\?gate=/);
  await ready(page);
  const ordered = Number((await page.getByRole("textbox", { name: "Received" }).first().inputValue()).replace(/,/g, ""));
  expect(ordered).toBeGreaterThan(100);
  await page.getByRole("textbox", { name: "Of that, rejected" }).first().fill("20");
  await page.getByRole("button", { name: "Post receipt" }).click();
  await expect(page.getByText(/Say why/).first()).toBeVisible();
  await page.getByRole("textbox", { name: "Why it was rejected" }).fill("Chipped edges");
  await page.getByRole("button", { name: "Post receipt" }).click();
  await expect(page).toHaveURL(/\/supply\/receipts\/grn_/);
  const grnUrl = new URL(page.url()).pathname;
  await expect(page.getByText("Received. Stock and accounts are posted.")).toBeVisible();

  // The voucher balances and the stock is in, held for the order it was bought for.
  const voucher = page.getByRole("table", { name: /^Voucher/ });
  const cellsOf = async (k: number) => (await voucher.locator("tbody tr").evaluateAll((rows, c) => rows.map((r) => (r as HTMLTableRowElement).cells[c]!.innerText), k)).map((x) => Math.round(Number(x.replace(/[^0-9.]/g, "") || 0) * 100)).reduce((a, b) => a + b, 0);
  expect(await cellsOf(1)).toBeGreaterThan(0);
  expect(await cellsOf(1)).toBe(await cellsOf(2));
  await expect(page.getByRole("table", { name: "Stock movements" }).locator("tbody tr").first()).toBeVisible();
  await page.goto("/stock/held");
  await ready(page);
  await page.getByRole("searchbox").fill("E2E-77001");
  await expect(page.locator(".tbl tbody tr")).toHaveCount(2);

  // It is still there after a reload, and the purchase order knows what came.
  await saved(page);
  await page.reload();
  await ready(page);
  await page.goto(poUrl);
  await ready(page);
  await expect(page.getByRole("table", { name: "Goods receipts" }).locator("tbody tr")).toHaveCount(1);
  await become(page, "user_merch");
  await page.goto(`${orderUrl}?view=buying`);
  await ready(page);
  await expect(page.getByRole("table", { name: "Purchase orders" })).toContainText(poNumber);
  expect(poNumber).toMatch(/^PO\/26-27\/\d{5}$/);

  // Someone without the module cannot open the receipt.
  await become(page, "user_hr");
  await page.goto(grnUrl);
  await ready(page);
  await expect(page.getByText("Your role does not include this screen")).toBeVisible();
  expect(bad).toEqual([]);
});

test("the managing director approves something and it leaves the list", async ({ page }) => {
  await as(page, "user_md");
  await page.goto("/approvals");
  await ready(page);
  const rows = page.getByRole("button", { name: /^Open / });
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  await rows.first().click();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Approved.")).toBeVisible();
  await expect(rows).toHaveCount(before - 1);
});

test("a count sheet goes out as Excel, comes back filled and posts the difference", async ({ page }, info) => {
  const { world } = await import("./pages");
  const count = world.all("stockCounts").find((c) => c.status === "counting")!;
  await as(page, "user_stores");
  await page.goto(`/stock/counts/${count.id}`);
  await ready(page);
  const [sheet] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Count sheet" }).click()]);
  const blank = info.outputPath("count.xlsx");
  await sheet.saveAs(blank);
  const { readSheet } = await import("read-excel-file/node");
  const rows = await readSheet(blank);
  const head = rows.findIndex((r) => r.some((c) => String(c ?? "").startsWith("Counted")));
  expect(head).toBeGreaterThanOrEqual(0);
  expect(rows.length - head - 1).toBe(count.lines.length);
  const csv = rows.map((r, i) => r.map((c, k) => (i > head && String(rows[head]![k] ?? "").startsWith("Counted") ? "5" : `"${String(c ?? "").replace(/"/g, '""')}"`)).join(",")).join("\n");
  await page.getByLabel("Read a filled sheet").setInputFiles({ name: "count.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByText(`${count.lines.length} of ${count.lines.length} counted`)).toBeVisible();
});

test("documents and labels come out as files that can be read back", async ({ page }, info) => {
  test.setTimeout(180_000);
  const { world } = await import("./pages");
  const { pdfText } = await import("./pdf");
  const po = world.all("purchaseOrders").find((p) => p.status === "open")!;
  await as(page, "user_purchase");
  await page.goto(`/supply/orders/${po.id}`);
  await ready(page);
  await page.getByRole("button", { name: "Purchase order", exact: true }).click();
  const view = page.getByRole("dialog");
  await expect(view).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), view.getByRole("link", { name: /Download/ }).click()]);
  const path = info.outputPath("po.pdf");
  await file.saveAs(path);
  const words = await pdfText(new Uint8Array(readFileSync(path)));
  expect(words).toContain(po.number);
  expect(words).toContain(world.get("parties", po.partyId)!.name);
  expect(words).not.toMatch(/NaN|undefined/);

  await page.goto("/supply/orders");
  await ready(page);
  const [list] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click().then(() => page.getByRole("button", { name: /^Excel/ }).click())]);
  const book = info.outputPath("orders.xlsx");
  await list.saveAs(book);
  const { readSheet } = await import("read-excel-file/node");
  const rows = await readSheet(book);
  expect(rows.flat().map(String)).toContain(po.number);

  await become(page, "user_stores");
  await page.goto("/stock/labels?code=CN005101");
  await ready(page);
  const [labels] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Make 1 label" }).click()]);
  const sheet = info.outputPath("labels.pdf");
  await labels.saveAs(sheet);
  expect(await pdfText(new Uint8Array(readFileSync(sheet)))).toContain("CN005101");
});

test("a code is looked up by typing and by picture", async ({ page }) => {
  await as(page, "user_stores");
  await page.goto("/stock/scan");
  await ready(page);
  await page.getByRole("textbox", { name: /code/i }).fill("CN005101");
  await page.keyboard.press("Enter");
  await expect(page.getByText("CN005101").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Trace/ }).first()).toBeVisible();

  // A picture drawn here with the same library the labels use.
  const bwip = await import("bwip-js/node");
  for (const [bcid, code] of [["qrcode", "CN005102"], ["code128", "RL000100"]] as const) {
    const png = await bwip.toBuffer({ bcid, text: code, scale: 4, padding: 12, backgroundcolor: "FFFFFF" });
    await page.locator("input[type=file]").first().setInputFiles({ name: "code.png", mimeType: "image/png", buffer: png });
    await expect(page.getByText(code).first()).toBeVisible();
  }
});

test("advancing a day receives yesterday's vehicle and sends the weekly grey cloth", async ({ page }) => {
  const bad = watch(page);
  await as(page, "user_md");
  await page.goto("/supply");
  await ready(page);
  await page.getByRole("button", { name: /^Account/ }).click();
  await page.getByRole("button", { name: "Advance a day" }).click();
  await expect(page.getByText(/It is now 4 Dec 2026/)).toBeVisible();
  await saved(page);
  for (const path of ["/supply/receipts", "/stock/transfers"]) {
    await page.goto(path);
    await ready(page);
    await expect(page.locator(".tbl tbody tr").first(), path).toContainText("4 Dec 2026");
  }
  expect(bad).toEqual([]);
});
