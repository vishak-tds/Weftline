/** A leading = + - or @ would run as a formula in a spreadsheet, so text that starts with one is quoted. */
export function csvCell(v: string | number): string {
  if (typeof v === "number") return String(v);
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export const toCsv = (head: string[], rows: (string | number)[][]): string => [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");

export function download(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
/** The mark at the start tells Excel the file is UTF-8, so ₹ survives. */
export const downloadCsv = (name: string, head: string[], rows: (string | number)[][]): void => download(`${name}.csv`, `﻿${toCsv(head, rows)}`, "text/csv;charset=utf-8");
