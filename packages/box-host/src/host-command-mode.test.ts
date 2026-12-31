import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ModelMessage } from "@agentos/shared";
import {
  COMMAND_SCREEN_ASK_LIMIT,
  CommandTurn,
  backgroundRunFor,
  backgroundRunSupported,
  chooseHostMethod,
  classifyHostMethod,
  commandBrief,
  commandNudge,
  commandResult,
  toCommandCall,
} from "./host-command-mode.ts";
import { parseTaskBrief, renderBrief } from "./intent.ts";

const brief = (extra: Record<string, unknown> = {}) =>
  parseTaskBrief(JSON.stringify({ kind: "app_action", goal: "Do it", surface: "host", onScreen: true, steps: ["Open File Explorer", "List files"], ...extra }));

describe("classifyHostMethod", () => {
  test.each([
    "extract captions all videos in this playlist and save them into a text file on desktop\n\nhttps://youtube.com/playlist?list=PL123",
    "retry running the command",
    "Organize my Downloads folder",
    "Check my system health",
    "sort files in downloads in alphabetical order",
    "download this book pdf to my desktop",
    "save the text to a file on desktop",
    "convert this pdf to word",
    "go to my downloads folder and delete all zip files",
    "open terminal and run ipconfig",
    "write 'hello' in a file on desktop",
    "install ffmpeg",
    "how much free space do i have",
    "kill the process on port 8080",
    "clean up my pc",
  ])("command: %s", (prompt) => expect(classifyHostMethod(prompt)).toBe("command"));

  test.each([
    "Draft a quick note in Notepad",
    "open chess.com start a 10 min game",
    "Use my pc and go to instagram and watch some reels",
    "play some lofi",
    "book a flight to goa",
    "send a message to rahul",
    "open my downloads folder",
    "organize my downloads using screen control",
  ])("screen: %s", (prompt) => expect(classifyHostMethod(prompt)).toBe("screen"));

  test("the Windows GUI suite stays on screen", () => {
    const suite = JSON.parse(readFileSync(new URL("../../../bench/windows-mini-30.json", import.meta.url), "utf8"));
    const tasks = (Array.isArray(suite) ? suite : Object.values(suite).find(Array.isArray)) as { instruction: string }[];
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.filter((task) => classifyHostMethod(task.instruction) !== "screen").map((task) => task.instruction)).toEqual([]);
  });
});

describe("chooseHostMethod", () => {
  const history: ModelMessage[] = [
    { role: "user", content: "Organize my Downloads folder" },
    { role: "assistant", content: "", toolCalls: [{ id: "1", name: "SendToUser", args: { content: "By type or by date?" } }] },
  ];
  test("follow-ups inherit", () => {
    expect(chooseHostMethod({ prompt: "by date", history })).toMatchObject({ method: "command", earlier: "Organize my Downloads folder" });
    expect(chooseHostMethod({ prompt: "thanks", history }).method).toBe("unknown");
  });
  test("the brief decides only unclear requests", () => {
    expect(chooseHostMethod({ prompt: "tidy things up", brief: brief({ method: "command" }) })).toMatchObject({ method: "command", inferred: true });
    expect(chooseHostMethod({ prompt: "Organize my Downloads folder", brief: brief({ method: "screen" }) }).method).toBe("command");
    expect(chooseHostMethod({ prompt: "tidy things up", brief: brief({ method: "command", kind: "transaction" }) }).method).toBe("screen");
  });
  test("needs desktop support", () => {
    expect(backgroundRunSupported(["evidence_v1"])).toBe(false);
    expect(backgroundRunSupported(["background_run"])).toBe(true);
  });
});

describe("command mode", () => {
  test("brief drops GUI steps", () => {
    const parsed = brief({ method: "command", app: "Explorer" });
    if (!parsed) throw new Error("no brief");
    const shown = commandBrief(parsed);
    expect(shown.steps).toEqual(["List files"]);
    expect(shown.onScreen).toBe(false);
    expect(renderBrief(shown, { hostReady: true, commands: true })).not.toContain("pointer");
  });
  test("maps calls", () => {
    expect(toCommandCall("HostComputer", { command: "dir" }, true)).toEqual({ kind: "run", args: { action: "run", command: "dir" } });
    expect(toCommandCall("HostComputer", { action: "click" }, true)).toMatchObject({ kind: "refuse", screen: true });
    expect(toCommandCall("Computer", {}, true)).toMatchObject({ kind: "refuse", screen: true });
    expect(toCommandCall("SearchWeb", {}, true)).toEqual({ kind: "pass" });
    expect(backgroundRunFor({ timeoutSec: 900 }, 900_000).timeoutMs).toBe(600_000);
    expect(backgroundRunFor({}, 60_000).timeoutMs).toBe(50_000);
  });
  test("lost results are explained", () => {
    expect(commandResult({ ok: false, timedOut: true }, true).hint).toContain("read-only");
  });
  test("fallback is optional", () => {
    const open = new CommandTurn(true, true);
    const closed = new CommandTurn(true, false);
    for (let i = 0; i < COMMAND_SCREEN_ASK_LIMIT; i += 1) {
      open.askedForScreen();
      closed.askedForScreen();
    }
    expect(open.active).toBe(false);
    expect(closed.active).toBe(true);
  });
  test("knowledge questions are not pushed to run", () => {
    const turn = new CommandTurn(true, false);
    expect(commandNudge({ turn, sent: false, replies: ["Python is a language."], brief: null, prompt: "what is python" })).toBeNull();
    expect(commandNudge({ turn, sent: false, replies: ["Sure."], brief: null, prompt: "what is my ip address" })).not.toBeNull();
    const guessed = new CommandTurn(true, true);
    const ask = (kind: "question" | "app_action", prompt: string) =>
      commandNudge({ turn: guessed, sent: false, replies: ["Sure."], brief: brief({ kind }), prompt });
    expect(ask("question", "tell me the latest news")).toBeNull();
    expect(ask("question", "tell me my hostname")).not.toBeNull();
    expect(ask("app_action", "mute the volume")).not.toBeNull();
  });
});
