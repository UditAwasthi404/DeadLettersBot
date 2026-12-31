/** Compare optional short-line encoding with JSON. No desktop input. */
import { writeFileSync } from "node:fs";
import { compareHostLineEncoding } from "../packages/tools/src/host-line.ts";

const bounds = { width: 1280, height: 720 };
const steps = [
  { action: "click", mark: 3, element: "Save" },
  { action: "type", text: "hello\nworld", mark: 2 },
  { action: "key", key: "ctrl+s" },
  { action: "scroll", direction: "down", delta: 480 },
  { action: "launch", target: "Notepad" },
];

const rows = steps.map((step) => ({ step: step.action, ...compareHostLineEncoding(step, bounds) }));
const report = {
  recordedAt: new Date().toISOString(),
  note: "Encoding size only. Not a desktop timing.",
  rows,
  allSame: rows.every((row) => row.same),
  jsonChars: rows.reduce((sum, row) => sum + row.jsonChars, 0),
  lineChars: rows.reduce((sum, row) => sum + row.lineChars, 0),
};
writeFileSync("bench/results/host-line-compare.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ allSame: report.allSame, jsonChars: report.jsonChars, lineChars: report.lineChars }));
