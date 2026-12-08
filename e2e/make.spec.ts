import { expect, test } from "@playwright/test";
import { traceGraph } from "../src/domain/inventory/packages";
import { as, become, pick, ready, saved, watch } from "./helpers";
import { world } from "./pages";

test("the knitting floor on a phone: clock out, take rolls off, start a machine, report a breakdown", async ({ page }) => {
  test.setTimeout(240_000);
  const bad = watch(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await as(page, "user_floor_knt");

  // Clocked in at the gate this morning; clocking out asks where the phone is.
  await page.goto("/floor/clock");
  await ready(page);
  await expect(page.getByText("Clocked in", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clock out" }).click();
  await expect(page.getByText("Your place is not known. Say why.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "At the gate, demo" }).click();
  await expect(page.getByText("Inside the gate")).toBeVisible();
  await page.getByRole("button", { name: "Clock out" }).click();
  await expect(page.getByText("Clocked out.").first()).toBeVisible();
  await expect(page.getByText("Not clocked in")).toBeVisible();

  // One roll off each machine on a programme.
  await saved(page);
  await page.goto("/floor/production");
  await ready(page);
  await pick(page, "Programme", "KP");
  await page.getByRole("button", { name: "One roll on each machine" }).click();
  await page.getByRole("button", { name: "Post rolls" }).click();
  await expect(page.getByText("Rolls posted.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Enter more" }).or(page.getByRole("link", { name: "Enter more" }))).toBeVisible();

  // KM-05 stood for a needle change; it runs again.
  await saved(page);
  await page.goto("/floor/stop");
  await ready(page);
  await page.getByPlaceholder("Machine number").fill("KM-05");
  await page.getByRole("button", { name: /^KM-05/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Running again" }).click();
  await expect(page.getByText("The machine is running again.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^KM-05.*Running/ })).toBeVisible();

  // A breakdown reaches maintenance.
  await saved(page);
  await page.goto("/floor/breakdown");
  await ready(page);
  await pick(page, "Machine", "KM-11");
  await page.getByRole("textbox", { name: /^What happened/ }).fill("Feeder belt slipping, fabric marked");
  await page.getByRole("button", { name: "Report breakdown" }).click();
  await expect(page.getByText("Breakdown reported. Maintenance has been told.").first()).toBeVisible();

  // Maintenance takes it up and closes it from the desk.
  await become(page, "user_maint");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/make/breakdowns");
  await ready(page);
  await page.getByRole("button", { name: /^Open BD\// }).first().click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Feeder belt slipping, fabric marked", { exact: true })).toBeVisible();
  await drawer.getByRole("button", { name: "Take it up" }).click();
  await expect(page.getByText(/taken up\./)).toBeVisible();
  await drawer.getByRole("button", { name: "Close", exact: true }).last().click();
  await drawer.getByRole("textbox", { name: /^What was done/ }).fill("Belt tensioned, two feeders reset");
  await drawer.getByRole("textbox", { name: /^Minutes the machine stood/ }).fill("35");
  await drawer.getByRole("button", { name: "Close breakdown" }).click();
  await expect(page.getByText(/closed\./)).toBeVisible();
  expect(bad).toEqual([]);
});

test("a roll from the loom is inspected and traces back to its bales", async ({ page }) => {
  test.setTimeout(240_000);
  const bad = watch(page);
  await as(page, "user_floor_wvg2");

  // The grey inspector checks the oldest waiting roll.
  await page.goto("/weaving/inspection");
  await ready(page);
  const first = page.getByRole("button", { name: /^Open / }).first();
  const code = ((await first.getAttribute("aria-label")) ?? "").replace(/^Open /, "");
  await first.click();
  const drawer = page.getByRole("dialog", { name: "Inspect roll" });
  await expect(drawer.getByText(code).first()).toBeVisible();
  await drawer.getByRole("button", { name: /^Save/ }).last().click();
  await expect(page.getByText(`${code} checked.`)).toBeVisible();

  // An inspected roll from the seed leads back through beam and cones to cotton bales.
  const kinds = (pkgId: string) => new Set(traceGraph(world, pkgId).pkgs.map((k) => k.kind));
  const inspected = world.all("inspections").find((i) => i.dept === "weaving" && kinds(i.pkgId).has("bale"));
  expect(inspected, "an inspected roll woven from the group's own yarn").toBeDefined();
  const roll = world.get("pkgs", inspected!.pkgId)!;
  expect(kinds(roll.id).has("beam")).toBe(true);
  await page.goto(`/stock/trace?code=${encodeURIComponent(roll.code)}`);
  await ready(page);
  await expect(page.getByText(roll.code).first()).toBeVisible();
  for (const kind of [/bale/i, /beam/i]) await expect(page.getByText(kind).first()).toBeVisible();
  expect(bad).toEqual([]);
});

test("yesterday's missing knitting report is filled from the floor", async ({ page }) => {
  test.setTimeout(180_000);
  const bad = watch(page);
  await as(page, "user_knit");
  await page.goto("/hub/knitting");
  await ready(page);
  await expect(page.getByText("Knitting report missing").first()).toBeVisible();

  await page.goto("/daily/new?dept=knitting");
  await ready(page);
  await expect(page.getByRole("combobox", { name: /^Shift/ })).toHaveValue("C");
  await expect(page.getByText(/The floor entered \d+ roll entries/)).toBeVisible();
  await page.getByRole("button", { name: "Fill from the floor" }).click();
  await expect(page.getByRole("textbox", { name: /^Output/ })).not.toHaveValue("");
  await page.getByRole("button", { name: "Save report" }).click();
  await expect(page.getByText("Report saved.")).toBeVisible();

  await saved(page);
  await page.goto("/hub/knitting");
  await ready(page);
  await expect(page.getByText("Knitting report missing")).toHaveCount(0);
  expect(bad).toEqual([]);
});

test("the production overview, assistant and order agree on the floor", async ({ page }) => {
  test.setTimeout(180_000);
  const bad = watch(page);
  await as(page, "user_md");
  await page.goto("/make");
  await ready(page);
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await expect(page.getByText(/broken down/).first()).toBeVisible();
  await page.getByRole("link", { name: /broken down/ }).first().click();
  await expect(page).toHaveURL(/\/make\/breakdowns\?id=/);
  await expect(page.getByRole("dialog")).toBeVisible();

  const order = world.all("knitRuns").find((x) => x.orderId)!.orderId;
  await page.goto(`/orders/book/${order}`);
  await ready(page);
  await expect(page.getByRole("heading", { name: "On the floor" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Knit programmes for this order" })).toBeVisible();
  expect(bad).toEqual([]);
});
