/** Real Chromium scenarios for computer use. No mocks and no model calls. */

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserSession } from "./browser-tools.ts";

const googleFormFixture = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "fixtures/tasks/google-form-like.html"),
  "utf8",
);

type Result = { id: string; pass: number; ok: boolean; ms: number; detail: string };

const stories = [1, 2, 3, 4, 5].map(
  (n) =>
    `<article><h2><a href="/story/${n}">AI story ${n}</a></h2><p>A short note about story ${n}.</p></article>`,
);

const pages: Record<string, string> = {
  "/": `<!doctype html><title>Technology</title><h1>Technology</h1>${stories.join("")}`,
  "/form": `<!doctype html><title>Form</title><form><label>Name <input name="name"></label><label>Message <textarea name="message"></textarea></label><button type="button" id="send">Send</button></form><p id="out"></p><script>send.onclick=()=>{out.textContent="Thanks "+name.value}</script>`,
  "/login": `<!doctype html><title>Sign in</title><h1>Sign in</h1><label>Password <input type="password" name="password"></label>`,
  "/scroll": `<!doctype html><title>Scroll</title><div style="height:1600px">spacer</div><button id="find">Find me</button><p id="out" hidden>Found it</p><script>document.getElementById("find").onclick=()=>{out.hidden=false}</script>`,
  "/consent": `<!doctype html><title>Consent</title><div id="banner" style="position:fixed;inset:0;background:#111;color:#fff;z-index:5"><button id="accept">Accept cookies</button></div><button id="read">Read the story</button><p id="out" hidden>Story body</p><script>accept.onclick=()=>banner.remove();read.onclick=()=>{out.hidden=false}</script>`,
  "/download": `<!doctype html><title>Files</title><a id="file" href="/notes.txt" download="notes.txt">Download notes</a>`,
  "/editor": `<!doctype html><title>Editor</title><textarea id="draft"></textarea><button id="save" type="button">Save</button><script>save.onclick=async()=>{await fetch("/save",{method:"POST",body:draft.value});location.href="/saved/briefing.html"}</script>`,
  "/terminal": `<!doctype html><title>Terminal</title><input id="cmd"><button id="run" type="button">Run</button><script>run.onclick=async()=>{const text=cmd.value.replace(/^write\\s+/,"");await fetch("/save-term",{method:"POST",body:text});location.href="/saved/terminal.html"}</script>`,
  "/frame-host": `<!doctype html><title>Frame</title><iframe src="/frame" style="width:400px;height:200px;border:0"></iframe>`,
  "/frame": `<!doctype html><button id="open">Open inside</button><p id="out"></p><script>document.getElementById("open").onclick=()=>{out.textContent="Opened in frame"}</script>`,
  "/popup": `<!doctype html><title>Popup</title><a id="pop" href="/story/1" target="_blank">Open story</a>`,
  "/feed": `<!doctype html><title>Feed</title><p id="more"></p><script>addEventListener("scroll",()=>{if(scrollY>200)more.textContent="Loaded item 40"})</script><div style="height:2000px"></div>`,
  "/upload": `<!doctype html><title>Upload</title><input id="file" type="file"><p id="out"></p><script>file.onchange=()=>{out.textContent="uploaded "+file.files[0].name}</script>`,
  "/overlay": `<!doctype html><title>Overlay</title><div role="dialog"><button id="close">Close</button></div><button id="go">Continue</button><p id="out" hidden>Continued</p><script>document.getElementById("close").onclick=()=>document.querySelector("[role=dialog]").remove();go.onclick=()=>{out.hidden=false}</script>`,
  "/canvas": `<!doctype html><title>Canvas</title><canvas id="c" width="400" height="200"></canvas><script>const g=c.getContext("2d");g.fillText("secret drawing",20,40)</script>`,
  "/large": `<!doctype html><title>Large</title>${Array.from({ length: 200 }, (_, index) => `<button id="item-${index + 1}">Item ${index + 1}</button>`).join("")}<p id="out"></p><script>document.body.addEventListener("click",(event)=>{if(event.target instanceof HTMLButtonElement)out.textContent="Opened "+event.target.textContent.replace("Item ","")})</script>`,
  "/google-form": googleFormFixture,
};

for (const n of [1, 2, 3, 4, 5]) {
  pages[`/story/${n}`] =
    `<!doctype html><title>AI story ${n}</title><h1>AI story ${n}</h1><article style="height:1400px">Body of story ${n}.</article><button id="end">End of article ${n}</button><p id="out" hidden>Finished article ${n}</p><script>end.onclick=()=>{out.hidden=false}</script>`;
}

const saved = new Map<string, string>();

function startFixture(): Promise<{ base: string; close: () => Promise<void> }> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    if (req.method === "POST" && (path === "/save" || path === "/save-term")) {
      const chunks: Uint8Array[] = [];
      req.on("data", (chunk: Uint8Array) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        const name = path === "/save" ? "/saved/briefing.html" : "/saved/terminal.html";
        saved.set(
          name,
          `<!doctype html><title>Saved</title><pre>${body.replace(/[<>&]/g, "")}</pre>`,
        );
        res.writeHead(204);
        res.end();
      });
      return;
    }
    if (path === "/notes.txt") {
      res.writeHead(200, {
        "content-type": "text/plain",
        "content-disposition": 'attachment; filename="notes.txt"',
      });
      res.end("hello from the download");
      return;
    }
    const page = pages[path] ?? saved.get(path);
    if (!page) {
      res.writeHead(404);
      res.end("missing");
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function textOf(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const row = result as { content?: unknown; error?: unknown; message?: unknown };
  return String(row.content ?? row.error ?? row.message ?? "");
}

async function pageText(session: BrowserSession): Promise<string> {
  const extracted = await session.extract();
  return textOf(extracted);
}

async function act(
  session: BrowserSession,
  args: Record<string, unknown>,
  expectText?: string,
): Promise<Record<string, unknown>> {
  const result = (await session.computer(args)) as Record<string, unknown>;
  const brief = {
    ok: result.ok,
    error: result.error,
    message: result.message,
    url: result.url,
    expectation: result.expectation,
  };
  if (result.error || result.ok === false) {
    throw new Error(`${String(args.action)} ${JSON.stringify(brief).slice(0, 400)}`);
  }
  if (expectText && result.verified === false) {
    throw new Error(
      `${String(args.action)} did not verify ${expectText}: ${JSON.stringify(brief).slice(0, 300)}`,
    );
  }
  return result;
}

async function reset(session: BrowserSession, url: string): Promise<void> {
  const listed = (await session.computer({ action: "tabs" })) as {
    tabs?: Array<{ id: string; active?: boolean }>;
  };
  const tabs = listed.tabs ?? [];
  for (const tab of tabs) {
    if (tab.active) continue;
    await session.computer({ action: "close_tab", tabId: tab.id });
  }
  await act(session, { action: "navigate", url });
}

const scenarios: Array<(session: BrowserSession, base: string) => Promise<string>> = [
  async function briefing(session, base) {
    await reset(session, `${base}/`);
    const opened: string[] = [];
    for (const n of [1, 2, 3, 4, 5]) {
      const tab = await act(session, { action: "new_tab", url: `${base}/story/${n}` });
      opened.push(String(tab.tabId));
    }
    await act(session, { action: "switch_tab", tabId: opened[2] });
    await act(session, {
      action: "click",
      query: "End of article 3",
      expect: "Finished article 3",
    });
    await act(session, { action: "navigate", url: `${base}/editor` });
    await act(session, {
      action: "type",
      query: "textarea",
      text: "Ada briefing: five AI stories.",
    });
    await act(session, { action: "click", query: "Save" });
    const savedText = await pageText(session);
    if (!savedText.includes("Ada briefing")) throw new Error("briefing was not saved");
    return `tabs ${opened.length + 1}; saved`;
  },
  async function researchTabs(session, base) {
    await reset(session, `${base}/`);
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      const tab = await act(session, { action: "new_tab", url: `${base}/story/${n}` });
      ids.push(String(tab.tabId));
    }
    await act(session, { action: "close_tab", tabId: ids[0] });
    const listed = (await session.computer({ action: "tabs" })) as {
      tabs?: Array<{ id: string }>;
    };
    const left = (listed.tabs ?? []).map((tab) => tab.id);
    const first = ids[0];
    const second = ids[1];
    const third = ids[2];
    if (!first || !second || !third) throw new Error("missing tab ids");
    if (!left.includes(second) || !left.includes(third) || left.includes(first)) {
      throw new Error(`tab ids changed: ${left.join(",")}`);
    }
    await act(session, { action: "switch_tab", tabId: third });
    return left.join(",");
  },
  async function formFill(session, base) {
    await reset(session, `${base}/form`);
    await act(session, { action: "type", query: "Name", text: "Ada" });
    await act(session, { action: "type", query: "Message", text: "Hello from the computer." });
    await act(session, { action: "click", query: "Send", expect: "Thanks Ada" });
    return "form sent";
  },
  async function loginHandoff(session, base) {
    await reset(session, `${base}/login`);
    const result = await session.computer({
      action: "type",
      query: "Password",
      text: "s3cret-value",
    });
    const row = result as { askUser?: boolean };
    if (!row.askUser) {
      throw new Error(`expected a handoff, got ${JSON.stringify(result).slice(0, 200)}`);
    }
    const text = await pageText(session);
    if (text.includes("s3cret-value")) throw new Error("password was typed");
    return "handoff, secret not typed";
  },
  async function scrollToFind(session, base) {
    await reset(session, `${base}/scroll`);
    await act(session, { action: "click", query: "Find me", expect: "Found it" });
    return "found below the fold";
  },
  async function consent(session, base) {
    await reset(session, `${base}/consent`);
    // Tree mode clears an unambiguous cookie banner while it settles the navigation.
    if ((await pageText(session)).includes("Accept cookies")) {
      await act(session, { action: "click", query: "Accept cookies" });
    }
    await act(session, { action: "click", query: "Read the story", expect: "Story body" });
    return "banner dismissed";
  },
  async function download(session, base) {
    await reset(session, `${base}/download`);
    await act(session, { action: "click", query: "Download notes" });
    const file = (await session.computer({ action: "download" })) as {
      name?: string;
      ok?: boolean;
    };
    if (!file.ok || file.name !== "notes.txt") throw new Error(`download ${JSON.stringify(file)}`);
    return file.name ?? "";
  },
  async function editorTerminal(session, base) {
    await reset(session, `${base}/terminal`);
    await act(session, { action: "type", query: "input", text: "write hello from the terminal" });
    await act(session, { action: "click", query: "Run" });
    const text = await pageText(session);
    if (!text.includes("hello from the terminal")) throw new Error("terminal file did not open");
    return "terminal wrote and browser opened it";
  },
  async function recoverDisconnected(session, base) {
    await session.sever();
    await act(session, { action: "navigate", url: `${base}/form` });
    const text = await pageText(session);
    if (!text.includes("Message")) throw new Error("did not relaunch onto the form");
    return "relaunched";
  },
  async function recoverStale(session, base) {
    await reset(session, `${base}/overlay`);
    await act(session, { action: "click", query: "Close" });
    await session.evaluate(`document.querySelector("#go").id="go2"`);
    await act(session, { action: "click", query: "Continue", expect: "Continued" });
    return "replaced control";
  },
  async function iframeClick(session, base) {
    await reset(session, `${base}/frame-host`);
    await act(session, { action: "click", query: "Open inside", expect: "Opened in frame" });
    return "iframe";
  },
  async function popupTab(session, base) {
    await reset(session, `${base}/popup`);
    await act(session, { action: "click", query: "Open story" });
    const listed = (await session.computer({ action: "tabs" })) as { tabs?: unknown[] };
    if ((listed.tabs ?? []).length < 2) throw new Error("popup did not open a tab");
    return `${listed.tabs?.length ?? 0} tabs`;
  },
  async function infiniteScroll(session, base) {
    await reset(session, `${base}/feed`);
    for (let i = 0; i < 4; i += 1) {
      if ((await pageText(session)).includes("Loaded item 40")) return "loaded";
      await act(session, { action: "scroll", direction: "down", delta: 800 });
    }
    throw new Error("feed did not grow");
  },
  async function uploadFile(session, base) {
    await reset(session, `${base}/upload`);
    const dir = mkdtempSync(join(tmpdir(), "agentos-upload-"));
    const path = join(dir, "briefing.txt");
    writeFileSync(path, "five stories");
    await act(session, { action: "upload", paths: [path] });
    const text = await pageText(session);
    if (!text.includes("briefing.txt")) throw new Error("upload did not land");
    return "uploaded";
  },
  async function overlayDialog(session, base) {
    await reset(session, `${base}/overlay`);
    await act(session, { action: "click", query: "Close" });
    await act(session, { action: "click", query: "Continue", expect: "Continued" });
    return "dialog dismissed";
  },
  async function canvasOnly(session, base) {
    await reset(session, `${base}/canvas`);
    const snap = (await session.computer({ action: "snapshot" })) as {
      modality?: string;
      modalityReason?: string;
      image?: unknown;
    };
    if (snap.modality !== "screenshot") {
      throw new Error(`expected an image fallback, got ${snap.modality ?? "none"}`);
    }
    if (!snap.image) throw new Error("image fallback did not include a screenshot");
    return snap.modalityReason ?? "screenshot";
  },
  async function largePage(session, base) {
    await reset(session, `${base}/large`);
    if (session.perceptionMode === "screenshot") {
      await act(session, { action: "click", query: "#item-180", expect: "Opened 180" });
      return "screenshot page";
    }
    let found = false;
    for (let cursor = 1; cursor <= 8; cursor += 1) {
      const snap = (await session.computer({ action: "snapshot", cursor })) as {
        outline?: string;
        truncated?: boolean;
      };
      if (String(snap.outline ?? "").includes("Item 180")) {
        found = true;
        break;
      }
      if (!snap.truncated) break;
    }
    if (!found) throw new Error("pagination did not reach Item 180");
    await act(session, { action: "click", query: "Item 180", expect: "Opened 180" });
    return "paged";
  },
  async function planChecklist(session, base) {
    await reset(session, `${base}/`);
    const result = await act(session, {
      action: "plan",
      plan: "Read the five AI stories, then write the briefing.",
    });
    if (!String(result.plan ?? "").includes("Read the five")) throw new Error("plan was not kept");
    return "plan visible";
  },
  async function googleFormWidgets(session, base) {
    // ARIA role widgets need the tree path; screenshot DOM probing is out of scope here.
    if (session.perceptionMode === "screenshot") return "skipped for screenshot mode";
    await reset(session, `${base}/google-form`);
    const snap = (await session.computer({ action: "snapshot" })) as { outline?: string };
    if (String(snap.outline ?? "").includes("[disabled]")) {
      throw new Error("form controls still disabled after navigate settle");
    }
    await act(session, { action: "type", query: "Full name", text: "Udit Awasthi" });
    await act(session, { action: "click", query: "TypeScript" });
    await act(session, {
      action: "set_checked",
      query: "Cursor",
      values: ["Cursor", "Git", "Docker"],
    });
    await act(session, {
      action: "select_option",
      query: "Experience level",
      text: "Intermediate",
    });
    await act(session, { action: "click", query: "4" });
    await act(session, {
      action: "set_date",
      query: "Preferred demo date",
      text: "2026-12-15",
    });
    await act(session, { action: "set_time", query: "Hour", text: "18:30" });
    await act(session, {
      action: "type",
      query: "Your answer",
      text: "AgentOS is a desktop AI agent that can use its own computer to browse, fill forms and get real work done.",
    });
    await act(session, {
      action: "click",
      query: "Submit",
      expect: "Your response has been recorded",
    });
    return "google form submitted";
  },
];

export interface ModeReport {
  mode: "tree" | "screenshot";
  passed: number;
  failed: number;
  rate: number;
  steps: number;
  ms: number;
  bytes: number;
  tokens: number;
  results: Result[];
}

async function runMode(
  mode: "tree" | "screenshot",
  repeats: number,
  base: string,
): Promise<ModeReport> {
  const session = new BrowserSession();
  await session.launchLocal();
  session.setPerception(mode);
  const results: Result[] = [];
  let steps = 0;
  let bytes = 0;
  let tokens = 0;
  const original = session.computer.bind(session);
  session.computer = async (args) => {
    steps += 1;
    const result = (await original(args)) as Record<string, unknown>;
    bytes += Number(result.observationBytes ?? 0);
    tokens += Number(result.observationTokens ?? 0);
    return result;
  };
  const started = performance.now();
  try {
    for (let pass = 1; pass <= repeats; pass += 1) {
      for (const scenario of scenarios) {
        const one = performance.now();
        try {
          const detail = await scenario(session, base);
          results.push({
            id: scenario.name,
            pass,
            ok: true,
            ms: Math.round(performance.now() - one),
            detail,
          });
        } catch (err) {
          results.push({
            id: scenario.name,
            pass,
            ok: false,
            ms: Math.round(performance.now() - one),
            detail: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  } finally {
    await session.disconnect();
  }
  const passed = results.filter((row) => row.ok).length;
  return {
    mode,
    passed,
    failed: results.length - passed,
    rate: results.length ? passed / results.length : 0,
    steps,
    ms: Math.round(performance.now() - started),
    bytes,
    tokens,
    results,
  };
}

export async function runLocalComputerEval(
  repeats = 2,
): Promise<ModeReport & { tree: ModeReport; screenshot: ModeReport }> {
  const fixture = await startFixture();
  try {
    const tree = await runMode("tree", repeats, fixture.base);
    const screenshot = await runMode("screenshot", repeats, fixture.base);
    return { ...tree, tree, screenshot };
  } finally {
    await fixture.close();
  }
}

export async function runPublicSmoke(): Promise<Result[]> {
  const targets = [
    ["example.com", "https://example.com/", "documentation examples"],
    ["wikipedia", "https://en.wikipedia.org/wiki/Computer", "Computer"],
    ["arxiv", "https://arxiv.org/list/cs.AI/recent", "cs.AI"],
  ] as const;
  const results: Result[] = [];
  for (const [id, url, needle] of targets) {
    const session = new BrowserSession();
    const started = performance.now();
    try {
      await session.launchLocal();
      await act(session, { action: "navigate", url });
      const text = await pageText(session);
      if (!text.includes(needle)) throw new Error(`did not see "${needle}" at ${url}`);
      results.push({
        id,
        pass: 1,
        ok: true,
        ms: Math.round(performance.now() - started),
        detail: url,
      });
    } catch (err) {
      results.push({
        id,
        pass: 1,
        ok: false,
        ms: Math.round(performance.now() - started),
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      await session.disconnect();
    }
  }
  return results;
}
