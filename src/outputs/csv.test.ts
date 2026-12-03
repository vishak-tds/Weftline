import { expect, it } from "vitest";
import { toCsv } from "./csv";

it("quotes, escapes and disarms formulas", () => {
  expect(toCsv(["a", "b"], [["x,y", 'say "hi"'], ["=1+1", -5], ["@cmd", "ok"]])).toBe('a,b\r\n"x,y","say ""hi"""\r\n\'=1+1,-5\r\n\'@cmd,ok');
});
