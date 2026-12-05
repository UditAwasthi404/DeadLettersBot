import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { extractPdfText } from "./pdf-text.ts";

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function flatePdf(text: string): Uint8Array {
  const content = new Uint8Array(deflateSync(bytes(`BT /F1 24 Tf 20 100 Td (${text}) Tj ET`)));
  const offsets = [0];
  const chunks: Uint8Array[] = [bytes("%PDF-1.4\n")];
  const obj = (n: number, body: string) => {
    offsets[n] = concat(chunks).length;
    chunks.push(bytes(`${n} 0 obj ${body}\nendobj\n`));
  };
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(
    3,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
  );
  offsets[4] = concat(chunks).length;
  chunks.push(bytes(`4 0 obj << /Length ${content.length} /Filter /FlateDecode >> stream\n`));
  chunks.push(content);
  chunks.push(bytes("\nendstream\nendobj\n"));
  offsets[5] = concat(chunks).length;
  chunks.push(bytes("5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n"));
  const xrefAt = concat(chunks).length;
  let xref = "xref\n0 6\n0000000000 65535 f \n";
  for (let index = 1; index <= 5; index += 1) {
    xref += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  chunks.push(bytes(xref));
  return concat(chunks);
}

describe("pdf text", () => {
  test("reads a FlateDecode stream", async () => {
    const text = await extractPdfText(flatePdf("Hello compressed"));
    expect(text).toContain("Hello compressed");
  });
});
