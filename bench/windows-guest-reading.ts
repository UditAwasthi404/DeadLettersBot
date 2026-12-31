/**
 * Independent guest reading matrix. The model never receives these answers.
 * Physical hosts are refused before any window is read.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assertDisposableGuest } from "./windows-guest-adapter.ts";

const FIXTURES = join(import.meta.dir, "fixtures", "host-reading", "expected");
const SCREENS = ["native", "chromium", "tables", "canvas", "mixed"] as const;

interface ReadingField {
  id?: string;
  row?: number;
  column?: number;
  text?: string;
}

export function loadReadingExpectations(): Array<{
  id: string;
  screen: string;
  row: number;
  column: number;
  text: string;
}> {
  const expected: Array<{ id: string; screen: string; row: number; column: number; text: string }> = [];
  for (const screen of SCREENS) {
    const raw = JSON.parse(readFileSync(join(FIXTURES, `${screen}.json`), "utf8")) as {
      screens?: Array<{ fields?: ReadingField[] }>;
      fields?: ReadingField[];
    };
    const fields = raw.screens?.flatMap((item) => item.fields ?? []) ?? raw.fields ?? [];
    for (const [index, cell] of fields.entries()) {
      expected.push({
        id: cell.id ?? `${screen}-${index}`,
        screen,
        row: cell.row ?? index,
        column: cell.column ?? 0,
        text: String(cell.text ?? ""),
      });
    }
  }
  return expected;
}

export async function readGuestReadingMatrix(): Promise<{
  schema: "pc-driver-reading/1";
  provenance: "live";
  buildId: string;
  expected: Array<{ id: string; screen: string; row: number; column: number; text: string }>;
  answers: Array<{ id: string; screen: string; row: number; column: number; text: string }>;
}> {
  await assertDisposableGuest();
  const expected = loadReadingExpectations();
  if (expected.length < 100) {
    throw new Error(`Guest reading matrix loaded ${expected.length} expected cells; 100 are required.`);
  }
  throw new Error(
    "Live reading answers must come from the guest observer after the seeded screens are shown. Fixture answers are not live evidence.",
  );
}
