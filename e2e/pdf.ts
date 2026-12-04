/** All the words in a PDF, read by a different library from the one that wrote it. */
export async function pdfText(data: Uint8Array): Promise<string> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({ data }).promise;
  let text = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const c = await (await pdf.getPage(p)).getTextContent();
    text += " " + c.items.map((i) => ("str" in i ? i.str : "")).join(" ");
  }
  return text.replace(/\s+/g, " ");
}
