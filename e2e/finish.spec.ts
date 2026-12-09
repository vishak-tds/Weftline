import { expect, test } from "@playwright/test";
import { reservedAt } from "../src/domain/inventory/queries";
import { coloured, nextStep, shadePassed, standardOf } from "../src/domain/processing/commands";
import { as, pick, ready, saved, watch } from "./helpers";
import { world } from "./pages";

const proc = (id: string) => world.get("processes", id)!;
/** A dyed batch waiting for its wash-off, with the shade not yet read. */
const washing = world.all("procBatches").find((b) => b.status === "running" && coloured(world, b) && !shadePassed(b) && proc(nextStep(world, b) ?? "")?.code === "WASH")!;
const waiting = world.all("pkgs").find((k) => k.kind === "roll" && k.status === "open" && k.locationId === "loc_prc_qc" && k.attrs.grade === undefined)!;
const sky = world.all("pkgs").find((k) => k.kind === "carton" && k.attrs.shade === "SH-301")!;
/** Finished cloth in the process house store, all of it kept for an order. */
const kept = world.all("stockBals").find((x) => x.locationId === "loc_prc_fin" && x.qty > 0 && world.all("pkgs").some((k) => k.lotId === x.lotId && k.locationId === x.locationId && k.status === "open") && reservedAt(world, x.itemId, { lotId: x.lotId, locationId: x.locationId }) === x.qty)!;

test("a dyed batch is washed, passes its shade check and goes to the stenter; a finished roll is inspected", async ({ page }) => {
  test.setTimeout(240_000);
  const bad = watch(page);
  expect(washing, "a batch waiting for its wash-off").toBeDefined();
  await as(page, "user_process");
  await page.goto(`/processing/batches?id=${washing.id}`);
  await ready(page);
  const drawer = page.getByRole("dialog");
  const wash = proc(nextStep(world, washing)!).name;
  await drawer.getByRole("button", { name: `${wash} done` }).click();
  await drawer.getByRole("button", { name: `Record ${wash.toLowerCase()}` }).click();
  await expect(page.getByText(`${wash} done.`).first()).toBeVisible();

  // The stenter waits for the shade; the lab reads it on the standard.
  await expect(drawer.getByRole("button", { name: /^Stenter.* done$/ })).toHaveCount(0);
  await drawer.getByRole("button", { name: "Shade check" }).click();
  const [L, a, b] = standardOf(world, washing)!;
  for (const [label, v] of [["L*", L], ["a*", a], ["b*", b]] as const) await drawer.getByRole("textbox", { name: new RegExp(`^${label.replace("*", "\\*")}`) }).fill((v / 100).toFixed(2));
  await drawer.getByRole("button", { name: "Save shade check" }).click();
  await expect(page.getByText("Shade passed.").first()).toBeVisible();
  await drawer.getByRole("button", { name: /^Stenter.* done$/ }).click();
  await drawer.getByRole("button", { name: /^Record stenter/ }).click();
  await expect(drawer.getByRole("list", { name: "Progress" }).getByRole("listitem").filter({ hasText: /Stentering.*\d{2}:\d{2}/ })).toBeVisible();

  // Finished cloth waiting at inspection is graded and goes to the finished store.
  await saved(page);
  await page.goto(`/processing/inspection?roll=${waiting.id}`);
  await ready(page);
  const look = page.getByRole("dialog", { name: "Inspect roll" });
  await expect(look.getByText(waiting.code).first()).toBeVisible();
  await look.getByRole("button", { name: /^Save/ }).last().click();
  await expect(page.getByText(`${waiting.code} checked.`)).toBeVisible();
  expect(bad).toEqual([]);
});

test("a sky carton traces back to its dye batch and the grey rolls from the weaving shed", async ({ page }) => {
  test.setTimeout(120_000);
  const bad = watch(page);
  await as(page, "user_stores");
  await page.goto(`/stock/trace?code=${sky.code}`);
  await ready(page);
  await expect(page.getByText(sky.code).first()).toBeVisible();
  for (const stage of [/Cut bundles/, /Finished rolls/, /Dye batches/, /Grey rolls/, /Beams/]) await expect(page.getByText(stage).first()).toBeVisible();
  expect(bad).toEqual([]);
});

test("navy cloth is laid, cut, sewn, checked and packed into cartons", async ({ page }) => {
  test.setTimeout(300_000);
  const bad = watch(page);
  await as(page, "user_garment");
  await page.goto("/garments/cutting?new=1");
  await ready(page);
  await pick(page, "Order", "BW-27-10442");
  await pick(page, "Colour", "SH-322");
  await pick(page, "Shade band", "No band recorded");
  await page.getByRole("textbox", { name: /^Plies/ }).fill("30");
  await page.getByRole("button", { name: "Take enough rolls" }).click();
  await page.getByRole("button", { name: "Plan lay" }).click();
  await expect(page.getByText("Lay planned.").first()).toBeVisible();
  const lay = page.getByRole("dialog");
  await lay.getByRole("button", { name: "Cut", exact: true }).click();
  await lay.getByRole("button", { name: /^Cut [\d,]+ pieces$/ }).click();
  await expect(page.getByText(/cut into bundles\./).first()).toBeVisible();

  // Two bundles to line 1, and two off it.
  await saved(page);
  await page.goto("/garments/bundles");
  await ready(page);
  await pick(page, "Order", "BW-27-10442");
  const column = (name: string) => page.getByRole("region", { name, exact: true });
  for (const n of [0, 1]) await column("Cut, waiting").getByRole("checkbox").nth(n).check();
  await pick(page, "Line", "LN-01");
  await page.getByRole("button", { name: "Give to line" }).click();
  await expect(page.getByText("2 bundles given to the line.").first()).toBeVisible();
  for (const n of [0, 1]) await column("On the line").getByRole("checkbox").nth(n).check();
  await page.getByRole("button", { name: "Off the line, sewn" }).click();
  await expect(page.getByText("2 bundles off the line.").first()).toBeVisible();

  await saved(page);
  await page.goto("/garments/checking");
  await ready(page);
  await page.getByRole("button", { name: "Choose all" }).click();
  await page.getByRole("button", { name: /^Checked \d+ bundles?$/ }).click();
  await expect(page.getByText(/\d+ bundles? checked\./).first()).toBeVisible();

  await saved(page);
  await page.goto("/garments/packing");
  await ready(page);
  await pick(page, "Order", "BW-27-10442");
  await page.getByRole("button", { name: /^Pack [1-9]\d* cartons$/ }).click();
  await expect(page.getByText(/\d+ cartons packed\./).first()).toBeVisible();
  expect(bad).toEqual([]);
});

test("quality holds a roll kept for an order, and releases it back to the order", async ({ page }) => {
  test.setTimeout(180_000);
  const bad = watch(page);
  await as(page, "user_quality");
  await page.goto("/quality/holds?new=1");
  await ready(page);
  const lot = world.get("lots", kept.lotId)!.code;
  await page.getByRole("button", { name: /^What to hold/ }).click();
  await page.getByPlaceholder("Type to search").fill(lot);
  await page.getByRole("option", { name: new RegExp(`${lot}.*${world.get("locations", "loc_prc_fin")!.name}`) }).first().click();
  const form = page.getByRole("dialog");
  await form.getByRole("checkbox").first().check();
  await form.getByRole("textbox", { name: /^Why it is held/ }).fill("Shade bars seen on the cutting table");
  await form.getByRole("button", { name: "Hold", exact: true }).click();
  await expect(page.getByText("Moved to the hold store.").first()).toBeVisible();
  const held = page.getByRole("dialog");
  await expect(held.getByText("Shade bars seen on the cutting table")).toBeVisible();
  await expect(held.getByText(/Given back if released\./)).toBeVisible();

  await held.getByRole("button", { name: "Decide" }).click();
  await held.getByRole("textbox", { name: /^Decision/ }).fill("Bars within the buyer's limit on a second look");
  await held.getByRole("button", { name: "Release", exact: true }).click();
  await expect(page.getByText("Released to stock.").first()).toBeVisible();
  await expect(held.getByText(/Given back\./)).toBeVisible();
  expect(bad).toEqual([]);
});
