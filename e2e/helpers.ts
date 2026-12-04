import { expect, type Page } from "@playwright/test";

export const USERS = ["user_md", "user_admin", "user_cfo", "user_merch", "user_purchase", "user_stores", "user_spin", "user_weave", "user_knit", "user_process", "user_garment", "user_quality", "user_hr", "user_maint"];

/** Signs in without the sign-in screen, the way a returning visitor would be. */
export async function as(page: Page, userId: string): Promise<void> {
  await page.addInitScript((id) => {
    if (!sessionStorage.getItem("e2e")) {
      localStorage.setItem("weftline.session", JSON.stringify({ userId: id, density: "comfortable" }));
      sessionStorage.setItem("e2e", "1");
    }
  }, userId);
}

/** Collects anything that should never appear in the console. */
export function watch(page: Page): string[] {
  const bad: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") bad.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => bad.push(`pageerror: ${e.message}`));
  return bad;
}

export async function ready(page: Page): Promise<void> {
  await expect(page.locator("main h1, header h1").first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(120);
}

/** Changes who is signed in; the next page opens as that person. Their data stays. */
export async function become(page: Page, userId: string): Promise<void> {
  await page.waitForTimeout(400); // let the last change reach the browser's store
  await page.evaluate((id) => localStorage.setItem("weftline.session", JSON.stringify({ userId: id, density: "comfortable" })), userId);
}

/** Chooses from one of the searchable lists by its label and a few letters. */
export async function pick(page: Page, label: string, find: string): Promise<void> {
  await page.getByRole("button", { name: new RegExp(`^${label}(:|$| [*]$)`) }).first().click();
  await page.getByPlaceholder("Type to search").fill(find);
  await page.getByRole("option", { name: new RegExp(find, "i") }).first().click();
}
