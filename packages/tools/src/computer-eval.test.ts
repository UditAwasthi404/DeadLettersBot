import { describe, expect, test } from "bun:test";
import { chromium } from "playwright";
import { runLocalComputerEval } from "./computer-eval.ts";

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

describe("computer eval on real Chromium", () => {
  test.skipIf(!launched)(
    "passes at least 95 percent of the multi-step scenarios twice",
    async () => {
      const report = await runLocalComputerEval(2);
      const treeFailed = report.tree.results.filter((row) => !row.ok);
      const shotFailed = report.screenshot.results.filter((row) => !row.ok);
      expect(treeFailed.map((row) => `${row.id}: ${row.detail}`)).toEqual([]);
      expect(shotFailed.map((row) => `${row.id}: ${row.detail}`)).toEqual([]);
      expect(report.tree.rate).toBeGreaterThanOrEqual(0.95);
      expect(report.tree.tokens).toBeLessThan(report.screenshot.tokens);
    },
    900_000,
  );
});
