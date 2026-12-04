import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { can } from "../src/domain/core";
import { USERS, as, ready, watch } from "./helpers";
import { details, maker, screens, world } from "./pages";

/** Every screen by its address, with someone whose role may act on it. */
const everywhere = [...screens.map((s) => ({ path: s.path, module: s.module, user: maker(s.module) })), ...details.map((d) => ({ path: d.path, module: d.module, user: d.user ?? maker(d.module) }))];
const people = [...new Set(everywhere.map((p) => p.user))];

/** A screen is settled when its heading, and the drawer it asks for, are on show. */
async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await ready(page);
  await page.evaluate(() => document.fonts.ready);
}

for (const user of USERS) {
  test(`every screen opens as ${user}`, async ({ page }) => {
    test.setTimeout(600_000);
    const bad = watch(page);
    await as(page, user);
    for (const s of [...screens.map((x) => ({ path: x.path, module: x.module, action: x.action ?? ("view" as const) })), ...details.map((x) => ({ path: x.path, module: x.module, action: undefined }))]) {
      await open(page, s.path);
      await expect(page, s.path).toHaveTitle(/^.+ · /);
      const refused = page.getByText("Your role does not include this screen");
      const allowed = s.action ? can(world, user, s.module, s.action) : undefined;
      if (allowed) await expect(refused, `${s.path} should be open`).toHaveCount(0);
      else if (allowed === false) await expect(refused, `${s.path} should be refused`).toHaveCount(1);
      else if (!can(world, user, s.module, "view")) await expect(refused, `${s.path} should be refused`).toHaveCount(1);
      expect(await page.locator("body").innerText(), s.path).not.toMatch(/\bNaN\b|undefined|\[object|Invalid/);
    }
    expect(bad).toEqual([]);
  });
}

for (const width of [390, 768, 1280])
  for (const user of people)
    test(`nothing is wider than a ${width}px screen, as ${user}`, async ({ page }) => {
      test.setTimeout(600_000);
      await page.setViewportSize({ width, height: 844 });
      await as(page, user);
      const wide: string[] = [];
      for (const s of everywhere.filter((p) => p.user === user)) {
        await open(page, s.path);
        const over = await page.evaluate(() => {
          const boxes = [document.documentElement, ...document.querySelectorAll<HTMLElement>("[role=dialog]")];
          return Math.max(...boxes.map((b) => b.scrollWidth - (b === document.documentElement ? window.innerWidth : b.clientWidth)));
        });
        if (over > 0) wide.push(`${s.path} by ${over}px`);
      }
      expect(wide).toEqual([]);
    });

for (const user of people)
  test(`accessibility rules hold on every screen, as ${user}`, async ({ page }) => {
    test.setTimeout(600_000);
    await as(page, user);
    const found: string[] = [];
    for (const s of everywhere.filter((p) => p.user === user)) {
      await open(page, s.path);
      const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      for (const v of res.violations) found.push(`${s.path} ${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")} ${v.nodes[0]?.failureSummary?.split("\n").slice(1, 2).join("") ?? ""}`);
    }
    expect(found).toEqual([]);
  });

for (const s of everywhere)
  test(`every enabled button on ${s.path} does something, as ${s.user}`, async ({ browser }) => {
    test.setTimeout(900_000);
    const dead: string[] = [];
    let tried = 0;
    // A drawer covers the screen under it, so only its own buttons can be pressed.
    const buttons = `(() => { const box = document.querySelector("[role=dialog]"); return [...document.querySelectorAll(box ? "[role=dialog] button" : "#main button, header button")]; })()`;
    const start = async () => {
      const ctx = await browser.newContext({ acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"] });
      const page = await ctx.newPage();
      await as(page, s.user);
      await open(page, s.path);
      return { ctx, page };
    };
    const first = await start();
    const labels = (await first.page.evaluate(`(() => {
      const seen = new Map();
      const out = [];
      ${buttons}.forEach((b, i) => {
        if (b.disabled || b.offsetParent === null) return;
        const name = (b.getAttribute("aria-label") ?? b.innerText).trim().replace(/\\s+/g, " ");
        // Rows and cells of one kind work the same way, so two of each are enough.
        const kind = name.replace(/\\d+/g, "#").replace(/^(Open|Edit|Remove|Show|Trace) .*/, "$1");
        const n = (seen.get(kind) ?? 0) + 1;
        seen.set(kind, n);
        if (n <= 2 && name !== "Reset the demo") out.push({ i, name });
      });
      return out;
    })()`)) as { i: number; name: string }[];
    let { ctx, page } = first;
    let used = false;
    for (const { i, name } of labels) {
      if (used) {
        await ctx.close();
        ({ ctx, page } = await start());
      }
      const chosen = await page.evaluate(`(() => { const b = ${buttons}[${i}]; return !b || b.getAttribute("aria-current") === "true" || (b.getAttribute("aria-pressed") === "true" && b.closest(".seg, .sky") !== null); })()`);
      if (chosen) {
        used = false;
        continue; // the choice already made
      }
      used = true;
      tried++;
      const state = () =>
        page.evaluate(() => {
          const boxes = [...document.querySelectorAll<HTMLInputElement>("input, textarea, select")].map((x) => `${x.checked}${x.value}`).join("|");
          const ink = [...document.querySelectorAll("canvas")].map((c) => c.toDataURL().length).join("|");
          return `${location.href}#${document.body.innerHTML.length}#${document.querySelectorAll("[aria-pressed=true],[data-state=checked],[data-state=open]").length}#${document.body.innerText}#${boxes}#${ink}#${scrollY}#${document.activeElement?.id ?? ""}`;
        });
      const before = await state();
      let acted = false;
      const yes = () => (acted = true);
      page.on("download", yes);
      page.on("filechooser", yes);
      page.on("popup", yes);
      await page.evaluate(`${buttons}[${i}].click()`);
      for (let n = 0; n < 24 && !acted; n++) {
        await page.waitForTimeout(125);
        if ((await state().catch(() => "moved on")) !== before) acted = true;
      }
      if (!acted) dead.push(name);
    }
    await ctx.close();
    expect(dead).toEqual([]);
    expect(tried).toBeGreaterThan(0);
  });
