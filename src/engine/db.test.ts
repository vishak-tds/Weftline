import { describe, expect, it } from "vitest";
import { Db, must } from "./db";

interface Cat {
  id: string;
  colour: string;
  age: number;
}
const make = () => new Db<{ cats: Cat }>({ cats: { indexes: { colour: (c) => c.colour } } });

describe("db", () => {
  it("applies a transaction as a whole", () => {
    const db = make();
    db.tx((tx) => {
      tx.insert("cats", { id: "a", colour: "grey", age: 1 });
      tx.insert("cats", { id: "b", colour: "grey", age: 2 });
    });
    expect(db.by("cats", "colour", "grey")).toHaveLength(2);
  });

  it("changes nothing when a step throws", () => {
    const db = make();
    expect(() =>
      db.tx((tx) => {
        tx.insert("cats", { id: "a", colour: "grey", age: 1 });
        throw new Error("no");
      }),
    ).toThrow("no");
    expect(db.all("cats")).toHaveLength(0);
    db.tx((tx) => tx.insert("cats", { id: "c", colour: "red", age: 1 }));
    expect(db.all("cats")).toHaveLength(1);
  });

  it("reads its own writes through every path", () => {
    const db = make();
    db.tx((tx) => tx.insert("cats", { id: "a", colour: "grey", age: 1 }));
    db.tx((tx) => {
      tx.update("cats", "a", { colour: "red" });
      tx.insert("cats", { id: "b", colour: "red", age: 3 });
      expect(tx.by("cats", "colour", "grey")).toHaveLength(0);
      expect(tx.by("cats", "colour", "red")).toHaveLength(2);
      expect(tx.all("cats")).toHaveLength(2);
      tx.remove("cats", "b");
      expect(tx.get("cats", "b")).toBeUndefined();
    });
    expect(db.by("cats", "colour", "red").map((c) => c.id)).toEqual(["a"]);
    expect(db.by("cats", "colour", "grey")).toHaveLength(0);
  });

  it("refuses duplicates and missing rows", () => {
    const db = make();
    db.tx((tx) => tx.insert("cats", { id: "a", colour: "grey", age: 1 }));
    expect(() => db.tx((tx) => tx.insert("cats", { id: "a", colour: "x", age: 1 }))).toThrow("already exists");
    expect(() => must<{ cats: Cat }, "cats">(db, "cats", "zz")).toThrow("not found");
  });

  it("tells listeners what changed", () => {
    const db = make();
    const seen: string[] = [];
    db.subscribe((ch, local) => seen.push(`${ch.map((c) => c.id).join()}:${local}`));
    db.tx((tx) => tx.insert("cats", { id: "a", colour: "grey", age: 1 }));
    db.apply([{ table: "cats", id: "b", row: { id: "b" } }], false);
    expect(seen).toEqual(["a:true", "b:false"]);
  });
});
