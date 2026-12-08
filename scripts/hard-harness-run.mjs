/** Hard multi-step computer-use run over the gateway WebSocket. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const session = JSON.parse(readFileSync(join(process.cwd(), ".tmp-session.json"), "utf8"));
const botId =
  process.env.HARD_BOT_ID?.trim() ||
  process.env.SMOKE_BOT_ID?.trim() ||
  "564facc2-fb70-4817-b5ca-c811cc0dabf3"; // kitty

const prompt = `Use Computer on the real VM browser. No FetchURL, no SearchWeb as a substitute, no Drive, no email. Narrate each step in one short line. Do not ask questions. If verified is false, nextAction is set, or blockedSignature appears, change strategy — never repeat the same failed action.

Hard end-to-end task:

1) Navigate to https://en.wikipedia.org/wiki/Special:Random
   - Snapshot. Record the article title and URL.
   - If a cookie/privacy dialog appears, dismiss it from the snapshot refs, snapshot again, continue.

2) New tab: https://en.wikipedia.org/wiki/List_of_highest-grossing_films
   - Prefer scroll_until / find to locate the row for "Avatar" (the 2009 film) in the main table.
   - Read the worldwide box-office figure for that row from the page (tree read/snapshot, not guesswork).
   - If the table is in a nested scroller, scroll that scroller — do not stop because the page chrome moved.

3) New tab: https://httpbin.org/forms/post
   - Snapshot / form_model the fields.
   - Fill with set_field or fill_form:
     - custname = first 40 chars of the Wikipedia article title (plain text)
     - custtel = 555-0100
     - custemail = agent@example.com
     - size = medium
     - topping = bacon (if present)
     - delivery / comments = "harness hard run"
   - Submit the form. Snapshot the resulting JSON/page and confirm custname appears in the response.
   - If a confirm/prompt dialog appears, resolve it with action dialog — do not re-click blindly.

4) New tab: https://apod.nasa.gov/apod/astropix.html
   - Read the image title under the photo (not the site header) and the first paragraph of the explanation.

5) In the VM filesystem, write /home/agent/hard-brief.html — one page titled "Hard Harness Brief" with sections:
   - Random Wikipedia (title + link)
   - Box office fact (Avatar worldwide gross + source link)
   - Form proof (quote the httpbin response snippet that shows custname)
   - APOD (title + 2-sentence summary)
   Use clean dark minimal CSS. Open hard-brief.html in the browser so it is visible on screen.

6) Send a final report with exactly:
   - Wikipedia title
   - Avatar worldwide gross
   - Whether the form submit verified
   - APOD title
   - Path of the HTML you opened
   Quote numbers/names from the page observations. If any step failed after recovery, say which step and stop — do not claim success.`;

const logPath = join(process.cwd(), ".tmp-hard-harness-run.log");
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
    log("TIMEOUT after 15 minutes");
    try {
      ws.close();
    } catch {}
    done = true;
    resolve();
  }, 15 * 60_000);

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
      log({ type, step: frame.step, label: frame.label, plan: frame.plan?.slice?.(0, 160) });
    else if (type === "toolStart")
      log({ type, toolName: frame.toolName, params: frame.params });
    else if (type === "toolEnd")
      log({
        type,
        toolName: frame.toolName,
        resultPreview: JSON.stringify(frame.result ?? {}).slice(0, 500),
      });
    else if (type === "error") log({ type, code: frame.code, message: frame.message });
    else if (type === "settled" || type === "done" || type === "complete") {
      log({ type, preview: JSON.stringify(frame).slice(0, 400) });
      clearTimeout(timeout);
      done = true;
      try {
        ws.close();
      } catch {}
      resolve();
    } else log({ type, keys: Object.keys(frame) });
  });

  ws.addEventListener("error", (err) => {
    log(`ws error: ${err?.message ?? err}`);
  });
  ws.addEventListener("close", () => {
    log("ws close");
    if (!done) {
      clearTimeout(timeout);
      resolve();
    }
  });
});

writeFileSync(
  join(process.cwd(), ".tmp-hard-harness-summary.json"),
  JSON.stringify(
    {
      botId,
      done,
      tokenChars: tokens.length,
      tokensTail: tokens.slice(-2000),
      frameTypes: frames.map((f) => f.type),
      frameCount: frames.length,
    },
    null,
    2,
  ),
);
writeFileSync(logPath, lines.join("\n") + "\n");
log(`wrote ${logPath}`);
