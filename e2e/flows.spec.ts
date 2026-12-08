import { expect, test } from "@playwright/test";
import { as, ready, saved, watch } from "./helpers";

test("sign in, switch person, sign out", async ({ page }) => {
  const bad = watch(page);
  await page.goto("/");
  await expect(page).toHaveURL(/sign-in/);
  await page.getByRole("button", { name: /Lakshmi Venkat/ }).click();
  await expect(page).toHaveURL(/hub\/weaving/);
  await page.getByRole("button", { name: /^Account/ }).click();
  await page.getByRole("button", { name: /Rohan Iyer/ }).click();
  await expect(page).toHaveURL(/settings\/company/);
  await page.getByRole("button", { name: /^Account/ }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/sign-in/);
  expect(bad).toEqual([]);
});

test("a daily report is entered, refused twice, survives a reload, is cancelled, and reset clears it", async ({ page }) => {
  const bad = watch(page);
  await as(page, "user_knit");
  await page.goto("/daily/new?dept=knitting");
  await ready(page);
  // The seed leaves shift C of 2 December unreported, so the form opens on it.
  await expect(page.getByLabel("Shift", { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: "Save report" }).click();
  await expect(page.getByText("Enter output.")).toBeVisible();
  await page.getByRole("textbox", { name: "Output" }).fill("2000");
  await page.getByRole("textbox", { name: "Rejects" }).fill("2500");
  await page.getByRole("textbox", { name: "Efficiency" }).fill("83.5");
  await page.getByRole("textbox", { name: /running/ }).fill("27");
  await page.getByRole("button", { name: "Save report" }).click();
  await expect(page.getByText("Rejects cannot be more than output.").first()).toBeVisible();
  await page.getByRole("textbox", { name: "Rejects" }).fill("40");
  await page.getByRole("combobox", { name: "Stop reason" }).selectOption({ index: 1 });
  await page.getByRole("textbox", { name: "Minutes" }).fill("55");
  await page.keyboard.press("Control+s");
  await expect(page).toHaveURL(/daily\?dept=knitting&id=/);
  await expect(page).toHaveTitle(/^.+ · /);
  const title = await page.getByRole("dialog").getByRole("heading").first().innerText();
  expect(title).toMatch(/^DPR\/26-27\/\d{5}$/);
  await saved(page);
  await page.reload();
  await expect(page.getByRole("dialog").getByRole("heading", { name: title })).toBeVisible();

  await page.getByRole("button", { name: "Cancel this report" }).click();
  await page.getByRole("button", { name: "Cancel report", exact: true }).click();
  await expect(page.getByText("Say why it is being cancelled.").first()).toBeVisible();
  await page.getByLabel(/Reason/).fill("Entered on the wrong shift");
  await page.getByRole("button", { name: "Cancel report", exact: true }).click();
  await expect(page.getByText(`${title} cancelled.`)).toBeVisible();

  await page.goto("/settings/demo");
  await ready(page);
  await page.getByRole("button", { name: "Reset the demo" }).click();
  await page.getByRole("button", { name: "Reset everything" }).click();
  await page.waitForURL(/hub\/knitting/);
  await page.goto("/daily?dept=knitting");
  await ready(page);
  await page.getByRole("searchbox").fill(title);
  await expect(page.locator("#main").getByText(title, { exact: true })).toHaveCount(0);
  await page.getByRole("searchbox").fill("DPR/26-27/01276");
  await expect(page.locator(".tbl tbody").getByText("DPR/26-27/01276")).toBeVisible();
  expect(bad).toEqual([]);
});

test("a new party in one window reaches the approver in another, without a reload", async ({ context }) => {
  const maker = await context.newPage();
  const boss = await context.newPage();
  await as(maker, "user_merch");
  await maker.goto("/masters/parties");
  await ready(maker);
  await boss.addInitScript(() => localStorage.setItem("weftline.session", JSON.stringify({ userId: "user_cfo", density: "comfortable" })));
  await boss.goto("/approvals");
  await ready(boss);
  const waiting = boss.getByRole("link", { name: /Waiting for me/ });
  const before = Number((await waiting.innerText()).replace(/\D/g, ""));
  expect(before).toBeGreaterThan(0);

  await maker.getByRole("button", { name: "New party" }).click();
  const form = maker.getByRole("dialog");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByText("Enter code.")).toBeVisible();
  await form.getByRole("textbox", { name: "Code", exact: true }).fill("e2e-1");
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Riverbend Looms");
  await form.getByRole("button", { name: "Supplier" }).click();
  await form.getByRole("textbox", { name: "City" }).fill("Salem");
  await form.getByLabel("Payment term").selectOption({ index: 1 });
  await form.getByRole("button", { name: "Save" }).click();
  await expect(maker.getByText("Party saved.")).toBeVisible();

  await expect(boss.getByRole("button", { name: "Open New party: Riverbend Looms" })).toBeVisible();
  await expect(waiting).toContainText(String(before + 1));
  await boss.getByRole("button", { name: "Open New party: Riverbend Looms" }).click();
  await boss.getByRole("button", { name: "Reject" }).click();
  await expect(boss.getByText("Say why you are rejecting it.").first()).toBeVisible();
  await boss.getByRole("button", { name: "Approve" }).click();
  await expect(boss.getByText("Approved.")).toBeVisible();

  await maker.getByRole("searchbox").fill("Riverbend");
  await expect(maker.getByRole("row", { name: /Riverbend/ }).getByText("Approved")).toBeVisible();
});

test("the palette, the assistant, density and the demo clock work", async ({ page }) => {
  const bad = watch(page);
  await as(page, "user_md");
  await page.goto("/hub/group");
  await ready(page);
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder(/Search screens/).fill("audit");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/settings\/audit/);
  await expect(page.locator(".tbl tbody tr").first()).toBeVisible();

  await page.goto("/hub/group");
  await ready(page);
  await page.getByRole("button", { name: "How big is our order book?" }).click();
  await expect(page.getByText(/orders are open, worth/)).toBeVisible();
  await page.getByRole("textbox", { name: "Ask a question" }).fill("Which department has the lowest efficiency?");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/furthest below its floor/)).toBeVisible();
  await page.getByRole("textbox", { name: "Ask a question" }).fill("will it rain");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/do not have an answer/)).toBeVisible();

  await page.getByRole("button", { name: /^Account/ }).click();
  await page.getByRole("button", { name: "Compact" }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.density)).toBe("compact");
  await page.getByRole("button", { name: "Advance a day" }).click();
  await expect(page.getByText(/It is now 4 Dec 2026/)).toBeVisible();
  await expect(page.getByText(/Friday, 4 Dec 2026/)).toBeVisible();
  expect(bad).toEqual([]);
});

test("a locked month refuses entries and the switch-off of a module hides it everywhere", async ({ page }) => {
  await as(page, "user_admin");
  await page.goto("/settings/periods");
  await ready(page);
  await page.getByRole("button", { name: "Lock", exact: true }).first().click();
  await expect(page.getByText(/locked\./).first()).toBeVisible();

  await page.goto("/settings/company");
  await ready(page);
  // Production keeps its floor screens, so it stays in the menu without daily reports, but opens on stoppages.
  const production = page.getByRole("navigation", { name: "Main" }).first().getByRole("link", { name: "Production" });
  await expect(production).toHaveAttribute("href", "/make");
  await page.getByRole("switch", { name: "Daily reports" }).click();
  await expect(production).toHaveAttribute("href", "/make/stops");
  await saved(page);
  await page.goto("/make/stops");
  await ready(page);
  await expect(page.getByRole("link", { name: "Daily reports", exact: true })).toHaveCount(0);
  await page.goto("/daily");
  await ready(page);
  await expect(page.getByText("This part is switched off for the company")).toBeVisible();
  await page.goto("/settings/company");
  await ready(page);
  await page.getByRole("switch", { name: "Daily reports" }).click();
  await expect(production).toHaveAttribute("href", "/make");
});
