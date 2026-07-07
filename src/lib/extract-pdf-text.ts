// Client-only PDF text extraction using pdfjs-dist.
import * as pdfjs from "pdfjs-dist";
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

export async function extractPdfText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: buf }).promise;
  let out = "";
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const strings = content.items.map((it) => ("str" in it ? it.str : "")).join(" ");
    out += strings + "\n";
  }
  return out;
}

// Try to isolate just the References / Bibliography section from a full report.
export function extractReferencesSection(text: string): string {
  const re = /\b(references|bibliography|works cited)\b/gi;
  const matches = [...text.matchAll(re)];
  if (matches.length === 0) return text;
  const last = matches[matches.length - 1];
  return text.slice((last.index ?? 0) + last[0].length).trim();
}
