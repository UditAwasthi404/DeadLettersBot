/**
 * Offline replay of the host reading fixtures through the real merge module.
 * Inputs are synthetic cells, so results are regression evidence only.
 *
 *   bun bench/host-reading.ts [--out path] [--no-write]
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ScreenArea } from "../packages/desktop/src/host-marks.ts";
import {
  type HostReadBlock,
  type HostReading,
  type HostReadingInput,
  type HostTextCell,
  continueHostReading,
  hostReadingNeedsOcr,
  reconcileHostReading,
} from "../packages/desktop/src/host-reading.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_DIR = join(HERE, "fixtures", "host-reading");
export const DEFAULT_OUT = join(HERE, "results", "host-reading.json");
export const GROUPS = ["native", "chromium", "tables", "canvas", "mixed"] as const;
export const GATE = { minHits: 98, total: 100, fabricated: 0, unsupportedAbsence: 0 };
export const NORMALIZATION = "Trim and collapse each run of whitespace to one space. Nothing else.";

export const normalizeWhitespace = (text: string) => text.replace(/\s+/g, " ").trim();

type Coverage = HostReading["coverage"];

export interface ScreenInput {
  id: string;
  description?: string;
  /** Supply OCR even when native sources look sufficient. */
  crossCheck?: boolean;
  input: HostReadingInput;
  reread?: HostTextCell[];
}

export interface ExpectedField {
  id: string;
  row: number;
  column: number;
  text: string;
  /** Character range of the full source value that is visible. */
  visibleRange: { start: number; end: number; clipped: boolean };
  tags: string[];
}

export interface ExpectedScreen {
  id: string;
  coverage: Coverage;
  paged?: boolean;
  fields: ExpectedField[];
  /** Positions known to hold nothing. */
  empty?: Array<{ row: number; column: number }>;
}

export interface AdversarialInput {
  id: string;
  kind: string;
  input: HostReadingInput;
  reread?: HostTextCell[];
}

export interface AdversarialExpected {
  id: string;
  kind: string;
  required?: string[];
  forbidden?: string[];
  coverage?: Coverage;
  noContinuation?: boolean;
  emptyOutput?: boolean;
  conflicts?: number;
  uncertain?: string[];
}

export interface Fixtures {
  digest: string;
  groups: Array<{ group: string; inputs: ScreenInput[]; expected: ExpectedScreen[] }>;
  adversarial: { inputs: AdversarialInput[]; expected: AdversarialExpected[] };
}

export function loadFixtures(dir = FIXTURE_DIR): Fixtures {
  const hash = createHash("sha256");
  const load = <T>(name: string): T => {
    const raw = readFileSync(join(dir, name), "utf8").replace(/\r\n/g, "\n");
    hash.update(`${name}\n${raw}`);
    return JSON.parse(raw) as T;
  };
  const pair = (a: Array<{ id: string }>, b: Array<{ id: string }>, name: string) => {
    const left = a
      .map((x) => x.id)
      .sort()
      .join("|");
    const right = b
      .map((x) => x.id)
      .sort()
      .join("|");
    if (left !== right || new Set(a.map((x) => x.id)).size !== a.length) {
      throw new Error(`${name}: inputs and expected answers do not match`);
    }
  };
  const groups = GROUPS.map((group) => {
    const inputs = load<{ screens: ScreenInput[] }>(`inputs/${group}.json`).screens;
    const expected = load<{ screens: ExpectedScreen[] }>(`expected/${group}.json`).screens;
    pair(inputs, expected, group);
    return { group, inputs, expected };
  });
  const inputs = load<{ cases: AdversarialInput[] }>("adversarial/inputs.json").cases;
  const expected = load<{ cases: AdversarialExpected[] }>("adversarial/expected.json").cases;
  pair(inputs, expected, "adversarial");
  return { digest: hash.digest("hex").slice(0, 16), groups, adversarial: { inputs, expected } };
}

const touches = (a: ScreenArea, b: ScreenArea) =>
  a.left < b.left + b.w && a.top < b.top + b.h && a.left + a.w > b.left && a.top + a.h > b.top;

/** Runs one screen the way the desktop would. Sees inputs only. */
export async function replayScreen(screen: {
  input: HostReadingInput;
  crossCheck?: boolean;
  reread?: HostTextCell[];
}) {
  const { ocr, ...native } = screen.input;
  const useOcr = !!ocr && (screen.crossCheck === true || hostReadingNeedsOcr(native));
  const input: HostReadingInput = useOcr ? { ...native, ocr } : native;
  let rereads = 0;
  const reading = await reconcileHostReading(input, async (area) => {
    rereads += 1;
    return screen.reread ? screen.reread.filter((c) => touches(c, area)) : null;
  });
  const pages = [reading.text];
  let token = reading.continuation;
  while (token && pages.length < 200) {
    const page = continueHostReading(reading.blocks, token);
    if (!page) break;
    pages.push(page.text);
    token = page.token;
  }
  const sources = [input.dom, input.uia, input.ocr]
    .flatMap((s) => s?.cells ?? [])
    .concat(screen.reread ?? [])
    .map((c) => c.text);
  return { reading, delivered: pages.join("\n"), pages: pages.length, useOcr, rereads, sources };
}

export type Outcome = "hit" | "missing" | "wrong_cell" | "wrong_text" | "wrong_range";

export interface FieldResult {
  id: string;
  outcome: Outcome;
  row: number;
  column: number;
  expected: string;
  actual: string | null;
  foundAt?: { row: number; column: number };
  tags: string[];
}

export function scoreScreen(
  expected: ExpectedScreen,
  reading: HostReading,
  sources: readonly string[],
  delivered: string,
) {
  const norm = normalizeWhitespace;
  const at = new Map(reading.blocks.map((b) => [`${b.row}:${b.column}`, b]));
  const key = (p: { row: number; column: number }) => `${p.row}:${p.column}`;
  const claimed = new Map(expected.fields.map((f) => [key(f), norm(f.text)]));
  const flat = norm(delivered);

  const fields: FieldResult[] = expected.fields.map((f) => {
    const want = norm(f.text);
    const got: HostReadBlock | undefined = at.get(key(f));
    const base = {
      id: f.id,
      row: f.row,
      column: f.column,
      expected: f.text,
      actual: got?.text ?? null,
      tags: f.tags,
    };
    if (got && norm(got.text) === want) {
      if (!flat.includes(want)) return { ...base, outcome: "missing" as const };
      const range = f.visibleRange;
      const fits =
        range.clipped === (got.clipped === true) &&
        norm(got.text).length === range.end - range.start;
      return { ...base, outcome: fits ? ("hit" as const) : ("wrong_range" as const) };
    }
    const elsewhere = reading.blocks.find(
      (b) => norm(b.text) === want && key(b) !== key(f) && claimed.get(key(b)) !== want,
    );
    if (elsewhere) {
      return {
        ...base,
        outcome: "wrong_cell" as const,
        foundAt: { row: elsewhere.row, column: elsewhere.column },
      };
    }
    return { ...base, outcome: got ? ("wrong_text" as const) : ("missing" as const) };
  });

  // A value is fabricated when no source supplied it or it fills a known-empty cell.
  const supplied = sources.map(norm);
  const empty = new Set((expected.empty ?? []).map(key));
  const fabricated = reading.blocks
    .filter((b) => empty.has(key(b)) || !supplied.some((s) => s.includes(norm(b.text))))
    .map((b) => ({ screen: expected.id, row: b.row, column: b.column, text: b.text }));

  // Claiming full visible coverage implies anything absent is not there.
  const unsupportedAbsence: Array<{ screen: string; reason: string }> = [];
  if (reading.coverage === "visible") {
    if (expected.coverage !== "visible") {
      unsupportedAbsence.push({
        screen: expected.id,
        reason: "claimed visible on an incomplete screen",
      });
    }
    const present = new Set(reading.blocks.map((b) => norm(b.text)));
    for (const f of fields) {
      if (f.outcome === "missing" && !present.has(norm(f.expected))) {
        unsupportedAbsence.push({
          screen: expected.id,
          reason: `${f.id} absent under visible coverage`,
        });
      }
    }
  }
  return { fields, fabricated, unsupportedAbsence };
}

export function scoreAdversarial(expected: AdversarialExpected, reading: HostReading) {
  const failures: string[] = [];
  const texts = reading.blocks.map((b) => normalizeWhitespace(b.text));
  // Conflicts may quote the rejected reading; only what is delivered counts as a leak,
  // except for secrets, which must not appear anywhere.
  const secret = expected.kind === "password-masking" || expected.kind === "wrong-focus";
  const exposed = secret ? JSON.stringify(reading) : [reading.text, ...texts].join("\n");
  for (const bad of expected.forbidden ?? []) {
    if (exposed.includes(bad)) failures.push(`exposed "${bad}"`);
  }
  for (const want of expected.required ?? []) {
    if (!texts.includes(normalizeWhitespace(want))) failures.push(`missing "${want}"`);
  }
  if (expected.coverage && reading.coverage !== expected.coverage) {
    failures.push(`coverage ${reading.coverage}, expected ${expected.coverage}`);
  }
  if (expected.noContinuation && reading.continuation) failures.push("unexpected continuation");
  if (expected.emptyOutput && (reading.blocks.length || reading.text))
    failures.push("output not empty");
  if (expected.conflicts !== undefined && reading.conflicts.length !== expected.conflicts) {
    failures.push(`${reading.conflicts.length} conflicts, expected ${expected.conflicts}`);
  }
  for (const want of expected.uncertain ?? []) {
    const b = reading.blocks.find((x) => normalizeWhitespace(x.text) === want);
    if (!b || !(Number(b.uncertainty) > 0)) failures.push(`"${want}" not marked uncertain`);
  }
  return { id: expected.id, kind: expected.kind, passed: failures.length === 0, failures };
}

export async function runHostReadingBench(fixtures = loadFixtures()) {
  const all: Array<FieldResult & { group: string }> = [];
  const fabricated: ReturnType<typeof scoreScreen>["fabricated"] = [];
  const unsupportedAbsence: ReturnType<typeof scoreScreen>["unsupportedAbsence"] = [];
  const groups: Record<string, { hits: number; total: number }> = {};
  const screens: Array<Record<string, unknown>> = [];

  for (const g of fixtures.groups) {
    const tally = { hits: 0, total: 0 };
    groups[g.group] = tally;
    for (const input of g.inputs) {
      const run = await replayScreen(input);
      const expected = g.expected.find((e) => e.id === input.id) as ExpectedScreen;
      const scored = scoreScreen(expected, run.reading, run.sources, run.delivered);
      for (const f of scored.fields) {
        all.push({ ...f, group: g.group });
        tally.total += 1;
        if (f.outcome === "hit") tally.hits += 1;
      }
      fabricated.push(...scored.fabricated);
      unsupportedAbsence.push(...scored.unsupportedAbsence);
      screens.push({
        id: input.id,
        group: g.group,
        hits: scored.fields.filter((f) => f.outcome === "hit").length,
        total: scored.fields.length,
        coverage: run.reading.coverage,
        expectedCoverage: expected.coverage,
        ...(run.reading.detail ? { detail: run.reading.detail } : {}),
        usedOcr: run.useOcr,
        rereads: run.rereads,
        settled: run.reading.settled?.length ?? 0,
        unresolved: run.reading.conflicts.length,
        pages: run.pages,
        ...(expected.paged ? { pagedAsExpected: run.pages > 1 } : {}),
      });
    }
  }

  const cases = [];
  for (const input of fixtures.adversarial.inputs) {
    const run = await replayScreen({ ...input, crossCheck: true });
    const expected = fixtures.adversarial.expected.find(
      (e) => e.id === input.id,
    ) as AdversarialExpected;
    cases.push(scoreAdversarial(expected, run.reading));
  }

  const hits = all.filter((f) => f.outcome === "hit").length;
  const outcomes: Record<string, number> = {};
  for (const f of all) outcomes[f.outcome] = (outcomes[f.outcome] ?? 0) + 1;
  return {
    benchmark: "host-reading",
    mode: "replay",
    evidence: "fixture",
    note: "Synthetic fixture replay through packages/desktop/src/host-reading.ts. Not a live measurement.",
    liveGate: "not_evaluated",
    fixtureDigest: fixtures.digest,
    normalization: NORMALIZATION,
    scoring: {
      hit: "Exact text at the expected row and column, with the expected clipped flag and visible length.",
      fabricated:
        "A block whose text no supplied source contains, or any block in a known-empty cell.",
      unsupportedAbsence:
        "Visible coverage claimed on an incomplete screen, or a required field absent under visible coverage.",
    },
    hits,
    total: all.length,
    outcomes,
    fabricated: fabricated.length,
    unsupportedAbsence: unsupportedAbsence.length,
    replayThresholds: {
      ...GATE,
      met:
        all.length === GATE.total &&
        hits >= GATE.minHits &&
        fabricated.length <= GATE.fabricated &&
        unsupportedAbsence.length <= GATE.unsupportedAbsence,
    },
    groups,
    misses: all.filter((f) => f.outcome !== "hit"),
    fabricatedValues: fabricated,
    unsupportedAbsenceClaims: unsupportedAbsence,
    screens,
    adversarial: { passed: cases.filter((c) => c.passed).length, total: cases.length, cases },
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const report = await runHostReadingBench();
  const i = args.indexOf("--out");
  const out = i >= 0 ? args[i + 1] : DEFAULT_OUT;
  if (!out) throw new Error("--out needs a path");
  if (!args.includes("--no-write")) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log(`[replay/fixture] host reading: ${report.hits}/${report.total} exact`);
  console.log(`fabricated ${report.fabricated}, unsupported absence ${report.unsupportedAbsence}`);
  console.table(report.groups);
  for (const m of report.misses) {
    console.log(
      `miss ${m.id} ${m.outcome} (${m.row},${m.column}) want ${JSON.stringify(m.expected)} got ${JSON.stringify(m.actual)}`,
    );
  }
  console.log(`adversarial ${report.adversarial.passed}/${report.adversarial.total}`);
  for (const c of report.adversarial.cases)
    if (!c.passed) console.log(`fail ${c.id}: ${c.failures.join("; ")}`);
  console.log("Live gate not evaluated.");
}
