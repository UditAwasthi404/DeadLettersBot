/** Final reliability pass: held dialogs, honest navigation, tree-numbered marks, typed text that lands. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import type { AxRef } from "./a11y-snapshot.ts";
import { BrowserSession, swapDomRefs } from "./browser-tools.ts";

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

function axRef(ref: string, role: string, name: string): AxRef {
  return { ref, snapshotId: "s1", role, name, value: "", states: [], frameIndex: 0 };
}

describe("swapDomRefs", () => {
  const refs = [axRef("@e1", "button", "Alpha"), axRef("@e2", "button", "Other")];

  test("drops the DOM list and moves a stuck alternate onto the tree ref with that name", () => {
    const row = swapDomRefs(
      {
        ok: false,
        elements: [{ id: "e4", name: "Other" }],
        alternate: { ref: "e4", name: "Other", mark: 4 },
        nextAction: { action: "click", ref: "@e4", mark: 4 },
        target: { ref: "e3", name: "Alpha", role: "button" },
      },
      refs,
    );
    expect(row.elements).toBeUndefined();
    expect(row.alternate).toEqual({ ref: "@e2", name: "Other", mark: 2 });
    expect(row.nextAction).toEqual({ action: "click", ref: "@e2", mark: 2 });
    expect(row.target).toEqual({ ref: "@e1", name: "Alpha", role: "button" });
  });

  test("a DOM ref with no tree match becomes a snapshot instead of a wrong-control click", () => {
    const row = swapDomRefs(
      {
        alternate: { ref: "e9", name: "Hidden link", mark: 9 },
        nextAction: { action: "click", ref: "@e9", mark: 9 },
        target: { ref: "e9", name: "Hidden link" },
      },
      refs,
    );
    expect(row.alternate).toBeUndefined();
    expect(row.nextAction).toEqual({ action: "snapshot" });
    expect(row.target).toEqual({ name: "Hidden link" });
  });

  test("ref-free recovery steps pass through", () => {
    const row = swapDomRefs({ nextAction: { action: "scroll", direction: "down", delta: 480 } }, refs);
    expect(row.nextAction).toEqual({ action: "scroll", direction: "down", delta: 480 });
  });
});

const DIALOG_PAGE = `<!doctype html><html><head><title>Inbox</title></head><body>
<button id="archive" type="button">Archive</button>
<button id="toggle" type="button">Toggle</button>
<button id="other" type="button">Other</button>
<p id="outcome">idle</p>
<script>
  const outcome = document.getElementById("outcome");
  archive.onclick = () => setTimeout(() => {
    outcome.textContent = confirm("Archive this item?") ? "Archived" : "Kept";
  }, 300);
  toggle.onclick = () => { outcome.textContent = confirm("Proceed?") ? "Toggled" : "Not toggled"; };
  other.onclick = () => { outcome.textContent = "Other clicked"; };
</script>
</body></html>`;

const MARKS_PAGE = `<!doctype html><html><head><title>Marks</title></head><body>
<div aria-hidden="true"><a href="#one">Hidden one</a> <a href="#two">Hidden two</a></div>
<button type="button">Alpha</button>
<button type="button">Beta</button>
<button type="button">Gamma</button>
<div style="height:1600px"></div>
</body></html>`;

const CHAT_PAGE = `<!doctype html><html><head><title>Chat</title></head><body>
<label for="msg">Message</label>
<textarea id="msg" aria-label="Message"></textarea>
<ul id="log"></ul>
<label for="color">Color</label>
<select id="color" aria-label="Color"><option value="r">Red</option><option value="g">Green</option></select>
<div id="card" role="button" tabindex="0">Card</div>
<label for="code">Code</label>
<input id="code" aria-label="Code" />
<p>alpha beta gamma</p>
<script>
  const code = document.getElementById("code");
  code.addEventListener("input", () => setTimeout(() => { code.value = ""; }, 0));
  code.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const item = document.createElement("li");
    item.textContent = "code:" + code.value;
    log.appendChild(item);
  });
  msg.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (!msg.value.trim()) return;
    const item = document.createElement("li");
    item.textContent = msg.value;
    log.appendChild(item);
    msg.value = "";
  });
</script>
</body></html>`;

interface Row {
  ok?: boolean;
  action?: string;
  error?: string;
  message?: string;
  verified?: boolean;
  hint?: string;
  url?: string;
  diff?: string;
  outline?: string;
  elements?: unknown;
  image?: { mediaType?: string };
  httpStatus?: number;
  tabId?: string;
  download?: unknown;
  resolved?: boolean;
  stoppedEarly?: boolean;
  pendingDialog?: { type?: string; message?: string };
  nextAction?: { action?: string };
  steps?: Row[];
  matches?: Array<{ ref?: string; name?: string }>;
}

describe.skipIf(!ready)("reliability pass (browser)", () => {
  let base = "";
  let refusedUrl = "";
  let closeServer: (() => Promise<void>) | null = null;
  let session: BrowserSession;
  const timeout = 90_000;

  beforeAll(async () => {
    const server = createServer((req, res) => {
      const path = (req.url ?? "/").split("?")[0];
      if (path === "/nocontent") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (path === "/file") {
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": "attachment; filename=report.csv",
        });
        res.end("a,b\n1,2\n");
        return;
      }
      if (path === "/missing") {
        res.writeHead(404, { "Content-Type": "text/html" });
        res.end("<!doctype html><title>Not Found</title><h1>Not Found</h1><p>No page lives at this address.</p>");
        return;
      }
      const body = path === "/marks" ? MARKS_PAGE : path === "/chat" ? CHAT_PAGE : DIALOG_PAGE;
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    closeServer = () =>
      new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    refusedUrl = `http://127.0.0.1:${(probe.address() as AddressInfo).port}/`;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    session = new BrowserSession({ maxSteps: 120 });
    await session.launchLocal();
  });

  afterEach(async () => {
    if (!session) return;
    const probe = await session.captureVerifierProbe().catch(() => null);
    if (!probe?.pendingDialog) return;
    await session.computer({ action: "dialog", accept: false }).catch(() => undefined);
  });

  afterAll(async () => {
    await session?.disconnect().catch(() => {});
    await closeServer?.();
  });

  async function act(args: Record<string, unknown>): Promise<Row> {
    return (await session.computer(args)) as Row;
  }

  async function read(expression: string): Promise<unknown> {
    return ((await session.evaluate(expression)) as { result?: unknown }).result;
  }

  async function refFor(name: string): Promise<string> {
    const found = await act({ action: "find", query: name });
    const refs = (found.matches ?? []).filter((match) => match.ref);
    return refs.find((match) => match.name === name)?.ref ?? refs[0]?.ref ?? "";
  }

  test(
    "a confirm that opens after the click returns at once and blocks other actions until answered",
    async () => {
      await act({ action: "navigate", url: `${base}/dialog` });
      const started = Date.now();
      const clicked = await act({ action: "click", query: "Archive" });
      expect(Date.now() - started).toBeLessThan(8_000);
      expect(clicked.pendingDialog?.type).toBe("confirm");
      expect(clicked.verified).toBe(false);

      const blockedAt = Date.now();
      const blocked = await act({ action: "click", query: "Other" });
      expect(Date.now() - blockedAt).toBeLessThan(2_000);
      expect(blocked.ok).toBe(false);
      expect(blocked.error ?? "").toMatch(/^DIALOG_PENDING/);
      expect(blocked.nextAction?.action).toBe("dialog");

      const answered = await act({ action: "dialog", accept: true });
      expect(answered.ok).toBe(true);
      expect(answered.verified).toBe(true);
      expect(answered.diff ?? "").not.toBe("no change");
      expect(await read("document.getElementById('outcome').textContent")).toBe("Archived");

      const after = await act({ action: "click", query: "Other" });
      expect(after.ok).toBe(true);
      expect(await read("document.getElementById('outcome').textContent")).toBe("Other clicked");
    },
    timeout,
  );

  test(
    "a confirm opened inside the click handler is answered and reported verified",
    async () => {
      await act({ action: "navigate", url: `${base}/dialog` });
      const clicked = await act({ action: "click", query: "Toggle" });
      expect(clicked.pendingDialog?.message).toBe("Proceed?");
      const dismissed = await act({ action: "dialog", accept: false });
      expect(dismissed.ok).toBe(true);
      expect(dismissed.verified).toBe(true);
      expect(await read("document.getElementById('outcome').textContent")).toBe("Not toggled");
    },
    timeout,
  );

  test(
    "a batch stops at a held dialog instead of running the next step behind it",
    async () => {
      await act({ action: "navigate", url: `${base}/dialog` });
      const batch = await act({
        action: "batch",
        actions: [
          { action: "click", query: "Archive" },
          { action: "click", query: "Other" },
        ],
      });
      expect(batch.stoppedEarly).toBe(true);
      expect(batch.pendingDialog?.type).toBe("confirm");
      const answered = await act({ action: "dialog", accept: false });
      expect(answered.ok).toBe(true);
      expect(await read("document.getElementById('outcome').textContent")).toBe("Kept");
    },
    timeout,
  );

  test(
    "navigation that never left the old page is not reported as a landing",
    async () => {
      await act({ action: "navigate", url: `${base}/dialog` });
      const empty = await act({ action: "navigate", url: `${base}/nocontent` });
      expect(empty.ok).toBe(false);
      expect(empty.verified).toBe(false);
      expect(empty.error ?? "").toMatch(/ERR_ABORTED/);

      const refusedAt = Date.now();
      const refused = await act({ action: "navigate", url: refusedUrl });
      expect(refused.ok).toBe(false);
      expect(refused.verified).toBe(false);
      expect(refused.error ?? "").toMatch(/ERR_/);
      // The error page has no controls; it must not burn the full content wait.
      expect(Date.now() - refusedAt).toBeLessThan(8_000);

      const tabAt = Date.now();
      const tab = await act({ action: "new_tab", url: `${base}/nocontent` });
      expect(tab.ok).toBe(false);
      expect(tab.tabId).toBeTruthy();
      expect(tab.error ?? "").toMatch(/ERR_ABORTED/);
      expect(Date.now() - tabAt).toBeLessThan(8_000);
    },
    timeout,
  );

  test(
    "a download and an HTTP error page are labeled as such",
    async () => {
      await act({ action: "navigate", url: `${base}/dialog` });
      const file = await act({ action: "navigate", url: `${base}/file` });
      expect(file.ok).toBe(true);
      expect(file.download).toBeTruthy();
      expect(file.hint ?? "").toMatch(/download/i);

      const missingAt = Date.now();
      const missing = await act({ action: "navigate", url: `${base}/missing` });
      expect(missing.ok).toBe(true);
      expect(missing.httpStatus).toBe(404);
      expect(missing.verified).toBe(false);
      expect(missing.hint ?? "").toMatch(/HTTP 404/);
      expect(missing.download).toBeUndefined();
      expect(Date.now() - missingAt).toBeLessThan(8_000);
    },
    timeout,
  );

  test(
    "tree-mode screenshots paint each @eN badge on the control that ref resolves to",
    async () => {
      await act({ action: "navigate", url: `${base}/marks` });
      const shot = await act({ action: "screenshot" });
      expect(shot.ok).toBe(true);
      expect(shot.image?.mediaType).toBe("image/jpeg");
      expect(shot.elements).toBeUndefined();
      expect(shot.outline ?? "").toContain("Alpha");
      const badges = (await read(`[...document.querySelectorAll("#__kitty_marks > div")].map((badge) => {
        const x = parseFloat(badge.style.left) + 4;
        const y = parseFloat(badge.style.top) + 4;
        const hit = document.elementsFromPoint(x, y).find((node) => !node.closest("#__kitty_marks"));
        return { ref: badge.textContent, under: (hit?.textContent || "").trim() };
      })`)) as Array<{ ref: string; under: string }>;
      for (const name of ["Alpha", "Beta", "Gamma"]) {
        const ref = await refFor(name);
        expect(ref).toMatch(/^@e\d+$/);
        expect(badges.find((badge) => badge.ref === ref)?.under).toBe(name);
      }
      expect(badges.some((badge) => badge.under.startsWith("Hidden"))).toBe(false);

      const scrolled = await act({ action: "scroll", direction: "down", px: 200 });
      expect(scrolled.elements).toBeUndefined();
      expect(typeof scrolled.outline).toBe("string");
    },
    timeout,
  );

  test(
    "tree type with submit presses Enter after the text lands",
    async () => {
      await act({ action: "navigate", url: `${base}/chat` });
      const sent = await act({ action: "type", ref: await refFor("Message"), text: "hello there", submit: true });
      expect(sent.error).toBeUndefined();
      expect(sent.ok).toBe(true);
      expect(await read("[...document.querySelectorAll('#log li')].map((li) => li.textContent)")).toEqual([
        "hello there",
      ]);
      expect(await read("document.getElementById('msg').value")).toBe("");
    },
    timeout,
  );

  test(
    "tree type with submit does not press Enter on a field that wiped the text",
    async () => {
      await act({ action: "navigate", url: `${base}/chat` });
      const wiped = await act({ action: "type", ref: await refFor("Code"), text: "123456", submit: true });
      expect(wiped.ok).toBe(false);
      expect(wiped.error ?? "").toMatch(/^TYPE_MISSED/);
      expect(await read("document.querySelectorAll('#log li').length")).toBe(0);
    },
    timeout,
  );

  test(
    "tree type into a non-field and select of a missing option fail loudly",
    async () => {
      await act({ action: "navigate", url: `${base}/chat` });
      const card = await act({ action: "type", ref: await refFor("Card"), text: "nope" });
      expect(card.ok).toBe(false);
      expect(card.error ?? "").toMatch(/^TYPE_MISSED/);

      const color = await refFor("Color");
      const picked = await act({ action: "select", ref: color, text: "green" });
      expect(picked.error).toBeUndefined();
      expect(await read("document.getElementById('color').value")).toBe("g");
      const missing = await act({ action: "select", ref: color, text: "Purple" });
      expect(missing.ok).toBe(false);
      expect(missing.error ?? "").toMatch(/^SELECT_MISSED/);
    },
    timeout,
  );

  test(
    "screenshot-path type with submit into a clearing composer reports ok once",
    async () => {
      await act({ action: "navigate", url: `${base}/chat` });
      await act({ action: "focus", ref: await refFor("Message") });
      const sent = await act({ action: "type", text: "second message", submit: true });
      expect(sent.ok).toBe(true);
      expect(sent.message ?? "").not.toMatch(/did not land/);
      expect(await read("[...document.querySelectorAll('#log li')].map((li) => li.textContent)")).toEqual([
        "second message",
      ]);
    },
    timeout,
  );

  test(
    "text already on the page does not count as typed when no field has focus",
    async () => {
      await act({ action: "navigate", url: `${base}/chat` });
      await read("document.activeElement && document.activeElement.blur && document.activeElement.blur()");
      const typed = await act({ action: "type", text: "alpha beta" });
      expect(typed.ok).toBe(false);
      expect(typed.message ?? "").toMatch(/did not land/);
    },
    timeout,
  );
});
