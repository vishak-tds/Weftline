import { describe, expect, it } from "vitest";
import { buildWorld } from "@/seed/world";
import { inventoryInBooks, stockByStage } from "@/domain/overview";
import { INTENTS, ask } from ".";

const db = buildWorld();
const user = db.get("users", "user_md")!;
const today = db.get("settings", "demo.today")!.value;

describe("assistant", () => {
  it.each(INTENTS.map((i) => [i.id, i.example]))("%s answers its own example", (id, example) => {
    const hit = INTENTS.find((i) => i.words.test(example));
    expect(hit?.id).toBe(id);
    const a = ask(db, user, today, example);
    expect(a.known).toBe(true);
    expect(a.text.length).toBeGreaterThan(10);
    expect(a.text).not.toMatch(/NaN|undefined|Infinity/);
    for (const row of a.rows ?? []) for (const c of row) expect(c).not.toMatch(/NaN|undefined|Infinity/);
  });
  it("says so when it does not know", () => {
    expect(ask(db, user, today, "Will it rain in Paris?").known).toBe(false);
  });
  it("keeps the books from roles that cannot see them", () => {
    const weaver = db.get("users", "user_weave")!;
    expect(ask(db, weaver, today, "What is our cash position?").text).toContain("does not include");
  });
  it("knows what a machine code is doing", () => {
    const a = ask(db, user, today, "Where is KM-20?", `${today}T11:00`);
    expect(a.text).toMatch(/KM-20.*broken down/);
    expect(a.href).toContain("/make/breakdowns?id=");
  });
  it("answers floor questions with the demo clock", () => {
    const a = ask(db, user, today, "Which machines have broken down?", `${today}T11:00`);
    expect(a.rows?.length ?? 0).toBeGreaterThan(0);
    for (const row of a.rows ?? []) expect(row[2]).not.toMatch(/^-/);
  });
  it("finds an item by name", () => {
    const a = ask(db, user, today, "How much 40s combed yarn do we have?");
    expect(a.rows?.length ?? 0).toBeGreaterThan(0);
  });
});

it("stock by stage equals the inventory accounts", () => {
  const total = stockByStage(db, "t_nilvaya").reduce((a, s) => a + s.value, 0);
  expect(total).toBe(inventoryInBooks(db, "t_nilvaya"));
  expect(total).toBeGreaterThan(0);
});
