/** Real Gemini Live + isolated native Windows controls. Run from repo root with bun. */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createLiveGuideSession } from "../packages/box-host/src/live-guide.ts";
import { LiveMediaHub } from "../packages/box-host/src/live-media.ts";
import { liveAction } from "../packages/desktop/src/live-action.ts";
if (process.platform !== "win32") throw new Error("Windows required");
const child = spawn(
  "powershell.exe",
  ["-NoProfile", "-NonInteractive", "-File", "bench/live-control-window.ps1"],
  { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] },
);
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
async function fixture(command: object) {
  child.stdin.write(JSON.stringify(command) + "\n");
  const next = await lines.next();
  if (next.done) throw new Error("Native test window closed");
  return String(next.value);
}
const env = { ...process.env, AGENTOS_GEMINI_LIVE: "1", AGENTOS_GEMINI_LIVE_CONTROL: "1" };
const replay = process.argv.includes("--fixture");
let receive = (raw: string) => {};
const listeners: Array<(raw: string) => void> = [];
const hub = replay
  ? new LiveMediaHub({ ...env, GEMINI_API_KEY: "fixture" }, () => ({
      send: () => {},
      close: () => {},
      onMessage: (fn) => listeners.push(fn),
      onClose: () => {},
      onOpen: (fn) =>
        queueMicrotask(() => {
          fn();
          receive(JSON.stringify({ event_type: "interaction.connected" }));
        }),
    }))
  : new LiveMediaHub(env);
receive = (raw) => listeners.forEach((fn) => fn(raw));
console.log(
  replay
    ? "Scripted tool events, native Windows controls"
    : "Real Gemini Live, native Windows controls",
);
const owner = "test";
const tasks = [
  ["Click the START button once using your desktop action tool.", "click"],
  [
    "Please use your typing tool to type ORBIT in all capital letters into the focused field now.",
    "type",
  ],
  ["Use the desktop action tool to press the Home key once.", "key"],
] as const;
try {
  const start = replay
    ? { status: 200, body: { interactionId: "fixture" } }
    : await createLiveGuideSession(env, fetch, true);
  const id = start.body.interactionId;
  if (!id) throw new Error("Session failed " + start.status);
  const connected = await hub.attach(id, owner, true);
  if (!connected.ok) throw new Error(connected.error);
  try {
    for (const [question, action] of tasks) {
      const jpeg = await fixture({ action: "frame" });
      const pcm = replay
        ? Buffer.alloc(0)
        : Buffer.from(await fixture({ action: "ask", question }), "base64");
      let passed = false;
      for (let i = 0; i < 260; i++) {
        if (i % 12 === 0) {
          const frame = hub.accept(
            id,
            { kind: "video", source: "screen", masked: true, data: jpeg },
            owner,
            String(i + 1),
          );
          if (!frame.ok) throw new Error(frame.error);
        }
        const offset = (i - 6) * 3200;
        const chunk =
          offset >= 0 && offset < pcm.length
            ? pcm.subarray(offset, offset + 3200)
            : Buffer.alloc(3200);
        const sent = hub.accept(
          id,
          { kind: "audio", source: "mic", data: chunk.toString("base64") },
          owner,
        );
        if (!sent.ok) throw new Error(sent.error);
        if (replay) {
          const args =
            action === "click"
              ? { action, x: 500, y: 320 }
              : action === "type"
                ? { action, text: "ORBIT" }
                : { action, key: "home" };
          receive(
            JSON.stringify({
              event_type: "function_call",
              call_id: action,
              name: "desktop_action",
              arguments: args,
            }),
          );
        } else await Bun.sleep(100);
        for (const event of hub.drain(id, owner)) {
          if (event.eventType === "output.transcript.delta" && event.text)
            process.stdout.write(event.text);
          if (!event.proposal) continue;
          const { args, callId } = event.proposal;
          const step = liveAction(args, 800, 480);
          if (!step || step.action !== action)
            throw new Error(
              "Unexpected proposal for " + action + ": " + JSON.stringify(args).slice(0, 200),
            );
          const state = JSON.parse(await fixture(step));
          passed =
            action === "click"
              ? state.clicked
              : action === "type"
                ? state.value === "ORBIT" && state.caret === 5
                : state.caret === 0 && state.value === "ORBIT";
          if (!hub.result(id, owner, callId, passed ? "verified" : "unverified"))
            throw new Error("No pending tool");
          console.log({ action, passed, frameId: event.proposal.frameId });
          if (!passed) throw new Error("Native result mismatch");
        }
        if (passed) break;
      }
      if (!passed)
        throw new Error("No proposal for " + action + "; refused=" + hub.refusedTools(id));
      await Bun.sleep(replay ? 950 : 1700);
    }
  } finally {
    hub.end(id, owner);
  }
} finally {
  child.stdin.end();
}
