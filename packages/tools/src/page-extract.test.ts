import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { buildSnapshot, type AxInput } from "./a11y-snapshot.ts";
import {
  extractStructured,
  heuristicExtractRows,
  normalizeExtractRequest,
  parseExtractJson,
} from "./page-extract.ts";
import { validateListAnswer } from "./validator.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureHtml = readFileSync(join(here, "fixtures/tasks/sponsored-products.html"), "utf8");

let ready = false;
try {
  const path = chromium.executablePath();
  ready = Boolean(path);
} catch {
  ready = false;
}

describe("page extract helpers", () => {
  test("normalizeExtractRequest defaults product fields", () => {
    const req = normalizeExtractRequest({ query: "top 3 earbuds on amazon", maxItems: 3 });
    expect(req?.fields).toEqual(["title", "price", "rating", "link"]);
    expect(req?.maxItems).toBe(3);
  });

  test("heuristic skips sponsored link text", () => {
    const rows = heuristicExtractRows({
      query: "wireless earbuds",
      fields: ["title", "price", "link"],
      maxItems: 3,
      text: "Sponsored Ad\nRealAir Pro Wireless Earbuds ₹2799",
      links: [
        { text: "Sponsored Brand Buds", href: "https://example.com/sp/1" },
        { text: "RealAir Pro Wireless Earbuds", href: "https://example.com/dp/B0REAL01" },
        { text: "SoundNest Lite Earbuds", href: "https://example.com/dp/B0REAL02" },
        { text: "PulseBeat ANC Earbuds", href: "https://example.com/dp/B0REAL03" },
      ],
    });
    expect(rows.length).toBe(3);
    expect(rows.every((row) => !/sponsored/i.test(row.title ?? ""))).toBe(true);
  });

  test("parseExtractJson drops ad rows", () => {
    const rows = parseExtractJson(
      JSON.stringify({
        rows: [
          { title: "Sponsored Deal", price: "₹1", link: "https://x/sp" },
          { title: "RealAir Pro", price: "₹2799", rating: "4.5", link: "https://x/dp/1" },
        ],
      }),
      ["title", "price", "rating", "link"],
      3,
    );
    expect(rows).toEqual([
      { title: "RealAir Pro", price: "₹2799", rating: "4.5", link: "https://x/dp/1" },
    ]);
  });

  test("loud truncation footer when sponsored+organic overflow page 1", () => {
    const sponsored = Array.from({ length: 8 }, (_, i) => `s${i}`);
    const organic = Array.from({ length: 20 }, (_, i) => `o${i}`);
    const children = [...sponsored, ...organic];
    const nodes: AxInput[] = [
      {
        id: "root",
        role: "RootWebArea",
        name: "Results",
        value: "",
        states: [],
        childIds: ["main"],
      },
      {
        id: "main",
        role: "main",
        name: "",
        value: "",
        states: [],
        childIds: children,
      },
      ...sponsored.map((id, i) => ({
        id,
        role: "link",
        name: `Sponsored Buds ${i + 1}`,
        value: "",
        states: [],
        childIds: [] as string[],
        backendNodeId: i + 1,
      })),
      ...organic.map((id, i) => ({
        id,
        role: "link",
        name: `RealAir Product ${i + 1} wireless earbuds`,
        value: "",
        states: [],
        childIds: [] as string[],
        backendNodeId: i + 100,
      })),
    ];
    const first = buildSnapshot(nodes, { snapshotId: "sfix", page: 1, tokenBudget: 180 });
    expect(first.truncated).toBe(true);
    expect(first.outline).toMatch(/PAGE 1\/\d+, more content below/);
    expect(first.outline).toMatch(/call snapshot with page=2 or scroll/);
  });
});

describe("list answer validator honesty", () => {
  test('rejects "full list on the site" with no rows', () => {
    const result = validateListAnswer({
      userPrompt: "find me 10 NestJS internships",
      answer: "Found 100 listings for node.js on Indeed. The full list is on the site.",
    });
    expect(result.verdict).toBe("NOT_DONE");
    expect(result.tickChecklist).toBe(false);
  });

  test("accepts a markdown table with enough rows", () => {
    const rows = Array.from(
      { length: 10 },
      (_, i) => `| NestJS Intern ${i + 1} | Acme | https://x/${i} |`,
    ).join("\n");
    const result = validateListAnswer({
      userPrompt: "find me 10 NestJS internships",
      answer: `| title | company | link |\n|---|---|---|\n${rows}`,
    });
    expect(result.verdict).toBe("DONE");
  });
});

describe.skipIf(!ready)("sponsored products fixture extract", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  test("returns 3 real non-sponsored products with price and rating", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(fixtureHtml);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const page = await browser.newPage();
    try {
      await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: "domcontentloaded" });
      const extracted = await extractStructured(page, {
        query: "top 3 wireless earbuds",
        fields: ["title", "price", "rating", "link"],
        maxItems: 3,
      });
      expect(extracted.count).toBeGreaterThanOrEqual(3);
      const top = extracted.rows.slice(0, 3);
      for (const row of top) {
        expect(row.title).toBeTruthy();
        expect(row.title).not.toMatch(/sponsored/i);
        expect(row.price).toMatch(/₹|\d/);
        expect(row.rating).toMatch(/\d/);
        expect(row.link).toMatch(/\/dp\/B0REAL/);
      }
    } finally {
      await page.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
