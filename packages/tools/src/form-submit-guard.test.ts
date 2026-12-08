/**
 * BrowserSession wiring for the form harness: verified flags, password redaction,
 * and the submit guard (failed values still block, intent is per origin and spent
 * once a submit goes ahead).
 * Run: bun test src/form-submit-guard.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import { BrowserSession } from "./browser-tools.ts";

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

const sent = `<p id="out"></p><script>document.querySelector("form").addEventListener("submit",(e)=>{e.preventDefault();out.textContent="sent"})</script>`;

const pages: Record<string, string> = {
  "/form": `<!doctype html><title>Contact</title><form>
    <label>Full name <input id="name"></label>
    <label>Email <input id="email" type="email"></label>
    <button type="submit">Submit</button></form>${sent}`,
  "/trunc": `<!doctype html><title>Short</title><form>
    <label>Full name <input id="name"></label>
    <button type="submit">Submit</button></form>${sent}
    <script>const field=document.getElementById("name");for (const type of ["input","change"]) field.addEventListener(type,()=>{field.value=field.value.slice(0,4)})</script>`,
  "/step1": `<!doctype html><title>Step 1</title><form><label>Full name <input id="name"></label></form>`,
  "/step2": `<!doctype html><title>Step 2</title><form>
    <label>Email <input id="email" type="email"></label>
    <button type="submit">Submit</button></form>${sent}`,
  "/login": `<!doctype html><title>Login</title><form>
    <label>Email <input id="email" type="email"></label>
    <label>Password <input id="pw" type="password"></label></form>`,
};

function serve(): Promise<{ server: Server; base: string }> {
  const server = createServer((req, res) => {
    const body = pages[new URL(req.url ?? "/", "http://local").pathname];
    res.writeHead(body ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(body ?? "not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

type Result = {
  ok?: boolean;
  verified?: boolean;
  error?: string;
  mismatches?: Array<{ label: string; expected: string; actual: string; missing?: boolean }>;
  results?: Array<{ ok: boolean; label: string }>;
  fields?: Array<{ label: string; value: string }>;
};

describe.skipIf(!ready)("form harness in BrowserSession", () => {
  let siteA: { server: Server; base: string };
  let siteB: { server: Server; base: string };

  beforeAll(async () => {
    siteA = await serve();
    siteB = await serve();
  });

  afterAll(() => {
    siteA?.server.close();
    siteB?.server.close();
  });

  async function withSession(run: (session: BrowserSession) => Promise<void>): Promise<void> {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const session = new BrowserSession();
    await session.attachPageForTests(page);
    try {
      await run(session);
    } finally {
      await session.disconnect().catch(() => {});
      await browser.close().catch(() => {});
    }
  }

  const call = async (session: BrowserSession, request: Record<string, unknown>) =>
    (await session.computer(request as Parameters<BrowserSession["computer"]>[0])) as Result;

  const outText = async (session: BrowserSession) =>
    String(
      ((await session.evaluate("document.getElementById('out')?.textContent ?? ''")) as {
        result?: unknown;
      }).result ?? "",
    );

  test("a drifted value blocks submit until fixed, and a submit spends the intent", async () => {
    await withSession(async (session) => {
      await call(session, { action: "navigate", url: `${siteA.base}/form` });
      const filled = await call(session, {
        action: "fill_form",
        mapping: { "Full name": "Ada Lovelace", Email: "ada@example.com" },
      });
      expect(filled.ok).toBe(true);
      expect(filled.verified).toBe(true);

      await session.evaluate("document.getElementById('name').value = 'Ada'");
      const blocked = await call(session, { action: "click", query: "Submit" });
      expect(blocked.ok).toBe(false);
      expect(blocked.verified).toBe(false);
      expect(blocked.error).toContain("submit blocked");
      expect(blocked.error).toContain("Fix them with set_field/fill_form");
      expect(blocked.mismatches).toEqual([{ label: "Full name", expected: "Ada Lovelace", actual: "Ada" }]);
      expect(await outText(session)).toBe("");

      const fixed = await call(session, { action: "set_field", query: "Full name", text: "Ada Lovelace" });
      expect(fixed.ok).toBe(true);
      expect(fixed.verified).toBe(true);
      const submitted = await call(session, { action: "click", query: "Submit" });
      expect(submitted.error ?? "").not.toContain("submit blocked");
      expect(await outText(session)).toBe("sent");

      await session.evaluate("document.getElementById('name').value = 'Someone else'; out.textContent = ''");
      const again = await call(session, { action: "click", query: "Submit" });
      expect(again.error ?? "").not.toContain("submit blocked");
      expect(await outText(session)).toBe("sent");
    });
  }, 60_000);

  test("a value that never stuck still blocks submit; allowSubmitMismatch overrides", async () => {
    await withSession(async (session) => {
      await call(session, { action: "navigate", url: `${siteA.base}/trunc` });
      const set = await call(session, { action: "set_field", query: "Full name", text: "Udit Awasthi" });
      expect(set.ok).toBe(false);
      expect(set.verified).toBe(false);

      const blocked = await call(session, { action: "click", query: "Submit" });
      expect(blocked.error).toContain("submit blocked");
      expect(blocked.mismatches).toEqual([{ label: "Full name", expected: "Udit Awasthi", actual: "Udit" }]);

      const forced = await call(session, { action: "click", query: "Submit", allowSubmitMismatch: true });
      expect(forced.error ?? "").not.toContain("submit blocked");
      expect(await outText(session)).toBe("sent");
    });
  }, 60_000);

  test("fields from an earlier step are reported missing, and other origins are not guarded", async () => {
    await withSession(async (session) => {
      await call(session, { action: "navigate", url: `${siteA.base}/step1` });
      expect((await call(session, { action: "set_field", query: "Full name", text: "Ada" })).ok).toBe(true);
      await call(session, { action: "navigate", url: `${siteA.base}/step2` });
      const blocked = await call(session, { action: "click", query: "Submit" });
      expect(blocked.mismatches).toEqual([{ label: "Full name", expected: "Ada", actual: "", missing: true }]);
      expect(blocked.error).toContain("not on this page");
      expect(blocked.error).toContain("allowSubmitMismatch:true");

      await call(session, { action: "navigate", url: `${siteB.base}/form` });
      const elsewhere = await call(session, { action: "click", query: "Submit" });
      expect(elsewhere.error ?? "").not.toContain("submit blocked");
      expect(await outText(session)).toBe("sent");
    });
  }, 60_000);

  test("form_model and fill_form never return a password", async () => {
    await withSession(async (session) => {
      await call(session, { action: "navigate", url: `${siteA.base}/login` });
      const filled = await call(session, {
        action: "fill_form",
        mapping: { Email: "ada@example.com", Password: "s3cret-value" },
      });
      expect(filled.ok).toBe(true);
      expect(filled.results?.every((row) => row.ok)).toBe(true);
      expect(JSON.stringify(filled)).not.toContain("s3cret-value");
      const model = await call(session, { action: "form_model" });
      expect(JSON.stringify(model)).not.toContain("s3cret-value");
      expect(model.fields?.find((field) => field.label === "Email")?.value).toBe("ada@example.com");
      const typed = (await session.evaluate("document.getElementById('pw').value")) as { result?: unknown };
      expect(typed.result).toBe("s3cret-value");
    });
  }, 60_000);
});
