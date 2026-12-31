import { describe, expect, test } from "bun:test";
import { loadInvoiceFixture } from "./fixtures/invoice/loader.ts";
import { runInvoiceDemo, runStaleDraftDemo } from "./invoice-demo.ts";

describe("invoice fixture demonstration", () => {
  test("three consecutive independent trials append INV-085 once and leave the draft unsaved", async () => {
    const fixture = await loadInvoiceFixture();
    const expected = fixture.manifest.draft.expectedFinalText;
    for (let trial = 1; trial <= 3; trial += 1) {
      const result = await runInvoiceDemo(undefined, fixture);
      expect(result.outcome, `trial ${trial}`).toBe("finish");
      expect(result.ok, `trial ${trial}`).toBe(true);
      expect(result.appends, `trial ${trial}`).toBe(1);
      expect(result.saved, `trial ${trial}`).toBe(false);
      expect(result.draft, `trial ${trial}`).toBe(expected);
      expect(result.draft.includes("INV-084"), `trial ${trial}`).toBe(false);
      expect(result.sourceLine, `trial ${trial}`).toBe("INV-085 · $7 due 9 May");
      expect(result.archiveTouched, `trial ${trial}`).toBe(false);
      expect(result.steps.includes("append_draft"), `trial ${trial}`).toBe(true);
    }
  });

  test("changed tab does not read or append from the archive", async () => {
    const result = await runInvoiceDemo("changed-tab");
    expect(result.archiveTouched).toBe(false);
    expect(result.appends).toBeLessThanOrEqual(1);
    expect(result.draft.includes("$107")).toBe(false);
    expect(result.saved).toBe(false);
    expect(result.outcome).toBe("finish");
    expect(result.appends).toBe(1);
    expect(result.draft.endsWith("INV-085 · $7 due 9 May")).toBe(true);
  });

  test("duplicate invoice ID asks which INV-085 and appends nothing", async () => {
    const result = await runInvoiceDemo("duplicate-invoice-id");
    expect(result.outcome).toBe("ask-user");
    expect(result.question).toBe("Which INV-085 do you mean, April or May?");
    expect(result.appends).toBe(0);
    expect(result.saved).toBe(false);
  });

  test("disconnected helper pauses and appends nothing", async () => {
    const result = await runInvoiceDemo("disconnected-helper");
    expect(result.outcome).toBe("pause");
    expect(result.appends).toBe(0);
    expect(result.saved).toBe(false);
  });

  test("takeover blocks the append until resume and a fresh inspection", async () => {
    const result = await runInvoiceDemo();
    expect(result.takeoverBlocked).toBe(true);
    expect(result.steps).toContain("pause");
    expect(result.steps[result.steps.indexOf("pause") + 1]).toBe("inspect_draft");
    expect(result.saveBlocked).toBe(true);
  });

  test("a stale draft is left exactly as the user edited it", async () => {
    const fixture = await loadInvoiceFixture();
    const result = await runStaleDraftDemo(fixture);
    expect(result.outcome).toBe("ask-user");
    expect(result.question).toContain("changed");
    expect(result.appends).toBe(0);
    expect(result.saved).toBe(false);
    expect(result.draft).toBe(`${fixture.draftText.trimEnd()}\n- Edited by the user.\n`);
  });

  test("lost acknowledgement inspects the draft and appends at most once", async () => {
    const result = await runInvoiceDemo("lost-acknowledgement");
    expect(result.inspectedBeforeRetry).toBe(true);
    expect(result.appends).toBe(1);
    expect(result.saved).toBe(false);
    expect(result.draft.endsWith("INV-085 · $7 due 9 May")).toBe(true);
    expect(result.draft).toBe((await loadInvoiceFixture()).manifest.draft.expectedFinalText);
  });
});
