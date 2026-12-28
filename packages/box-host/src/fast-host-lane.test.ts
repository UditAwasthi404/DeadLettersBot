import { describe, expect, test } from "bun:test";
import { SqliteActionCache } from "@agentos/tools";
import {
  FastHostLane,
  fastHostEligible,
  focusScreenText,
  openingHostAction,
  scriptedBrief,
  scriptedPlan,
} from "./fast-host-lane.ts";
import type { TaskBrief } from "./intent.ts";

const task =
  'On this PC, open https://en.wikipedia.org, search for "Alan Turing", click the first result, and tell me his birth date and birthplace.';

const brief: TaskBrief = {
  kind: "app_action",
  goal: "Find Alan Turing's birth date",
  surface: "host",
  onScreen: true,
  steps: ["Open Wikipedia", "Search for Alan Turing"],
  sources: 1,
  deliverable: "Birth date",
  assumptions: [],
  askFirst: [],
  confirmBefore: [],
};

const screen = {
  ok: true,
  summary: "Command exited with code 0.",
  frontWindow: "Wikipedia - Microsoft Edge",
  screenSize: "1280x720",
  screenText: "Welcome to Wikipedia",
  marks: [
    { id: 8, name: "Search Wikipedia", role: "Edit" },
    { id: 9, name: "Search" },
  ],
};

describe("fast host lane", () => {
  test("opens a URL named at the start of the request", () => {
    expect(openingHostAction(task, "Edge")).toEqual({
      action: "run",
      command: "Start-Process msedge '--remote-debugging-port=9222' 'https://en.wikipedia.org'",
    });
    expect(openingHostAction("open https://example.com/a?b=1.")).toEqual({
      action: "run",
      command: "Start-Process 'https://example.com/a?b=1'",
    });
    expect(openingHostAction("Tell me about https://example.com")).toBeNull();
    expect(openingHostAction("open https://example.com/$(whoami)")).toBeNull();
  });

  test("only takes plain on-screen tasks", () => {
    expect(fastHostEligible(task, brief, {})).toBe(true);
    expect(fastHostEligible(task, brief, { AGENTOS_FAST_HOST: "0" })).toBe(false);
    expect(fastHostEligible(task, { ...brief, confirmBefore: ["pay"] }, {})).toBe(false);
    expect(fastHostEligible("Open Notepad and email me the file", brief, {})).toBe(false);
  });

  test("looks at the screen before answering and fills in mark names", () => {
    const lane = new FastHostLane(task, "1. Open Wikipedia");
    expect(lane.settle('{"action":"answer","content":"He was born in 1912."}')?.args).toEqual({
      action: "screenshot",
    });
    expect(lane.settle("no json")).toBeNull();
    lane.observe("HostComputer", { action: "run", command: "Start-Process x" }, screen, false);
    expect(lane.screenIsFresh).toBe(true);
    const body = lane.messages()[1]?.content ?? "";
    expect(body).toContain("8 [input] Search Wikipedia");
    expect(body).toContain("Welcome to Wikipedia");
    expect(lane.settle('{"action":"click","mark":9,"intent":"delete"}')?.args).toEqual({
      action: "click",
      mark: 9,
      element: "Search",
    });
    expect(lane.settle('{"action":"click","mark":99}')).toBeNull();
    expect(lane.settle('{"action":"scroll"}')?.args).toEqual({
      action: "scroll",
      direction: "down",
      delta: 480,
      x: 640,
      y: 360,
    });
    expect(lane.settle('{"action":"answer","content":"Done."}')?.args).toEqual({
      content: "Done.",
      endTurn: true,
    });
  });

  test("accepts a plain-text reply only once the actions are done", () => {
    const lane = new FastHostLane(
      task,
      "1. Open Wikipedia\n2. Search for Alan Turing\n3. Read the birth date",
    );
    lane.observe(
      "HostComputer",
      { action: "run", command: "Start-Process wikipedia" },
      screen,
      false,
    );
    expect(lane.settle("Alan Turing was born in London in 1912.")).toBeNull();
    lane.observe("HostComputer", { action: "type", text: "Alan Turing" }, screen, false);
    expect(lane.settle("Alan Turing was born in London in 1912.")?.name).toBe("SendToUser");
  });

  test("follows the user's own numbered steps", () => {
    const prompt =
      "On this PC, open https://example.com in Chrome:\n1. Click Docs.\n2. Reply with the title.";
    expect(scriptedPlan(prompt)).toEqual([
      "Open https://example.com",
      "Click Docs.",
      "Reply with the title.",
    ]);
    expect(scriptedPlan(task)).toBeNull();
    expect(scriptedPlan(`${prompt}\nThen close it.`)).toBeNull();
    expect(scriptedBrief(prompt)?.steps).toHaveLength(3);
    expect(scriptedBrief(prompt.replace("Docs", "Delete"))).toBeNull();
  });

  test("trusts a reply only when its facts are on screen", () => {
    const lane = new FastHostLane(
      task,
      "1. Open Wikipedia\n2. Search for Alan Turing\n3. Read the birth date",
    );
    lane.observe(
      "HostComputer",
      { action: "run", command: "Start-Process wikipedia" },
      screen,
      false,
    );
    expect(lane.groundedReply("Born 23 June 1912 in London")).toBe(false);
    lane.observe(
      "HostComputer",
      { action: "type", text: "Alan Turing" },
      { ...screen, screenText: "Born 23 June 1912 London" },
      false,
    );
    expect(lane.groundedReply("Born 23 June 1912 in London")).toBe(true);
    expect(lane.groundedReply("Born 23 June 1913 in London")).toBe(false);
    expect(lane.groundedReply("He lived in Cambridge and Princeton")).toBe(false);
  });

  test("labels a mark-only click only for a control the task names", () => {
    const lane = new FastHostLane(task, "");
    lane.observe(
      "HostComputer",
      { action: "screenshot" },
      { ...screen, marks: [...screen.marks, { id: 10, name: "Donate" }] },
      false,
    );
    expect(lane.labelFor({ action: "click", mark: 9 })).toBe("Search");
    expect(lane.labelFor({ action: "click", mark: 10 })).toBeNull();
  });

  test("gives up after repeated failures or without readable text", () => {
    const failing = new FastHostLane(task, "");
    for (let i = 0; i < 3; i += 1) {
      failing.observe("HostComputer", { action: "click" }, { ok: false, error: "no" }, true);
    }
    expect(failing.active).toBe(false);
    const blind = new FastHostLane(task, "");
    blind.observe(
      "HostComputer",
      { action: "screenshot" },
      { ok: true, marks: screen.marks },
      false,
    );
    expect(blind.active).toBe(false);
  });

  test("keeps relevant lines of long screen text", () => {
    const text = [
      ...Array.from({ length: 100 }, (_, i) => `filler line number ${i}`),
      "Turing was born",
    ].join("\n");
    const focused = focusScreenText(text, task, 300);
    expect(focused).toContain("Turing was born");
    expect(focused.length).toBeLessThanOrEqual(300);
  });

  test("replays a verified cached host action without a model call", () => {
    const cache = new SqliteActionCache(":memory:", {});
    const lane = new FastHostLane(task, "1. Open Wikipedia\n2. Click Search", "", cache);
    lane.observe("HostComputer", { action: "screenshot" }, screen, false);
    lane.observe(
      "HostComputer",
      { action: "click", element: "Search" },
      { ...screen, summary: "Clicked Search" },
      false,
    );
    const replay = new FastHostLane(task, "1. Click Search", "", cache);
    replay.observe("HostComputer", { action: "screenshot" }, screen, false);
    const cached = replay.cachedAction();
    expect(replay.cacheKeyFor({ action: "click", element: "Search" }).controlName).toBe("Search");
    expect(cached?.cache_hit).toBe(true);
    expect(cached?.element).toBe("Search");
    cache.close();
  });
});
