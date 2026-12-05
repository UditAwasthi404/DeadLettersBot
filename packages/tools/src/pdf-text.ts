/**
 * PDF text, including FlateDecode streams.
 * Uses pdfjs-dist 4.10.38 (Apache-2.0). The package is not vendored; see THIRD_PARTY_NOTICES.md.
 */

import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readPdfLiterals } from "./agent-harness.ts";

const require = createRequire(import.meta.url);
let workerReady = false;

function ensureWorker(): void {
  if (workerReady) return;
  const worker = require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");
  GlobalWorkerOptions.workerSrc = pathToFileURL(worker).href;
  workerReady = true;
}

/** Read a PDF's text. Compressed streams go through pdf.js; literals are the fallback. */
export async function extractPdfText(bytes: Uint8Array | Buffer): Promise<string> {
  const data = new Uint8Array(bytes.byteLength);
  data.set(bytes);
  try {
    ensureWorker();
    const doc = await getDocument({ data, verbosity: 0 }).promise;
    const parts: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const line = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (line) parts.push(line);
    }
    await doc.destroy();
    const text = parts.join("\n").trim();
    if (text) return text;
  } catch {
    // Fall through to the literal scan when the file is not a PDF pdf.js can open.
  }
  return readPdfLiterals(data);
}
