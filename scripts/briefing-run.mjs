/** One-shot BBC briefing prompt over the gateway WebSocket. Writes a log file. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const session = JSON.parse(readFileSync(join(process.cwd(), ".tmp-session.json"), "utf8"));
const botId =
  process.env.BRIEFING_BOT_ID?.trim() ||
  readFileSync(join(process.cwd(), ".tmp-briefing-bot-id.txt"), "utf8").trim() ||
  "90266500-6972-41f9-93ea-2ec6d787707b";
const prompt = `Use your computer, not fetch tools or APIs, to do this end to end. Narrate each step in one short line as you go.

1. Open https://www.bbc.com/news/technology in the browser and find the top 5 stories about AI. If that page doesn't load, use https://arxiv.org/list/cs.AI/recent and pick the top 5 papers instead.
2. Open each one in its own browser tab, scroll through it on screen, and read it.
3. Open a text editor or terminal and write a one-page briefing as briefing.html. It should have a title, and for each story a headline, a 2-line summary, and the link. Use clean, dark, minimal styling.
4. Open the finished briefing.html in the browser so I can see it.
5. Upload briefing.html to my Google Drive and tell me the file name.
6. Email the briefing to uditawasthi19jan@gmail.com with the subject "AI Briefing", the 5 headlines in the body, and briefing.html attached or linked from Drive.

If the browser won't connect, retry once. If it still fails, stop and tell me exactly what failed. Don't switch to another method and call it done. If a story is paywalled or won't load, skip it and use the next AI story. Don't ask me questions along the way. When you finish, give me a one-line summary of what you did, including the steps you did in the browser.`;

const logPath = join(process.cwd(), ".tmp-briefing-run.log");
const lines = [];
const log = (row) => {
  const line = typeof row === "string" ? row : JSON.stringify(row);
  lines.push(`[${new Date().toISOString()}] ${line}`);
  console.log(line);
};

const wsUrl = session.baseUrl.replace(/^http/, "ws") + "/ws";
log(`connecting ${wsUrl}`);

const frames = [];
let done = false;
let runId = "";

await new Promise((resolve, reject) => {
  const ws = new WebSocket(wsUrl, {
    headers: { Authorization: `Bearer ${session.token}` },
  });

  const timeout = setTimeout(() => {
    log("TIMEOUT after 12 minutes");
    try {
      ws.close();
    } catch {}
    done = true;
    resolve();
  }, 12 * 60_000);

  ws.addEventListener("open", () => {
    log("ws open");
    const nonce = crypto.randomUUID();
    const frame = {
      type: "sendPrompt",
      agentId: botId,
      prompt,
      attachments: [],
      nonce,
    };
    log({ sent: frame });
    ws.send(JSON.stringify(frame));
  });

  ws.addEventListener("message", (evt) => {
    let frame;
    try {
      frame = JSON.parse(String(evt.data));
    } catch {
      log(`non-json: ${String(evt.data).slice(0, 200)}`);
      return;
    }
    frames.push(frame);
    const type = frame.type;
    if (type === "accepted") log({ type, echoId: frame.echoId, nonce: frame.nonce });
    else if (type === "token") {
      // keep quiet; accumulate separately
    } else if (type === "activity") {
      log({
        type,
        step: frame.step,
        label: frame.label,
        plan: frame.plan,
        hasThumb: Boolean(frame.thumbnail),
      });
    } else if (type === "toolStart") {
      log({ type, toolName: frame.toolName, params: frame.params });
    } else if (type === "toolEnd") {
      const result = frame.result;
      const brief =
        result && typeof result === "object"
          ? {
              ok: result.ok,
              error: result.error,
              message: result.message,
              url: result.url,
              action: result.action,
            }
          : result;
      log({ type, toolName: frame.toolName, result: brief });
    } else if (type === "approvalRequired" || type === "needsApproval") {
      log(frame);
      const decision = {
        type: "approve",
        agentId: frame.agentId,
        runId: frame.runId,
        actionId: frame.actionId,
        decision: "allow_once",
      };
      log({ sent: decision });
      ws.send(JSON.stringify(decision));
    } else if (type === "secureHandoff") {
      log(frame);
      const back = { type: "returnToBot", agentId: frame.agentId, runId: frame.runId };
      log({ sent: back });
      ws.send(JSON.stringify(back));
    } else if (type === "localExecRequest") {
      log({ type, command: frame.command, cwd: frame.cwd });
      const result = {
        type: "localExecResult",
        runId: frame.runId,
        actionId: frame.actionId,
        stdout: "",
        stderr: "local exec not available in briefing-run script",
        exitCode: 1,
      };
      log({ sent: result });
      ws.send(JSON.stringify(result));
    } else if (type === "error") {
      log(frame);
    } else if (type === "settled") {
      log({ type, runId: frame.runId, usage: frame.usage });
      runId = frame.runId ?? runId;
      clearTimeout(timeout);
      done = true;
      ws.close();
      resolve();
    } else if (type === "message") {
      log({
        type,
        endTurn: frame.endTurn,
        text: String(frame.content ?? "").slice(0, 2000),
      });
    } else {
      log({ type, keys: Object.keys(frame) });
    }
  });

  ws.addEventListener("error", (err) => {
    log(`ws error: ${err?.message ?? err}`);
    if (!done) {
      clearTimeout(timeout);
      reject(err);
    }
  });

  ws.addEventListener("close", (evt) => {
    log(`ws close code=${evt.code} reason=${evt.reason}`);
    if (!done) {
      clearTimeout(timeout);
      resolve();
    }
  });
});

const tokens = frames.filter((f) => f.type === "token").map((f) => f.delta ?? "").join("");
const summary = {
  frameCounts: frames.reduce((acc, f) => {
    acc[f.type] = (acc[f.type] ?? 0) + 1;
    return acc;
  }, {}),
  toolStarts: frames.filter((f) => f.type === "toolStart").map((f) => ({
    tool: f.toolName,
    action: f.params?.action,
    url: f.params?.url,
  })),
  toolEnds: frames
    .filter((f) => f.type === "toolEnd")
    .map((f) => ({
      tool: f.toolName,
      ok: f.result?.ok,
      error: f.result?.error,
      message: f.result?.message,
      url: f.result?.url,
    })),
  assistantText: tokens.slice(0, 4000),
  finalMessages: frames
    .filter((f) => f.type === "message")
    .map((f) => String(f.text ?? f.content ?? "").slice(0, 2000)),
};

log({ summary });
writeFileSync(logPath, lines.join("\n") + "\n", "utf8");
writeFileSync(
  join(process.cwd(), ".tmp-briefing-summary.json"),
  JSON.stringify(summary, null, 2),
  "utf8",
);
console.log(`wrote ${logPath}`);
