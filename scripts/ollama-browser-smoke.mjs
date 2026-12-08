/** One-shot Ollama browser-control smoke over the gateway WebSocket. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const session = JSON.parse(readFileSync(join(process.cwd(), ".tmp-session.json"), "utf8"));
const botId = process.env.SMOKE_BOT_ID?.trim() || "44c95b50-272d-4332-b5a3-c0759294f99a";
const prompt = `CRITICAL: Use the Computer tool with action "navigate" and url "https://example.com" as your FIRST tool call.
Do NOT call action "plan". Do NOT omit fields. Required first call shape:
{"action":"navigate","url":"https://example.com"}
Then call Computer with {"action":"snapshot"}.
Then reply with the main heading text only (should be Example Domain).
No FetchURL. No questions.`;

const logPath = join(process.cwd(), ".tmp-ollama-browser-smoke.log");
const lines = [];
const log = (row) => {
  const line = typeof row === "string" ? row : JSON.stringify(row);
  lines.push(`[${new Date().toISOString()}] ${line}`);
  console.log(line);
};

const wsUrl = session.baseUrl.replace(/^http/, "ws") + "/ws";
log(`connecting ${wsUrl} bot=${botId}`);

const frames = [];
let tokens = "";
let done = false;

await new Promise((resolve) => {
  const ws = new WebSocket(wsUrl, {
    headers: { Authorization: `Bearer ${session.token}` },
  });

  const timeout = setTimeout(() => {
    log("TIMEOUT after 8 minutes");
    try {
      ws.close();
    } catch {}
    done = true;
    resolve();
  }, 8 * 60_000);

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
    log({ sent: { type: frame.type, agentId: frame.agentId, nonce } });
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
    else if (type === "token") tokens += frame.token ?? frame.text ?? "";
    else if (type === "activity")
      log({ type, step: frame.step, label: frame.label, plan: frame.plan?.slice?.(0, 120) });
    else if (type === "toolStart")
      log({ type, toolName: frame.toolName, params: frame.params });
    else if (type === "toolEnd")
      log({
        type,
        toolName: frame.toolName,
        resultPreview: JSON.stringify(frame.result ?? {}).slice(0, 400),
      });
    else if (type === "error") log({ type, code: frame.code, message: frame.message });
    else if (type === "settled" || type === "done" || type === "complete") {
      log({ type, runId: frame.runId });
      done = true;
      clearTimeout(timeout);
      try {
        ws.close();
      } catch {}
      resolve();
    } else if (type !== "heartbeat" && type !== "pong") log({ type, keys: Object.keys(frame) });
  });

  ws.addEventListener("error", (err) => {
    log(`ws error: ${String(err?.message ?? err)}`);
  });

  ws.addEventListener("close", () => {
    log(`ws close done=${done}`);
    if (!done) {
      done = true;
      clearTimeout(timeout);
      resolve();
    }
  });
});

log(`assistant_text: ${tokens.slice(0, 2000)}`);
writeFileSync(logPath, lines.join("\n") + "\n");
log(`wrote ${logPath}`);
const usedComputer = frames.some(
  (f) =>
    (f.type === "toolStart" || f.type === "toolEnd") &&
    String(f.toolName ?? "").toLowerCase().includes("computer"),
);
const hasError = frames.some((f) => f.type === "error");
log(`SUMMARY usedComputer=${usedComputer} hasError=${hasError} frames=${frames.length}`);
process.exit(usedComputer && !hasError ? 0 : 1);
