const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(`${ONES[Math.floor(n / 100)]} hundred`);
  const r = n % 100;
  if (r >= 20) parts.push(TENS[Math.floor(r / 10)]! + (r % 10 ? `-${ONES[r % 10]}` : ""));
  else if (r > 0) parts.push(ONES[r]!);
  return parts.join(" ");
}
/** Whole number in words: lakh and crore for rupees, thousand and million for the rest. */
export function inWords(n: number, indian = true): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Cannot write ${n} in words`);
  if (n === 0) return "zero";
  const steps: [number, string][] = indian
    ? [
        [10_000_000, "crore"],
        [100_000, "lakh"],
        [1000, "thousand"],
      ]
    : [
        [1_000_000_000, "billion"],
        [1_000_000, "million"],
        [1000, "thousand"],
      ];
  const out: string[] = [];
  let left = n;
  for (const [size, name] of steps) {
    const k = Math.floor(left / size);
    if (k > 0) out.push(`${k >= 1000 ? inWords(k, indian) : below1000(k)} ${name}`);
    left %= size;
  }
  if (left > 0) out.push(below1000(left));
  return out.join(" ");
}

const UNITS: Record<string, [string, string]> = { INR: ["rupees", "paise"], USD: ["US dollars", "cents"], EUR: ["euros", "cents"], GBP: ["pounds sterling", "pence"], AED: ["UAE dirhams", "fils"] };
/** "Rupees twelve lakh five thousand and fifty paise only." */
export function amountInWords(minor: number, code: string): string {
  const [whole, part] = UNITS[code] ?? [code, "hundredths"];
  const abs = Math.abs(minor);
  const main = inWords(Math.floor(abs / 100), code === "INR");
  const rest = abs % 100;
  const text = `${minor < 0 ? "minus " : ""}${whole} ${main}${rest ? ` and ${inWords(rest)} ${part}` : ""} only`;
  return text[0]!.toUpperCase() + text.slice(1);
}
