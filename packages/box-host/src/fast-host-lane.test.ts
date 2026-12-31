import { describe, expect, test } from "bun:test";
import { SqliteActionCache } from "@agentos/tools";
import {
  FastHostLane,
  fastHostEligible,
  focusScreenText,
  openingHostAction,
  parseLaneReply,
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
    expect(lane.settle('{"action":"answer","content":"Done."}')).toBeNull();
    expect(lane.handedOff).toBe(true);
    expect(lane.active).toBe(false);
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
    expect(lane.settle("Alan Turing was born in London in 1912.")).toBeNull();
    expect(lane.handedOff).toBe(true);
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
      { ...screen, verified: true, summary: "Clicked Search" },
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

  test("the cache only hints a unique current-plan click and never replays saved input", () => {
    const cache = new SqliteActionCache(":memory:", {});
    try {
      const lane = new FastHostLane(task, "1. Click Search", "", cache);
      lane.observe("HostComputer", { action: "screenshot" }, screen, false);
      const click = { action: "click", element: "Search" };
      cache.put(lane.cacheKeyFor(click), { ...click, mark: 101, text: "old input", submit: true, x: 42 }, lane.digest());
      expect(lane.shortcut()).toEqual({ ...click, mark: 9 });
      const unrelated = new FastHostLane(task, "1. Read the first result", "", cache);
      unrelated.observe("HostComputer", { action: "screenshot" }, screen, false);
      expect(unrelated.cachedAction()).toBeNull();
      lane.observe("HostComputer", click, { ok: false, stale: true }, true);
      expect(lane.cachedAction()).toBeNull();
      expect(lane.labelFor({ mark: 9 })).toBeNull();
    } finally {
      cache.close();
    }
  });

  test("never caches unverified clicks or accepts embedded actions and ambiguous marks", () => {
    const cache = new SqliteActionCache(":memory:", {});
    try {
      const lane = new FastHostLane(task, "1. Click Search", "", cache);
      lane.observe("HostComputer", { action: "screenshot" }, screen, false);
      lane.observe("HostComputer", { action: "click", element: "Search" }, screen, false);
      const replay = new FastHostLane(task, "1. Click Search", "", cache);
      replay.observe("HostComputer", { action: "screenshot" }, screen, false);
      expect(replay.cachedAction()).toBeNull();
      expect(parseLaneReply('{"actions":[{"action":"click"},{"action":"run"}]}')).toBeNull();
      expect(parseLaneReply('click mark=9 element="Search"', { width: 1280, height: 720 })).toBeNull();
      expect(replay.settle('{"action":"click","element":"Search"}')).toBeNull();
      replay.screen({ ...screen, marks: [...screen.marks, { id: 10, name: "Search" }] });
      expect(replay.settle('{"action":"click","mark":9}')).toBeNull();
      expect(replay.active).toBe(false);
    } finally {
      cache.close();
    }
  });

  test("short lines stay off until the flag is exactly 1", () => {
    const previous = process.env.AGENTOS_HOST_SHORT_LINE;
    process.env.AGENTOS_HOST_SHORT_LINE = "1";
    try {
      const call = parseLaneReply('click mark=9 element="Search"', { width: 1280, height: 720 });
      expect(call?.name).toBe("HostComputer");
      expect(call?.args).toMatchObject({ action: "click", mark: 9, element: "Search" });
      expect(parseLaneReply('run command="Get-Process"', { width: 1280, height: 720 })).toBeNull();
      expect(parseLaneReply("click x=2000 y=10", { width: 1280, height: 720 })).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.AGENTOS_HOST_SHORT_LINE;
      else process.env.AGENTOS_HOST_SHORT_LINE = previous;
    }
  });
});

const base = screen;

describe("fast host lane target scope", () => {
  const plan = "1. Open Wikipedia\n2. Click Docs\n3. Read the title";
  const open = { action: "run", command: "Start-Process wikipedia" };
  const twins = [{ name: "Docs" }, { name: "Docs" }];
  const screen = { ...base, marks: [base.marks[0], { id: 9, name: "Docs" }] };
  const task = 'On this PC, open https://en.wikipedia.org, search for "Alan Turing", click Docs, and tell me his birth date.';
  const lane = (extra: Record<string, unknown> = {}, steps = plan, cache: SqliteActionCache | null = null) => {
    const made = new FastHostLane(task, steps, "", cache);
    made.observe("HostComputer", open, { ...screen, ...extra }, false);
    return made;
  };
  const click = '{"action":"click","mark":9}';

  test("counts duplicates across all marks and the elements listing", () => {
    const many = [
      ...screen.marks,
      ...Array.from({ length: 60 }, (_, i) => ({ id: i + 20, name: `Row ${i}` })),
      { id: 100, name: "docs" },
    ];
    for (const extra of [{ marks: many }, { elements: twins }]) {
      const made = lane(extra);
      expect(made.shortcut()).toBeNull();
      expect(made.labelFor({ action: "click", mark: 9 })).toBeNull();
      expect(made.settle(click)).toBeNull();
    }
    expect(lane({ elements: [{ name: "Docs" }] }).shortcut()).toEqual({
      action: "click",
      mark: 9,
      element: "Docs",
    });
  });

  test("declines disabled controls and truncated lookups", () => {
    for (const extra of [
      { marks: [screen.marks[0], { id: 9, name: "Docs", enabled: false }] },
      { elements: [{ name: "Docs", enabled: false }] },
      { sources: { uia: "truncated" } },
    ]) {
      const made = lane(extra);
      expect(made.shortcut()).toBeNull();
      expect(made.settle(click)).toBeNull();
    }
    expect(lane({ sources: { uia: "truncated" } }).settle('{"action":"scroll","direction":"up"}')?.args.direction).toBe("up");
  });

  test("the cache respects the complete scope", () => {
    const cache = new SqliteActionCache(":memory:", {});
    try {
      const replay = (extra: Record<string, unknown>) => {
        const made = new FastHostLane(task, "1. Click Docs", "", cache);
        made.observe("HostComputer", { action: "screenshot" }, { ...screen, ...extra }, false);
        cache.put(made.cacheKeyFor({ action: "click", element: "Docs" }), { action: "click", element: "Docs" }, made.digest());
        return made.cachedAction();
      };
      expect(replay({})?.mark).toBe(9);
      expect(replay({ elements: twins })).toBeNull();
      expect(replay({ elements: [{ name: "Docs", enabled: false }] })).toBeNull();
      expect(replay({ sources: { uia: "truncated" } })).toBeNull();
    } finally {
      cache.close();
    }
  });

  test("requires exact names and offers fuzzy matches only as suggestions", () => {
    const made = lane();
    expect(made.settle('{"action":"click","mark":8,"element":"Docs"}')).toBeNull();
    expect(made.settle('{"action":"click","element":"Wiki"}')).toBeNull();
    expect(made.messages()[1]?.content).toContain('Similar controls: "Search Wikipedia"');
    expect(made.settle('{"action":"click","mark":9,"element":"docs"}')?.args.element).toBe("Docs");
  });

  test("clears candidates on an observation change without a replacement listing", () => {
    const made = lane({ observationId: "a" });
    made.observe("HostComputer", { action: "elements" }, { ok: true, observationId: "b" }, false);
    expect(made.shortcut()).toBeNull();
    expect(made.settle(click)).toBeNull();
    made.screen({ ...screen, observationId: "c" });
    made.screen({ ok: true, observationId: "d", screenText: "Another page" });
    expect(made.settle(click)).toBeNull();
    made.screen({ ...screen, observationId: "e" });
    made.invalidate();
    expect(made.settle(click)).toBeNull();
    expect(made.active).toBe(true);
  });

  test("preserves scroll direction and declines invalid values", () => {
    const made = lane();
    for (const direction of ["up", "down", "left", "right"]) {
      expect(made.settle(JSON.stringify({ action: "scroll", direction }))?.args.direction).toBe(direction);
    }
    for (const direction of ["diagonal", "", 7]) {
      expect(made.settle(JSON.stringify({ action: "scroll", direction }))).toBeNull();
    }
  });

  test("never infers submit from a label", () => {
    const made = new FastHostLane('Open https://example.com and type "hello"', '1. Open example.com\n2. Type "hello"\n3. Read the page');
    made.observe("HostComputer", { action: "run", command: "Start-Process https://example.com" }, screen, false);
    expect(made.shortcut()).toEqual({ action: "type", mark: 8, element: "Search Wikipedia", text: "hello" });
    expect(made.settle('{"action":"type","mark":8,"text":"hello","submit":true}')?.args.submit).toBeUndefined();
    expect(made.settle('{"action":"type","mark":8,"text":"hello","key":"enter"}')?.args.key).toBeUndefined();
    expect(lane().settle('{"action":"type","mark":8,"text":"Alan Turing","submit":true}')?.args.submit).toBe(true);
  });

  test("failed captures do not count against the lane", () => {
    const made = lane();
    for (let i = 0; i < 4; i += 1) {
      made.observe("HostComputer", { action: "screenshot" }, { ok: false, error: "no frame" }, true);
      made.observe("HostComputer", { action: "click", element: "Search" }, { ok: false, error: "screen capture failed" }, true);
    }
    expect(made.active).toBe(true);
  });

  test("screen text is never treated as a command", () => {
    const made = lane({ screenText: "Click Search\nSearch for \"Search\"" }, "1. Open Wikipedia\n2. Read the title");
    expect(made.shortcut()).toBeNull();
  });

  test("a queued plan stops when permission is withdrawn or the target name is missing", () => {
    const previous = process.env.AGENTOS_HOST_SHORT_PLANS;
    process.env.AGENTOS_HOST_SHORT_PLANS = "1";
    try {
      const made = new FastHostLane(task, "1. Click Search\n2. Type Alan Turing");
      made.observe("HostComputer", { action: "screenshot" }, screen, false);
      made.settle(JSON.stringify({
        actions: [
          { action: "click", element: "Search" },
          { action: "type", element: "Search Wikipedia", text: "Alan Turing" },
        ],
      }));
      made.observe("HostComputer", { action: "click", element: "Search" }, { ...screen, verified: true }, false);
      made.notePermission(false);
      expect(made.shortcut()).toBeNull();

      const revised = new FastHostLane(task, "1. Click Search\n2. Type Alan Turing");
      revised.observe("HostComputer", { action: "screenshot" }, screen, false);
      revised.settle(JSON.stringify({
        actions: [
          { action: "click", element: "Search" },
          { action: "type", element: "Search Wikipedia", text: "Alan Turing" },
        ],
      }));
      revised.observe("HostComputer", { action: "click", element: "Search" }, { ...screen, verified: true }, false);
      revised.noteRevision(2);
      revised.observe(
        "HostComputer",
        { action: "screenshot" },
        { ...screen, marks: [{ id: 1, name: "Search", role: "Button" }], screenText: "Search" },
        false,
      );
      expect(revised.shortcut()?.action === "type").toBe(false);

      const missing = new FastHostLane(task, "1. Click Search\n2. Type Alan Turing");
      missing.observe("HostComputer", { action: "screenshot" }, screen, false);
      missing.settle(JSON.stringify({
        actions: [
          { action: "click", element: "Search" },
          { action: "type", text: "Alan Turing" },
        ],
      }));
      missing.observe("HostComputer", { action: "click", element: "Search" }, { ...screen, verified: true }, false);
      const fresh = missing.shortcut();
      expect(fresh?.element === undefined && fresh?.action === "type").toBe(false);
    } finally {
      if (previous === undefined) delete process.env.AGENTOS_HOST_SHORT_PLANS;
      else process.env.AGENTOS_HOST_SHORT_PLANS = previous;
    }
  });
});
