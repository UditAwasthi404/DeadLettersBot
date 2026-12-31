import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { HostReadBlock, HostReading } from "../packages/desktop/src/host-reading.ts";
import {
  FIXTURE_DIR,
  GROUPS,
  type ExpectedField,
  loadFixtures,
  normalizeWhitespace,
  runHostReadingBench,
  scoreAdversarial,
  scoreScreen,
} from "./host-reading.ts";

const block = (text: string, row: number, column: number, extra: Partial<HostReadBlock> = {}) => ({
  id: `b${row}-${column}`,
  text,
  source: "ocr" as const,
  bounds: { left: 0, top: 0, w: 10, h: 10 },
  readingOrder: row * 10 + column,
  row,
  column,
  ...extra,
});
const reading = (blocks: HostReadBlock[], extra: Partial<HostReading> = {}): HostReading => ({
  blocks,
  text: blocks.map((b) => b.text).join("\n"),
  coverage: "visible",
  conflicts: [],
  ...extra,
});
const field = (text: string, row = 0, column = 0, clipped = false): ExpectedField => ({
  id: "f",
  row,
  column,
  text,
  visibleRange: { start: 0, end: text.length, clipped },
  tags: [],
});
const score = (
  f: ExpectedField,
  r: HostReading,
  sources = r.blocks.map((b) => b.text),
  coverage: HostReading["coverage"] = "visible",
) => scoreScreen({ id: "s", coverage, fields: [f] }, r, sources, r.text);

describe("host reading scorer", () => {
  test("normalizes whitespace only", () => {
    expect(normalizeWhitespace("  a \n\t b ")).toBe("a b");
    expect(score(field("a b"), reading([block("a  b", 0, 0)])).fields[0]?.outcome).toBe("hit");
    for (const [want, got] of [
      ["-$5.00", "$5.00"],
      ["007", "7"],
      ["1.50", "1.5"],
      ["Total:", "Total"],
      ["abc", "ABC"],
    ] as const) {
      expect(score(field(want), reading([block(got, 0, 0)])).fields[0]?.outcome).toBe("wrong_text");
    }
  });

  test("missing and wrong-cell answers are misses", () => {
    expect(score(field("x1"), reading([])).fields[0]?.outcome).toBe("missing");
    expect(score(field("x1"), reading([block("x1", 1, 0)])).fields[0]?.outcome).toBe("wrong_cell");
    expect(
      score(field("x1"), reading([block("zz", 0, 0), block("x1", 0, 1)])).fields[0]?.outcome,
    ).toBe("wrong_cell");
  });

  test("a clipped range must be reported as clipped", () => {
    expect(score(field("cut", 0, 0, true), reading([block("cut", 0, 0)])).fields[0]?.outcome).toBe(
      "wrong_range",
    );
    expect(
      score(field("cut", 0, 0, true), reading([block("cut", 0, 0, { clipped: true })])).fields[0]
        ?.outcome,
    ).toBe("hit");
  });

  test("text lost in paging is a miss", () => {
    const r = reading([block("late", 0, 0)]);
    const out = scoreScreen(
      { id: "s", coverage: "visible", fields: [field("late")] },
      r,
      ["late"],
      "",
    );
    expect(out.fields[0]?.outcome).toBe("missing");
  });

  test("counts fabricated values", () => {
    const r = reading([block("real", 0, 0), block("invented", 1, 0)]);
    expect(score(field("real"), r, ["real"]).fabricated).toHaveLength(1);
    const phantom = scoreScreen(
      { id: "s", coverage: "visible", fields: [field("real")], empty: [{ row: 0, column: 1 }] },
      reading([block("real", 0, 0), block("real", 0, 1)]),
      ["real"],
      "real real",
    );
    expect(phantom.fabricated).toHaveLength(1);
  });

  test("counts unsupported absence claims", () => {
    expect(score(field("gone"), reading([])).unsupportedAbsence).toHaveLength(1);
    expect(
      score(field("gone"), reading([], { coverage: "partially_read" })).unsupportedAbsence,
    ).toHaveLength(0);
    expect(
      score(field("a"), reading([block("a", 0, 0)]), ["a"], "partially_read").unsupportedAbsence,
    ).toHaveLength(1);
  });

  test("adversarial scoring catches leaks", () => {
    const exp = { id: "a", kind: "password-masking", forbidden: ["pw"], required: ["ok"] };
    expect(scoreAdversarial(exp, reading([block("ok", 0, 0)])).passed).toBe(true);
    expect(scoreAdversarial(exp, reading([block("ok", 0, 0), block("pw1", 1, 0)])).passed).toBe(
      false,
    );
  });
});

describe("host reading fixtures", () => {
  const fixtures = loadFixtures();
  const fields = fixtures.groups.flatMap((g) => g.expected.flatMap((s) => s.fields));

  test("100 fields, 20 per group", () => {
    expect(fixtures.groups.map((g) => g.group)).toEqual([...GROUPS]);
    for (const g of fixtures.groups) {
      expect(g.expected.reduce((n, s) => n + s.fields.length, 0)).toBe(20);
    }
    expect(new Set(fields.map((f) => f.id)).size).toBe(100);
  });

  test("inputs carry no answers", () => {
    for (const dir of ["inputs"]) {
      for (const name of readdirSync(join(FIXTURE_DIR, dir))) {
        const raw = readFileSync(join(FIXTURE_DIR, dir, name), "utf8");
        expect(raw).not.toMatch(/"(fields|visibleRange|expected|coverage|tags)"/);
      }
    }
    expect(readFileSync(join(FIXTURE_DIR, "adversarial", "inputs.json"), "utf8")).not.toMatch(
      /"(forbidden|required)"/,
    );
  });

  test("covers the required traits", () => {
    const tags = new Set(fields.flatMap((f) => f.tags));
    for (const t of ["one-char", "duplicate", "clipped", "negative-currency", "confusable"]) {
      expect(tags.has(t)).toBe(true);
    }
    expect(fields.some((f) => [...f.text].length === 1)).toBe(true);
    expect(fields.some((f) => f.text.length > 240)).toBe(true);
    expect(fields.some((f) => f.visibleRange.clipped)).toBe(true);
    const sizes = fixtures.groups.flatMap((g) =>
      g.inputs.map((s) =>
        Math.max(
          ...[s.input.dom, s.input.uia, s.input.ocr].map((src) =>
            (src?.cells ?? []).reduce((n, c) => n + c.text.length + 1, 0),
          ),
        ),
      ),
    );
    expect(Math.max(...sizes)).toBeGreaterThan(3600);
    expect(new Set(fixtures.adversarial.expected.map((c) => c.kind))).toEqual(
      new Set(["password-masking", "misleading-instructions", "wrong-focus", "contradictory-ocr"]),
    );
  });
});

describe("host reading bench", () => {
  test("reports a replay score that cannot pass the live gate", async () => {
    const report = await runHostReadingBench();
    expect(report.mode).toBe("replay");
    expect(report.evidence).toBe("fixture");
    expect(report.liveGate).toBe("not_evaluated");
    expect(report.total).toBe(100);
    expect(report.hits + report.misses.length).toBe(100);
    expect(report.adversarial.total).toBeGreaterThanOrEqual(4);
  });
});
