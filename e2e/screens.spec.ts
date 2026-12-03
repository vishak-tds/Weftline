import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { BUILT_MILESTONE, MODULES } from "../src/config/modules";
import { SCREENS } from "../src/config/screens";
import { buildWorld } from "../src/seed/world";
import { can } from "../src/domain/core";
import { USERS, as, ready, watch } from "./helpers";

const built = new Set<string>(MODULES.filter((m) => m.milestone <= BUILT_MILESTONE).map((m) => m.id));
const screens = SCREENS.filter((s) => built.has(s.module));
const world = buildWorld();

for (const user of USERS) {
  test(`every screen opens as ${user}`, async ({ page }) => {
    const bad = watch(page);
    await as(page, user);
    for (const s of screens) {
      await page.goto(s.path);
      await ready(page);
      await expect(page, s.path).toHaveTitle(/^.+ · /);
      const allowed = can(world, user, s.module, s.action ?? "view");
      const refused = page.getByText("Your role does not include this screen");
      if (allowed) await expect(refused, `${s.path} should be open`).toHaveCount(0);
      else await expect(refused, `${s.path} should be refused`).toHaveCount(1);
      expect(await page.locator("body").innerText(), s.path).not.toMatch(/\bNaN\b|undefined|\[object/);
    }
    expect(bad).toEqual([]);
  });
}

for (const width of [390, 768, 1280]) {
  test(`nothing is wider than a ${width}px screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await as(page, "user_admin");
    for (const s of screens) {
      await page.goto(s.path);
      await ready(page);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, s.path).toBeLessThanOrEqual(0);
    }
  });
}

test("accessibility rules hold on every screen", async ({ page }) => {
  await as(page, "user_admin");
  const found: string[] = [];
  for (const s of screens) {
    await page.goto(s.path);
    await ready(page);
    const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    for (const v of res.violations) found.push(`${s.path} ${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")} ${v.nodes[0]?.failureSummary?.split("\n").slice(1, 2).join("") ?? ""}`);
  }
  expect(found).toEqual([]);
});

for (const s of screens) {
  test(`every enabled button on ${s.path} does something`, async ({ page }) => {
    test.setTimeout(600_000);
    await as(page, "user_admin");
    const dead: string[] = [];
    await page.goto(s.path);
    await ready(page);
    const labels = await page.evaluate(() => {
      const seen = new Map<string, number>();
      const out: { i: number; name: string }[] = [];
      [...document.querySelectorAll<HTMLElement>("#main button, header button")].forEach((b, i) => {
        if ((b as HTMLButtonElement).disabled || b.offsetParent === null) return;
        const name = (b.getAttribute("aria-label") ?? b.innerText).trim().replace(/\s+/g, " ");
        // Rows open the same way, so two of each kind are enough.
        const kind = name.startsWith("Open ") ? "Open" : name.startsWith("Edit ") ? "Edit" : name;
        const n = (seen.get(kind) ?? 0) + 1;
        seen.set(kind, n);
        if (n <= 2 && !["Reset the demo"].includes(name)) out.push({ i, name });
      });
      return out;
    });
    for (const { i, name } of labels) {
      const pressedAlready = await page.evaluate((k) => {
        const b = document.querySelectorAll<HTMLElement>("#main button, header button")[k];
        return b?.getAttribute("aria-current") === "true" || (b?.getAttribute("aria-pressed") === "true" && b.closest(".seg, .sky") !== null);
      }, i);
      if (pressedAlready) continue; // the choice already made
      const state = () =>
        page.evaluate(() => {
          const boxes = [...document.querySelectorAll<HTMLInputElement>("input")].map((x) => `${x.checked}${x.value}`).join("|");
          return `${location.href}#${document.body.innerHTML.length}#${document.querySelectorAll("[aria-pressed=true],[data-state=checked],[data-state=open]").length}#${document.body.innerText}#${boxes}`;
        });
      const before = await state();
      let downloaded = false;
      page.once("download", () => (downloaded = true));
      await page.evaluate((k) => (document.querySelectorAll<HTMLElement>("#main button, header button")[k] as HTMLElement).click(), i);
      await page.waitForTimeout(220);
      if (!downloaded && (await state()) === before) dead.push(name);
      await page.goto(s.path);
      await ready(page);
    }
    expect(dead).toEqual([]);
    expect(labels.length).toBeGreaterThan(0);
  });
}
