/**
 * Headless smoke: launchLocal → navigate example.com → snapshot → optional
 * "More information..." click → snapshot. Never calls plan.
 *
 * Run from the repo root:
 *   $env:PLAYWRIGHT_BROWSERS_PATH="C:\Users\Udit\AppData\Local\ms-playwright"
 *   bun packages/tools/src/wave-smoke.run.ts
 */
import { BrowserSession } from "./browser-tools.ts";

process.env.PLAYWRIGHT_BROWSERS_PATH ||=
  "C:\\Users\\Udit\\AppData\\Local\\ms-playwright";

type Row = Record<string, unknown>;

function snippet(value: unknown, max = 420): string {
  const text = typeof value === "string" ? value : "";
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

function blob(row: Row): string {
  return `${row.title ?? ""}\n${row.outline ?? ""}`;
}

/** Empty plan is rejected before dispatch and points nextAction at snapshot. */
function emptyPlanLoop(row: Row): string | null {
  const error = `${row.error ?? ""} ${row.message ?? ""} ${row.hint ?? ""}`;
  if (/plan text is required/i.test(error)) return "plan text is required";
  if (row.action === "plan") return "plan action returned";
  const next = row.nextAction;
  if (next && typeof next === "object" && !Array.isArray(next)) {
    const action = String((next as Row).action ?? "");
    const plan = String((next as Row).plan ?? (next as Row).text ?? "").trim();
    if (action === "plan" && !plan) return "nextAction is an empty plan";
  }
  return null;
}

function logRow(step: string, row: Row): void {
  console.log(step, {
    ok: row.ok,
    action: row.action,
    title: row.title ?? "",
    url: row.url ?? "",
    poor: row.poor ?? false,
    error: row.error ?? "",
    nextAction: row.nextAction ?? null,
    outline: snippet(row.outline),
  });
}

async function main(): Promise<void> {
  const session = new BrowserSession({ maxSteps: 12 });
  const seen: Array<{ step: string; row: Row }> = [];
  let failed = "";
  try {
    await session.launchLocal();
    const nav = (await session.computer({
      action: "navigate",
      url: "https://example.com",
    })) as Row;
    seen.push({ step: "navigate", row: nav });

    const snap = (await session.computer({ action: "snapshot" })) as Row;
    seen.push({ step: "snapshot", row: snap });

    const pages = Number(snap.pages ?? 1);
    const outlines = [String(snap.outline ?? ""), String(nav.outline ?? "")];
    for (let page = 2; page <= pages && page <= 4; page += 1) {
      const more = (await session.computer({ action: "snapshot", page })) as Row;
      seen.push({ step: `snapshot-p${page}`, row: more });
      outlines.push(String(more.outline ?? ""));
    }

    const found = (await session.computer({
      action: "find",
      query: "More information",
    })) as Row;
    seen.push({ step: "find", row: found });

    const titled = [blob(nav), blob(snap), ...outlines].join("\n");
    if (!/example domain/i.test(titled)) {
      failed = `title/outline missing Example Domain; title=${JSON.stringify(snap.title ?? nav.title ?? "")} outline=${snippet(snap.outline ?? nav.outline)}`;
    }

    const matches = Array.isArray(found.matches) ? found.matches : [];
    const link = matches.find((match) => {
      if (!match || typeof match !== "object") return false;
      const row = match as Row;
      return /more information/i.test(String(row.name ?? "")) && Boolean(row.ref);
    }) as Row | undefined;
    const inTree =
      Boolean(link) || outlines.some((outline) => /more information/i.test(outline));
    if (!failed && inTree) {
      const click = (await session.computer({
        action: "click",
        ...(link?.ref ? { ref: String(link.ref) } : { query: "More information" }),
      })) as Row;
      seen.push({ step: "click", row: click });
      if (click.ok === false || click.error) {
        failed = `click More information failed: ${String(click.error ?? click.message ?? "ok:false")}`;
      } else {
        const again = (await session.computer({ action: "snapshot" })) as Row;
        seen.push({ step: "snapshot-after-click", row: again });
      }
    }

    if (!failed && nav.ok === false) {
      failed = `navigate ok:false ${String(nav.error ?? nav.message ?? "")}`;
    }
    if (!failed && snap.ok === false) {
      failed = `snapshot ok:false ${String(snap.error ?? snap.message ?? "")}`;
    }
    if (!failed) {
      for (const item of seen) {
        const loop = emptyPlanLoop(item.row);
        if (loop) {
          failed = `empty-plan loop on ${item.step}: ${loop}`;
          break;
        }
      }
    }

    const treeLines = outlines
      .join("\n")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /example domain|more information|heading |^@e\d+ link/i.test(line))
      .slice(0, 16);
    console.log("tree-lines", treeLines);
    for (const item of seen) logRow(item.step, item.row);
    if (failed) {
      console.error("FAIL", failed);
      process.exitCode = 1;
      return;
    }
    console.log("PASS");
  } catch (err) {
    console.error("FAIL", err instanceof Error ? (err.stack ?? err.message) : err);
    process.exitCode = 1;
  } finally {
    await session.disconnect().catch(() => {});
  }
}

await main();
