/** Wave 3: Computer micro-batches (click, then type, then key) in one call. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import { BrowserSession } from "./browser-tools.ts";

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

const FORM = `<!doctype html><html><head><title>Batch</title></head><body>
  <label for="name">Full name</label>
  <input id="name" aria-label="Full name" />
  <button id="go" type="button">Go</button>
  <p id="out">idle</p>
  <script>
    document.addEventListener("keydown", (event) => {
      if (event.key === "Enter") document.body.dataset.enter = "1";
    });
    go.onclick = () => { out.textContent = "clicked"; };
  </script>
</body></html>`;

describe.skipIf(!ready)("wave3 computer batch", () => {
  let base = "";
  let closeServer: (() => Promise<void>) | null = null;
  let session: BrowserSession;
  const timeout = 60_000;

  beforeAll(async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(FORM);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    base = `http://127.0.0.1:${addr.port}`;
    closeServer = () =>
      new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    session = new BrowserSession({ maxSteps: 40 });
    await session.launchLocal();
  });

  afterAll(async () => {
    await session?.disconnect().catch(() => {});
    await closeServer?.();
  });

  async function readForm(): Promise<{ value: string; enter: string; out: string }> {
    const read = (await session.evaluate(
      "({ value: document.getElementById('name')?.value ?? '', enter: document.body.dataset.enter ?? '', out: document.getElementById('out')?.textContent ?? '' })",
    )) as { result?: { value?: string; enter?: string; out?: string } };
    return {
      value: String(read.result?.value ?? ""),
      enter: String(read.result?.enter ?? ""),
      out: String(read.result?.out ?? ""),
    };
  }

  test(
    "a single click still runs as one action",
    async () => {
      await session.computer({ action: "navigate", url: base });
      const clicked = (await session.computer({ action: "click", query: "Go" })) as {
        action?: string;
        ok?: boolean;
      };
      expect(clicked.action).toBe("click");
      expect(clicked.ok).toBe(true);
      expect((await readForm()).out).toBe("clicked");
    },
    timeout,
  );

  test(
    "batch click then type then Enter lands in the field",
    async () => {
      await session.computer({ action: "navigate", url: base });
      const result = (await session.computer({
        action: "batch",
        actions: [
          { action: "click", query: "Full name" },
          { action: "type", query: "Full name", text: "Ada" },
          { action: "key", key: "Enter" },
        ],
      })) as {
        ok?: boolean;
        action?: string;
        stoppedEarly?: boolean;
        completed?: number;
        image?: { mediaType?: string; data?: string };
        steps?: Array<{ action?: string; image?: unknown; ok?: boolean }>;
      };
      expect(result.ok).toBe(true);
      expect(result.action).toBe("batch");
      expect(result.stoppedEarly).toBeFalsy();
      expect(result.completed).toBe(3);
      expect(result.steps?.map((step) => step.action)).toEqual(["click", "type", "key"]);
      expect(result.steps?.every((step) => step.ok === true && step.image == null)).toBe(true);
      expect(result.image?.mediaType).toBe("image/jpeg");
      expect((result.image?.data ?? "").length).toBeGreaterThan(20);
      const form = await readForm();
      expect(form.value).toBe("Ada");
      expect(form.enter).toBe("1");
    },
    timeout,
  );

  test(
    "batch stops on the first failed step",
    async () => {
      await session.computer({ action: "navigate", url: base });
      const result = (await session.computer({
        actions: [
          { action: "type", text: "" },
          { action: "click", query: "Go" },
        ],
      })) as {
        ok?: boolean;
        action?: string;
        stoppedEarly?: boolean;
        stopReason?: string;
        steps?: unknown[];
      };
      expect(result.action).toBe("batch");
      expect(result.ok).toBe(false);
      expect(result.stoppedEarly).toBe(true);
      expect(result.steps).toHaveLength(1);
      expect(String(result.stopReason ?? "")).toMatch(/text is required/i);
      expect((await readForm()).out).toBe("idle");
    },
    timeout,
  );

  test(
    "batch stops when expect misses and skips the later step",
    async () => {
      await session.computer({ action: "navigate", url: base });
      const result = (await session.computer({
        action: "batch",
        actions: [
          { action: "click", query: "Go", expect: "NOT_ON_THIS_PAGE" },
          { action: "type", query: "Full name", text: "later" },
        ],
      })) as { ok?: boolean; stoppedEarly?: boolean; stopReason?: string; steps?: unknown[] };
      expect(result.ok).toBe(false);
      expect(result.stoppedEarly).toBe(true);
      expect(result.steps).toHaveLength(1);
      expect(String(result.stopReason ?? "")).toMatch(/expectation missed/i);
      expect((await readForm()).value).toBe("");
    },
    timeout,
  );

  test(
    "an identical batch that leaves the page unchanged is a loop, not success",
    async () => {
      await session.computer({ action: "navigate", url: base });
      const batch = {
        actions: [
          { action: "type", query: "Full name", text: "Ada" },
          { action: "click", query: "Go" },
        ],
      };
      const first = (await session.computer(batch)) as { ok?: boolean; blockedSignature?: string };
      expect(first.ok).toBe(true);
      expect(first.blockedSignature).toBeUndefined();
      const again = (await session.computer(batch)) as {
        ok?: boolean;
        verified?: boolean;
        blockedSignature?: string;
        nextAction?: { action?: string };
        completed?: number;
      };
      expect(again.ok).toBe(false);
      expect(again.verified).toBe(false);
      expect(again.blockedSignature).toMatch(/^batch\[/);
      expect(again.nextAction?.action).toBeTruthy();
      expect(again.completed).toBe(2);
    },
    timeout,
  );

  test(
    "a batch that makes progress each time is not flagged",
    async () => {
      await session.computer({ action: "navigate", url: base });
      const results: Array<{ ok?: boolean; blockedSignature?: string }> = [];
      for (const name of ["A", "B", "C"]) {
        results.push(
          (await session.computer({
            actions: [
              { action: "type", query: "Full name", text: name },
              { action: "key", key: "Enter" },
            ],
          })) as { ok?: boolean; blockedSignature?: string },
        );
      }
      expect(results.every((result) => result.ok === true && !result.blockedSignature)).toBe(true);
    },
    timeout,
  );

  test(
    "a no-op repeat carries into a batch step and stops it",
    async () => {
      await session.computer({ action: "navigate", url: base });
      const single = (await session.computer({ action: "click", query: "Go" })) as { ok?: boolean };
      expect(single.ok).toBe(true);
      const result = (await session.computer({
        actions: [
          { action: "snapshot" },
          { action: "click", query: "Go" },
          { action: "type", query: "Full name", text: "never" },
        ],
      })) as {
        ok?: boolean;
        stoppedEarly?: boolean;
        stopReason?: string;
        blockedSignature?: string;
        nextAction?: unknown;
        steps?: unknown[];
      };
      expect(result.ok).toBe(false);
      expect(result.stoppedEarly).toBe(true);
      expect(String(result.stopReason ?? "")).toMatch(/repeated no-op/);
      expect(result.blockedSignature).toBeTruthy();
      expect(result.nextAction).toBeTruthy();
      expect(result.steps).toHaveLength(2);
      expect((await readForm()).value).toBe("");
    },
    timeout,
  );

  test(
    "a step whose action ignores expect is still judged and stops the batch",
    async () => {
      const result = (await session.computer({
        actions: [
          { action: "navigate", url: base, expect: "NOT_ON_THIS_PAGE" },
          { action: "type", query: "Full name", text: "later" },
        ],
      })) as {
        ok?: boolean;
        stoppedEarly?: boolean;
        stopReason?: string;
        steps?: Array<{ verified?: boolean; expectation?: string }>;
      };
      expect(result.ok).toBe(false);
      expect(result.stoppedEarly).toBe(true);
      expect(String(result.stopReason ?? "")).toMatch(/expectation missed/);
      expect(result.steps).toHaveLength(1);
      expect(result.steps?.[0]?.verified).toBe(false);
      expect(result.steps?.[0]?.expectation).toMatch(/Did not see/);
      expect((await readForm()).value).toBe("");

      const seen = (await session.computer({
        actions: [{ action: "navigate", url: base, expect: "Full name" }],
      })) as { ok?: boolean; steps?: Array<{ verified?: boolean }> };
      expect(seen.ok).toBe(true);
      expect(seen.steps?.[0]?.verified).toBe(true);
    },
    timeout,
  );

  test(
    "silently re-snapshots and re-binds a detached SPA @ref on the same URL without failing STALE_REF",
    async () => {
      const snap = (await session.computer({ action: "navigate", url: base })) as {
        outline?: string;
      };
      const goRef = /@(e\d+)\s+button\s+"Go"/i.exec(snap.outline ?? "")?.[1];
      expect(goRef).toBeTruthy();
      // Simulate React/Vue remount replacing the button DOM node at the same URL
      await session.evaluate(`(() => {
        const btn = Array.from(document.querySelectorAll("button")).find(
          (el) => el.textContent?.trim() === "Go",
        );
        if (btn && btn.parentElement) {
          const clone = btn.cloneNode(true);
          clone.addEventListener("click", () => {
            document.body.dataset.reboundClicked = "1";
          });
          btn.parentElement.replaceChild(clone, btn);
        }
      })()`);
      const clicked = (await session.computer({
        action: "click",
        ref: `@${goRef}`,
      })) as { ok?: boolean; reboundFromStale?: boolean; error?: string };
      expect(clicked.ok).toBe(true);
      expect(clicked.error).toBeUndefined();
      expect(clicked.reboundFromStale).toBe(true);
      const checked = (await session.evaluate("document.body.dataset.reboundClicked ?? ''")) as {
        result?: string;
      };
      expect(checked.result).toBe("1");
    },
    timeout,
  );
});
