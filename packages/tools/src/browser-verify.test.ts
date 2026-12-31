/** Verified VM browser control: unique targets, document coverage, dialogs, files, and effect stages. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { type Browser, chromium } from "playwright";
import { BrowserSession } from "./browser-tools.ts";
import {
  type DocumentCoverage,
  absenceReport,
  coverageOf,
  dialogAppeared,
  identityChanged,
  landedFile,
  noiseOnlyDiff,
  overlapStep,
  scanDocument,
  uploadAccepted,
  withEffectStage,
} from "./browser-verify.ts";
import { targetRefusal } from "./computer-recovery.ts";
import { chooseUniqueTarget, computerBatchStopReason, uniqueTwin } from "./computer-use.ts";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "C:\\Users\\Udit\\AppData\\Local\\ms-playwright";

async function launchable(): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

const ready = await launchable();
const control = (ref: string, role: string, name: string) => ({ ref, role, name });

describe("unique targets", () => {
  const rows = [
    control("@e1", "button", "Open invoice 12"),
    control("@e2", "button", "Open invoice 13"),
    control("@e3", "button", "Save"),
    control("@e4", "link", "Save draft"),
    control("@e5", "textbox", "Search"),
    control("@e6", "button", "Search"),
  ];

  test("several partial matches are ambiguous", () => {
    const choice = chooseUniqueTarget(rows, "invoice", { action: "click" });
    expect(choice.kind).toBe("ambiguous");
    if (choice.kind === "ambiguous") expect(choice.candidates).toHaveLength(2);
  });

  test("an exact name wins over a partial one", () => {
    const choice = chooseUniqueTarget(rows, "Save", { action: "click" });
    expect(choice.kind === "unique" && choice.target.ref).toBe("@e3");
  });

  test("the action and role narrow a shared label", () => {
    const typed = chooseUniqueTarget(rows, "Search", { action: "type" });
    expect(typed.kind === "unique" && typed.target.ref).toBe("@e5");
    const clicked = chooseUniqueTarget(rows, "Search", { action: "click" });
    expect(clicked.kind === "unique" && clicked.target.ref).toBe("@e6");
    const link = chooseUniqueTarget(rows, "Save", { role: "link" });
    expect(link.kind === "unique" && link.target.ref).toBe("@e4");
  });

  test("a fragment inside a word is not a match", () => {
    expect(chooseUniqueTarget(rows, "voi").kind).toBe("none");
  });

  test("a detached ref rebinds only to a single twin", () => {
    const go = control("@e1", "button", "Go");
    expect(uniqueTwin([go], [control("@e2", "button", "Go")], go)?.ref).toBe("@e2");
    const twins = [control("@e2", "button", "Go"), control("@e3", "button", "Go")];
    expect(uniqueTwin([go], twins, go)).toBeNull();
  });

  test("a recycled label counts as moved, a counter does not", () => {
    expect(identityChanged("Invoice 12", "Invoice 40")).toBe(true);
    expect(identityChanged("Alice", "Bob")).toBe(true);
    expect(identityChanged("Inbox (3)", "Inbox (4)")).toBe(false);
  });

  test("a refusal sends no input and asks for a new observation", () => {
    const row = targetRefusal("click", "ambiguous", "2 controls match", rows.slice(0, 2));
    expect(row.inputIssued).toBe(false);
    expect(row.verified).toBe(false);
    expect(row.failureClass).toBe("ambiguous_target");
    expect(row.nextAction).toEqual({ action: "snapshot" });
  });
});

describe("coverage and files", () => {
  test("absence is absolute only with complete coverage", () => {
    const done = coverageOf({ stop: "end", container: "window", rowsRead: 8, scrolls: 2 });
    expect(done.complete).toBe(true);
    expect(absenceReport("INV-9", done)).toBe('There is no "INV-9".');
    const partial = coverageOf({ stop: "budget", container: "#list", rowsRead: 8, scrolls: 4 });
    expect(partial.complete).toBe(false);
    expect(partial.status).toBe("partially_read");
    expect(absenceReport("INV-9", partial)).toBe('No matching "INV-9" in the 8 rows I could read.');
    const gap = coverageOf({ stop: "end", container: "window", rowsRead: 8, scrolls: 1, gaps: ["canvas"] });
    expect(gap.complete).toBe(false);
  });

  test("scroll steps overlap", () => {
    expect(overlapStep(500)).toBe(400);
  });

  test("a download counts only when a non-empty file exists", () => {
    const dir = mkdtempSync(join(tmpdir(), "verify-file-"));
    try {
      const empty = join(dir, "empty.txt");
      const full = join(dir, "full.txt");
      writeFileSync(empty, "");
      writeFileSync(full, "data");
      expect(landedFile(join(dir, "none.txt")).ok).toBe(false);
      expect(landedFile(empty).ok).toBe(false);
      expect(landedFile(dir).ok).toBe(false);
      expect(landedFile(full)).toEqual({ ok: true, bytes: 4 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an upload counts only when the page holds or shows the file", () => {
    const base = { wanted: ["a.txt"], before: "Upload", after: "Upload" };
    expect(uploadAccepted({ ...base, held: ["a.txt"] }).ok).toBe(true);
    expect(uploadAccepted({ ...base, held: [], after: "Upload a.txt" }).ok).toBe(true);
    expect(uploadAccepted({ ...base, held: [] }).ok).toBe(false);
    expect(uploadAccepted({ wanted: ["a.txt"], held: [], before: "a.txt", after: "a.txt" }).ok).toBe(false);
  });

  test("a failed download stops a batch", () => {
    expect(computerBatchStopReason({ action: "click" }, { ok: true, downloadFailed: "empty" })).toMatch(
      /download failed/,
    );
  });
});

describe("effect stages", () => {
  const stage = (request: { action: string; expect?: string }, row: Record<string, unknown>) =>
    withEffectStage(request, row) as Record<string, unknown>;

  test("dispatched input, observed effect, and completion are separate", () => {
    expect(stage({ action: "click" }, { ok: true, verified: false }).stage).toBe("input_dispatched");
    expect(stage({ action: "click" }, { ok: true, verified: true }).stage).toBe("effect_observed");
    expect(
      stage({ action: "click", expect: "Saved" }, { ok: true, verified: true, expectation: 'Saw "Saved".' }).stage,
    ).toBe("task_completed");
    expect(stage({ action: "click" }, { ok: false, error: "OCCLUDED by banner" }).stage).toBe("not_issued");
  });

  test("a waiting or newly opened dialog is not completion", () => {
    const held = stage({ action: "click" }, { ok: true, verified: true, pendingDialog: { type: "confirm" } });
    expect(held.verified).toBe(false);
    expect(held.taskCompleted).toBe(false);
    const opened = stage(
      { action: "click", expect: "Confirm" },
      { ok: true, verified: true, expectation: 'Saw "Confirm".', dialogOpened: true },
    );
    expect(opened.taskCompleted).toBe(false);
    expect(dialogAppeared('+ dialog "Confirm"\n+ @e4 button "OK"')).toBe(true);
  });

  test("clock ticks are noise", () => {
    expect(noiseOnlyDiff('- statictext "10:41"\n+ statictext "10:42"')).toBe(true);
    expect(noiseOnlyDiff('- statictext "idle"\n+ statictext "Saved"')).toBe(false);
  });
});

const html = (body: string) => `<!doctype html><html><head><title>Fixture</title></head><body>${body}</body></html>`;

const list = (count: number, prefix = "Entry") =>
  Array.from({ length: count }, (_, i) => `<li style="height:40px">${prefix} ${i}</li>`).join("");

const pages: Record<string, string> = {
  "/rows": html(`<main><table>
    <tr><td>INV-100</td><td><button data-id="100">Open</button></td></tr>
    <tr><td>INV-200</td><td><button data-id="200">Open</button></td></tr>
  </table><button id="swap">Original</button><p id="out">idle</p></main>
  <script>document.addEventListener("click", (e) => { if (e.target.dataset.id) out.textContent = "opened " + e.target.dataset.id; });</script>`),
  "/covered": html(`<main><button id="go" style="width:160px;height:40px">Continue</button><p id="out">idle</p></main>
  <script>go.onclick = () => { out.textContent = "went"; };</script>`),
  "/list": html(`<style>body{margin:0}</style><main>
    <ul id="feed" style="height:400px;overflow:auto;margin:0;padding:0">${list(40)}</ul><button>Refresh</button></main>`),
  "/lazy": html(`<style>body{margin:0}</style><main><ul id="feed" style="height:400px;overflow:auto;margin:0;padding:0">${list(30)}</ul>
  <button>Refresh</button></main>
  <script>feed.addEventListener("scroll", () => {
    if (feed.scrollTop > 300 && !document.getElementById("late")) {
      const li = document.createElement("li"); li.id = "late"; li.textContent = "Late arrival"; feed.appendChild(li);
    }
  });</script>`),
  "/dialog": html(`<main><button id="ask">Proceed</button><button id="noop">Nothing</button>
  <button id="modal">Settings</button><p id="out">idle</p></main>
  <script>
    ask.onclick = () => { out.textContent = confirm("Proceed?") ? "Proceeded" : "Stopped"; };
    noop.onclick = () => { confirm("Really?"); };
    modal.onclick = () => { const d = document.createElement("div"); d.setAttribute("role", "dialog");
      d.setAttribute("aria-label", "Settings panel"); d.innerHTML = "<button>Close</button>"; document.body.appendChild(d); };
  </script>`),
  "/files": html(`<main><a href="/good.txt">Good file</a> <a href="/empty.txt">Empty file</a>
  <input id="pick" type="file" aria-label="Attachment"><p id="out">idle</p></main>`),
  "/reject": html(`<main><input id="pick" type="file" aria-label="Attachment"><p id="out">idle</p></main>
  <script>pick.onchange = () => { pick.value = ""; };</script>`),
  "/clock": html(`<main><button id="paint">Repaint</button><p id="clock">10:00</p><p>Steady text here</p></main>
  <script>paint.onclick = () => { clock.textContent = "10:01"; document.body.style.background = "#eee"; };</script>`),
};

interface Row {
  ok?: boolean;
  error?: string;
  verified?: boolean;
  inputIssued?: boolean;
  taskCompleted?: boolean;
  stage?: string;
  failureClass?: string;
  snapshotId?: string;
  observationId?: string;
  outline?: string;
  text?: string;
  absence?: string;
  coverage?: DocumentCoverage;
  candidates?: Array<{ ref?: string; context?: string }>;
  pendingDialog?: unknown;
  dialogOpened?: boolean;
  downloadLanded?: boolean;
  downloadFailed?: string;
  path?: string;
  observedEffect?: { status: string; detail: string };
}

describe.skipIf(!ready)("verified browser control", () => {
  const timeout = 90_000;
  let base = "";
  let dir = "";
  let session: BrowserSession;
  let browser: Browser;
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    const server = createServer((req, res) => {
      const path = (req.url ?? "/").split("?")[0] ?? "/";
      if (path === "/good.txt" || path === "/empty.txt") {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename=${path.slice(1)}`,
        });
        res.end(path === "/good.txt" ? "hello" : "");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(pages[path] ?? html("<p>missing</p>"));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    closeServer = () => new Promise((resolve) => server.close(() => resolve()));
    dir = mkdtempSync(join(tmpdir(), "browser-verify-"));
    session = new BrowserSession({ maxSteps: 300, downloadDir: dir, harnessStoreDir: dir });
    await session.launchLocal();
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await session?.disconnect().catch(() => {});
    await browser?.close().catch(() => {});
    await closeServer?.();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const act = async (args: Record<string, unknown>) => (await session.computer(args)) as Row;
  const read = async (expression: string) => ((await session.evaluate(expression)) as { result?: unknown }).result;
  const out = () => read("document.getElementById('out').textContent");
  const refOf = (row: Row, name: string) =>
    new RegExp(`(@e\\d+)\\s+\\w+\\s+"${name}"`).exec(row.outline ?? "")?.[1] ?? "";

  test(
    "a repeated label is refused until scope names one row",
    async () => {
      await act({ action: "navigate", url: `${base}/rows` });
      const refused = await act({ action: "click", query: "Open" });
      expect(refused.ok).toBe(false);
      expect(refused.failureClass).toBe("ambiguous_target");
      expect(refused.inputIssued).toBe(false);
      expect(refused.stage).toBe("not_issued");
      expect(refused.observationId).toMatch(/^vm:/);
      expect(refused.candidates).toHaveLength(2);
      expect(refused.candidates?.[1]?.context).toContain("INV-200");
      expect(await out()).toBe("idle");

      const scoped = await act({ action: "click", query: "Open", scope: "INV-200", expect: "opened 200" });
      expect(scoped.error).toBeUndefined();
      expect(scoped.stage).toBe("task_completed");
      expect(await out()).toBe("opened 200");
    },
    timeout,
  );

  test(
    "a relabeled or covered ref needs a new observation",
    async () => {
      const snap = await act({ action: "navigate", url: `${base}/rows` });
      const ref = refOf(snap, "Original");
      expect(ref).toBeTruthy();
      await read("document.getElementById('swap').textContent = 'Replacement'");
      const moved = await act({ action: "click", ref });
      expect(moved.error ?? "").toMatch(/^MOVED_TARGET/);
      expect(moved.outline ?? "").toContain("Replacement");

      const covered = await act({ action: "navigate", url: `${base}/covered` });
      await read(`(() => { const veil = document.createElement("div");
        veil.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.2);z-index:9";
        veil.textContent = "Veil"; document.body.appendChild(veil); })()`);
      const blocked = await act({ action: "click", ref: refOf(covered, "Continue") });
      expect(blocked.failureClass).toBe("occluded");
      expect(blocked.snapshotId).toBeTruthy();
      expect(await out()).toBe("idle");
    },
    timeout,
  );

  test(
    "the screenshot path also refuses a repeated label",
    async () => {
      session.setPerception("screenshot");
      try {
        await act({ action: "navigate", url: `${base}/rows` });
        const refused = await act({ action: "click", query: "Open" });
        expect(refused.failureClass).toBe("ambiguous_target");
        expect(await out()).toBe("idle");
      } finally {
        session.setPerception("tree");
      }
    },
    timeout,
  );

  test(
    "a long list is partial until it is scanned to its end",
    async () => {
      await act({ action: "navigate", url: `${base}/list` });
      const glance = await act({ action: "find", query: "Entry 99" });
      expect(glance.coverage?.complete).toBe(false);
      expect(glance.absence ?? "").toMatch(/^No matching "Entry 99"/);

      const scan = await act({ action: "find", query: "Entry 99", direction: "down" });
      expect(scan.coverage?.container).toBe("#feed");
      expect(scan.coverage?.complete).toBe(true);
      expect(scan.absence).toBe('There is no "Entry 99".');

      const whole = await act({ action: "read", direction: "down" });
      expect(whole.coverage?.complete).toBe(true);
      expect(whole.text ?? "").toContain("Entry 0");
      expect(whole.text ?? "").toContain("Entry 39");
    },
    timeout,
  );

  test(
    "scroll_until finds lazily rendered content and reports coverage",
    async () => {
      await act({ action: "navigate", url: `${base}/lazy` });
      const found = await act({ action: "scroll_until", text: "Late arrival" });
      expect(found.ok).toBe(true);
      expect(found.stage).toBe("task_completed");
      expect(found.coverage?.stop).toBe("found");
    },
    timeout,
  );

  test(
    "a scan stops on budget, repetition, and a blocked container",
    async () => {
      const page = await browser.newPage();
      try {
        await page.goto(`${base}/list`);
        const budget = await scanDocument(page, { maxSteps: 1, settleMs: 10 });
        expect(budget.coverage.stop).toBe("budget");
        expect(budget.coverage.complete).toBe(false);

        await page.setContent(html(`<div id="pane" style="height:300px;overflow:auto">
          <div style="position:sticky;top:0"><p>Same one</p><p>Same two</p></div><div style="height:4000px"></div></div>`));
        await page.evaluate(() => {
          for (const [index, node] of Array.from(document.querySelectorAll("p")).entries()) node.id = `p${index}`;
        });
        const repeated = await scanDocument(page, { settleMs: 10 });
        expect(repeated.coverage.stop).toBe("repetition");

        await page.goto(`${base}/list`);
        await page.evaluate(() => {
          const feed = document.getElementById("feed") as HTMLElement;
          feed.scrollTo = () => {};
        });
        const stuck = await scanDocument(page, { settleMs: 10 });
        expect(stuck.coverage.stop).toBe("blocked");
        expect(stuck.coverage.status).toBe("blocked");
      } finally {
        await page.close();
      }
    },
    timeout,
  );

  test(
    "a held dialog is verified only once it is resolved as intended",
    async () => {
      await act({ action: "navigate", url: `${base}/dialog` });
      const opened = await act({ action: "click", query: "Proceed", expect: "Proceeded" });
      expect(opened.pendingDialog).toBeTruthy();
      expect(opened.verified).toBe(false);
      expect(opened.taskCompleted).toBe(false);

      const vague = await act({ action: "dialog" });
      expect(vague.ok).toBe(false);
      expect(vague.pendingDialog).toBeTruthy();

      const answered = await act({ action: "dialog", accept: true });
      expect(answered.verified).toBe(true);
      expect(answered.stage).toBe("task_completed");

      await act({ action: "click", query: "Nothing" });
      const hollow = await act({ action: "dialog", accept: true });
      expect(hollow.ok).toBe(true);
      expect(hollow.verified).toBe(false);

      const modal = await act({ action: "click", query: "Settings", expect: "Settings panel" });
      expect(modal.dialogOpened).toBe(true);
      expect(modal.taskCompleted).toBe(false);
    },
    timeout,
  );

  test(
    "downloads and uploads are verified by the file itself",
    async () => {
      await act({ action: "navigate", url: `${base}/files` });
      await act({ action: "click", query: "Good file" });
      const good = await act({ action: "download" });
      expect(good.verified).toBe(true);
      expect(good.downloadLanded).toBe(true);
      rmSync(good.path ?? "");
      const gone = await act({ action: "download" });
      expect(gone.ok).toBe(false);
      expect(gone.verified).toBe(false);

      const empty = await act({ action: "navigate", url: `${base}/empty.txt` });
      expect(empty.verified).toBe(false);
      expect(empty.downloadFailed ?? "").toContain("empty");

      const file = join(dir, "upload.txt");
      writeFileSync(file, "payload");
      await act({ action: "navigate", url: `${base}/files` });
      const kept = await act({ action: "upload", paths: [file] });
      expect(kept.verified).toBe(true);
      expect(kept.stage).toBe("task_completed");

      await act({ action: "navigate", url: `${base}/reject` });
      const dropped = await act({ action: "upload", paths: [file] });
      expect(dropped.ok).toBe(false);
      expect(dropped.inputIssued).toBe(true);
      expect(dropped.verified).toBe(false);
    },
    timeout,
  );

  test(
    "a repaint or clock tick is not a verified effect",
    async () => {
      await act({ action: "navigate", url: `${base}/clock` });
      const tree = await act({ action: "click", query: "Repaint" });
      expect(tree.verified).toBe(false);
      expect(tree.stage).toBe("input_dispatched");

      session.setPerception("screenshot");
      try {
        await act({ action: "navigate", url: `${base}/clock` });
        const shot = await act({ action: "click", query: "Repaint" });
        expect(shot.verified).toBe(false);
        expect(shot.observedEffect?.status).not.toBe("verified");
      } finally {
        session.setPerception("tree");
      }
    },
    timeout,
  );
});
