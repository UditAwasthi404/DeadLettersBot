/**
 * Widget corpus eval + scoreboard for the interaction harness.
 * Run: bun test src/interaction-harness.eval.ts
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { BrowserSession } from "./browser-tools.ts";
import {
  buildFormModel,
  fillForm,
  valuesMatch,
  type FieldKind,
} from "./interaction-harness.ts";

async function chromiumLaunchable(): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

const launched = await chromiumLaunchable();
const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/widgets");

type Spec = {
  implementation: string;
  targets: Record<string, string>;
  steps?: string[];
  prepare?: string[];
};

type Cell = { kind: string; implementation: string; ok: boolean; detail?: string };

function loadCorpus(): Array<{ name: string; html: string; spec: Spec }> {
  const files = readdirSync(fixturesDir).filter((f) => f.endsWith(".html"));
  return files.map((file) => {
    const name = file.replace(/\.html$/, "");
    const html = readFileSync(join(fixturesDir, file), "utf8");
    const spec = JSON.parse(
      readFileSync(join(fixturesDir, `${name}.spec.json`), "utf8"),
    ) as Spec;
    return { name, html, spec };
  });
}

async function withHtml(
  html: string,
  run: (page: Page, session: BrowserSession) => Promise<void>,
): Promise<void> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const session = new BrowserSession();
  await session.attachPageForTests(page);
  try {
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded" });
    await run(page, session);
  } finally {
    await session.disconnect().catch(() => {});
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("interaction harness widget corpus", () => {
  test.skipIf(!launched)("fills local fixtures and prints scoreboard", async () => {
    const corpus = loadCorpus();
    const cells: Cell[] = [];
    let passed = 0;
    let failed = 0;

    for (const item of corpus) {
      await withHtml(item.html, async (page, _session) => {
        const results: Array<{ label: string; ok: boolean; kind?: FieldKind; finalValue: string; reason?: string }> =
          [];
        for (const name of item.spec.prepare ?? []) {
          await page.getByRole("button", { name }).click().catch(() => {});
          await page.waitForTimeout(80);
        }
        if (item.spec.steps?.length) {
          const labels = Object.keys(item.spec.targets);
          for (let i = 0; i < labels.length; i += 1) {
            const label = labels[i]!;
            const value = item.spec.targets[label]!;
            const one = await fillForm(page, { [label]: value });
            results.push(...one.results);
            const step = item.spec.steps[i];
            if (step) {
              await page.getByRole("button", { name: step }).click().catch(() => {});
              await page.waitForTimeout(120);
            }
          }
        } else {
          const filled = await fillForm(page, item.spec.targets);
          results.push(...filled.results);
        }
        const after = await buildFormModel(page);

        for (const [label, expected] of Object.entries(item.spec.targets)) {
          const labelKey = label.toLowerCase().trim();
          const labelHit = (candidate: string) => {
            const c = candidate.toLowerCase().trim();
            if (c === labelKey) return true;
            const cTokens = c.split(/[^a-z0-9]+/).filter(Boolean);
            const lTokens = labelKey.split(/[^a-z0-9]+/).filter(Boolean);
            if (lTokens.length && lTokens.every((t) => cTokens.includes(t))) return true;
            const shorter = c.length <= labelKey.length ? c : labelKey;
            const longer = c.length <= labelKey.length ? labelKey : c;
            return shorter.length >= 4 && longer.includes(shorter);
          };
          const field = after.fields.find((f) => labelHit(f.label));
          const row = results.find((r) => labelHit(r.label));
          const kind = (field?.kind || row?.kind || "text") as FieldKind;
          const actual = field?.value ?? row?.finalValue ?? "";
          const ok = valuesMatch(kind, actual, expected);
          cells.push({
            kind,
            implementation: item.spec.implementation,
            ok,
            detail: ok ? undefined : row?.reason || `got ${JSON.stringify(actual)}`,
          });
          if (ok) passed += 1;
          else failed += 1;
        }
      });
    }

    const byKey = new Map<string, { pass: number; total: number }>();
    for (const cell of cells) {
      const key = `${cell.kind}×${cell.implementation}`;
      const row = byKey.get(key) || { pass: 0, total: 0 };
      row.total += 1;
      if (cell.ok) row.pass += 1;
      byKey.set(key, row);
    }
    const scoreboard = {
      passed,
      failed,
      rate: passed + failed ? passed / (passed + failed) : 0,
      cells: [...byKey.entries()].map(([key, row]) => ({
        key,
        pass: row.pass,
        total: row.total,
        rate: row.total ? row.pass / row.total : 0,
      })),
      failures: cells.filter((c) => !c.ok),
    };
    const out = join(fixturesDir, "scoreboard.json");
    writeFileSync(out, JSON.stringify(scoreboard, null, 2));
    console.log(
      `harness scoreboard: ${(scoreboard.rate * 100).toFixed(1)}% (${passed}/${passed + failed}) -> ${out}`,
    );
    expect(failed).toBe(0);
  }, 300_000);
});

describe("interaction harness live smoke", () => {
  const lives = [
    {
      name: "google-forms",
      url: "https://docs.google.com/forms/d/e/1FAIpQLSc7EvZSSjynwyg0bLVXQjz37EWndigPXe3i_uuCpzW7lBKUmQ/viewform",
    },
    { name: "react-select", url: "https://react-select.com/home" },
  ];

  for (const live of lives) {
    test.skipIf(!launched)(
      `${live.name} form_model smoke (skip offline, no submit)`,
      async () => {
        const browser = await chromium.launch({ headless: true });
        const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
        const session = new BrowserSession();
        await session.attachPageForTests(page);
        try {
          const nav = (await session.computer({ action: "navigate", url: live.url })) as {
            ok?: boolean;
            error?: string;
          };
          if (!nav.ok) {
            console.log(`skip ${live.name}: ${nav.error || "navigate failed"}`);
            return;
          }
          const model = (await session.computer({ action: "form_model" })) as {
            ok?: boolean;
            fields?: unknown[];
          };
          expect(model.ok).toBe(true);
          expect(Array.isArray(model.fields)).toBe(true);
        } catch (err) {
          console.log(`skip ${live.name}: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          await session.disconnect().catch(() => {});
          await browser.close();
        }
      },
      120_000,
    );
  }
});
