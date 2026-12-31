import { describe, expect, test } from "bun:test";
import {
  type LocalHostConfig,
  LocalHostExecutor,
  type LocalHostMark,
  type LocalHostView,
  localHostConfig,
  nextPlanStep,
  obviousHostAction,
  pickLocalMarks,
  resolveLocalHostAction,
} from "./local-host-executor.ts";
import * as local from "./local-host-executor.ts";

const view: LocalHostView = {
  task: 'On this PC, open https://en.wikipedia.org, search for "Alan Turing", click the first result.',
  plan: "Open Wikipedia\nSearch for Alan Turing\nClick the first result\nReport the answer",
  frontWindow: "Wikipedia - Google Chrome",
  marks: [
    { id: 1, name: "Minimize" },
    { id: 2, name: "Close" },
    { id: 3, name: "Spotify pinned" },
    { id: 4, name: "Search Wikipedia", role: "Edit" },
    { id: 5, name: "Donate" },
    { id: 6, name: "icon" },
    { id: 7, name: "Address and search bar", role: "Edit" },
  ],
  history: [
    { action: "run", target: "Start-Process https://en.wikipedia.org", ok: true, summary: "" },
  ],
};

const resolve = (raw: unknown, v: LocalHostView = view) =>
  resolveLocalHostAction(raw, v, pickLocalMarks(v));

describe("local host executor", () => {
  test("is off unless a model is configured", () => {
    expect(localHostConfig({})).toBeNull();
    expect(
      localHostConfig({
        AGENTOS_LOCAL_HOST_MODEL: "qwen3:1.7b",
        OLLAMA_BASE_URL: "http://host.docker.internal:11434/",
      })?.baseUrl,
    ).toBe("http://host.docker.internal:11434");
  });

  test("drops window chrome, taskbar and unnamed icons", () => {
    expect(pickLocalMarks(view).map((mark) => mark.id)).toEqual([4, 5]);
  });

  test("tracks the next plan step", () => {
    expect(nextPlanStep(view)).toBe("Search for Alan Turing");
    const verbose = [
      "Launch the default web browser (e.g., Microsoft Edge).",
      "Navigate to https://en.wikipedia.org.",
      'Click the search box, type "Alan Turing", and press Enter.',
      "Wait for the search results page to load, then click the first result (the Alan Turing article).",
      "Wait for the article page to load completely.",
      "Locate the infobox and read the birth date.",
    ].join("\n");
    const opened = {
      action: "run",
      target: 'Start-Process msedge "https://en.wikipedia.org"',
      ok: true,
      summary: "",
    };
    const typed = {
      action: "type",
      target: 'Search Wikipedia "Alan Turing"',
      ok: true,
      summary: "",
    };
    const clicked = { action: "click", target: "Alan Turing", ok: true, summary: "" };
    expect(
      nextPlanStep({ plan: verbose, history: [opened] }).startsWith("Click the search box"),
    ).toBe(true);
    expect(
      nextPlanStep({ plan: verbose, history: [opened, typed] }).startsWith("Wait for the search"),
    ).toBe(true);
    expect(
      nextPlanStep({ plan: verbose, history: [opened, typed, clicked] }).startsWith("Locate"),
    ).toBe(true);
  });

  test("fills in the element name for a typed field", () => {
    expect(
      resolve({
        action: "type",
        mark: 4,
        text: "Alan Turing",
        submit: true,
      }),
    ).toEqual({
      kind: "act",
      args: {
        action: "type",
        mark: 4,
        element: "Search Wikipedia",
        text: "Alan Turing",
        submit: true,
      },
    });
  });

  test("does not infer submit from a Search label", () => {
    const searchView: LocalHostView = {
      ...view,
      marks: [{ id: 1, name: "Search", role: "Edit" }],
    };
    const decision = resolveLocalHostAction(
      { action: "type", mark: 1, text: "Alan Turing" },
      searchView,
      pickLocalMarks(searchView),
    );
    expect(decision).toEqual({
      kind: "act",
      args: { action: "type", mark: 1, element: "Search", text: "Alan Turing" },
    });
  });

  test("counts duplicate labels in the complete listing, not only the shortlist", () => {
    const marks = [
      { id: 1, name: "Save", role: "Button" },
      ...Array.from({ length: 40 }, (_, index) => ({
        id: index + 2,
        name: `Field ${index}`,
        role: "Edit",
      })),
      { id: 50, name: "Save", role: "Button" },
    ];
    const crowded: LocalHostView = { ...view, marks, task: "Click Save", plan: "1. Click Save" };
    const shortlist = pickLocalMarks(crowded).filter((mark) => mark.id !== 50);
    expect(shortlist.filter((mark) => mark.name === "Save")).toHaveLength(1);
    expect(resolveLocalHostAction({ action: "click", mark: 1 }, crowded, shortlist).kind).toBe(
      "handoff",
    );
  });

  test("declines an unsupported scroll direction instead of mapping it to down", () => {
    expect(resolve({ action: "scroll", direction: "sideways" }).kind).toBe("handoff");
    expect(resolve({ action: "scroll", direction: "up" })).toMatchObject({
      kind: "act",
      args: { action: "scroll", direction: "up" },
    });
  });

  test("hands back unsafe or ungrounded actions", () => {
    expect(resolve({ action: "type", mark: 4, text: "rm -rf" }).kind).toBe("handoff");
    expect(resolve({ action: "click", mark: 5 }).kind).toBe("handoff");
    expect(resolve({ action: "click", mark: 99 }).kind).toBe("handoff");
    expect(resolve({ action: "key", key: "alt+f4" }).kind).toBe("handoff");
    expect(resolve({ action: "launch", target: "cmd" }).kind).toBe("handoff");
    expect(resolve({ action: "open_url", url: "https://evil.example" }).kind).toBe("handoff");
    expect(resolve({ action: "open_url", url: "https://en.wikipedia.org" }).kind).toBe("handoff");
  });

  test("types into the search field without a model call", () => {
    const page = {
      ...view,
      marks: [...view.marks, { id: 8, name: "Wikipedia", role: "Document" }],
    };
    const marks = pickLocalMarks(page);
    expect(marks.some((mark) => mark.id === 8)).toBe(false);
    expect(obviousHostAction(page, marks, nextPlanStep(page))).toEqual({
      kind: "act",
      args: {
        action: "type",
        mark: 4,
        element: "Search Wikipedia",
        text: "Alan Turing",
        submit: true,
      },
    });
  });

  test("follows plans that fold navigation and typing into longer lines", () => {
    const plan = [
      "Launch Microsoft Edge.",
      "In the address bar, navigate to https://en.wikipedia.org.",
      "Wait for Wikipedia's homepage to load.",
      'Locate the search input field on the page, click it, type "Alan Turing", and press Enter.',
      "Click the first result link (the Alan Turing article).",
    ].join("\n");
    const folded = { ...view, plan };
    expect(obviousHostAction(folded, pickLocalMarks(folded), nextPlanStep(folded))?.kind).toBe(
      "act",
    );
    const split = {
      ...view,
      plan: 'Open Wikipedia\nClick the search box\nType "Alan Turing"\nClick the first result',
    };
    expect(obviousHostAction(split, pickLocalMarks(split), nextPlanStep(split))?.kind).toBe("act");
    const typed = {
      action: "type",
      target: 'Search Wikipedia "Alan Turing"',
      ok: true,
      summary: "",
    };
    expect(nextPlanStep({ ...split, history: [...view.history, typed] })).toBe(
      "Click the first result",
    );
  });

  test("only clicks a result that matches the search", () => {
    const typed = {
      action: "type",
      target: 'Search Wikipedia "Alan Turing"',
      ok: true,
      summary: "",
    };
    const results: LocalHostView = {
      ...view,
      frontWindow: "Alan Turing - Search results - Wikipedia - Google Chrome",
      marks: [
        { id: 1, name: "Full article..." },
        { id: 2, name: "Alan Turing" },
      ],
      history: [...view.history, typed],
    };
    expect(resolve({ action: "click", mark: 1 }, results).kind).toBe("handoff");
    expect(obviousHostAction(results, pickLocalMarks(results), nextPlanStep(results))).toEqual({
      kind: "act",
      args: { action: "click", mark: 2, element: "Alan Turing" },
    });
    expect(
      nextPlanStep({ ...results, frontWindow: "Alan Turing - Wikipedia - Google Chrome" }),
    ).toBe("Report the answer");
  });

  test("opens a URL from the task", () => {
    const fresh = { ...view, history: [] };
    expect(resolve({ action: "open_url", url: "https://en.wikipedia.org" }, fresh)).toEqual({
      kind: "act",
      args: { action: "run", command: "Start-Process 'https://en.wikipedia.org'" },
    });
    const chrome = { ...fresh, task: `${view.task} Use Google Chrome.` };
    expect(resolve({ action: "open_url", url: "https://en.wikipedia.org" }, chrome)).toEqual({
      kind: "act",
      args: { action: "run", command: "Start-Process chrome 'https://en.wikipedia.org'" },
    });
  });

  test("clicks a quoted control named in a longer plan line", () => {
    const page: LocalHostView = {
      ...view,
      task: "On this PC, open https://en.wikipedia.org. Click Countries.",
      plan: "Open Wikipedia\nClick the 'Countries' link in the top navigation bar.",
      marks: [
        { id: 1, name: "Countries" },
        { id: 2, name: "Population" },
      ],
    };
    expect(obviousHostAction(page, pickLocalMarks(page), nextPlanStep(page))).toEqual({
      kind: "act",
      args: { action: "click", mark: 1, element: "Countries" },
    });
  });

  test("only acts after a successful host step and stops after repeated failures", async () => {
    const config: LocalHostConfig = {
      model: "m",
      baseUrl: "http://local",
      timeoutMs: 1000,
      contextTokens: 2048,
    };
    const fake = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const content = body.messages.length ? JSON.stringify({ action: "click", mark: 4 }) : "";
      return new Response(JSON.stringify({ message: { content } }));
    }) as unknown as typeof fetch;
    const executor = new LocalHostExecutor(config, view.task, fake);
    executor.prewarm();
    await Bun.sleep(5);
    expect(await executor.next("")).toBeNull();

    const screen = { ok: true, summary: "ok", marks: view.marks, frontWindow: view.frontWindow };
    executor.observe("HostComputer", { action: "screenshot" }, screen, false);
    executor.beginStep();
    const step = await executor.next("");
    expect(step?.args).toEqual({ action: "click", mark: 4, element: "Search Wikipedia" });

    executor.observe("HostComputer", step?.args ?? {}, { ok: false, error: "no" }, true);
    executor.beginStep();
    expect(await executor.next("")).toBeNull();

    executor.observe("HostComputer", { action: "screenshot" }, screen, false);
    const again = await executor.next("");
    executor.observe("HostComputer", again?.args ?? {}, { ok: false, error: "no" }, true);
    executor.observe("HostComputer", { action: "screenshot" }, screen, false);
    executor.beginStep();
    expect(await executor.next("")).toBeNull();
  });
});

const config: LocalHostConfig = {
  model: "m",
  baseUrl: "http://local",
  timeoutMs: 1000,
  contextTokens: 2048,
};

function fakeModel(reply: unknown, calls: string[] = []): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push(body.messages.length ? "ask" : "warm");
    const content = body.messages.length ? JSON.stringify(reply) : "";
    return new Response(JSON.stringify({ message: { content } }));
  }) as unknown as typeof fetch;
}

async function warmExecutor(task: string, model: typeof fetch) {
  const executor = new LocalHostExecutor(config, task, model);
  executor.prewarm();
  await Bun.sleep(5);
  return executor;
}

const page: LocalHostView = {
  task: "On this PC, open https://example.com and click Countries.",
  plan: "Open example.com\nClick Countries\nReport the answer",
  frontWindow: "Example - Google Chrome",
  marks: [
    { id: 1, name: "Countries", role: "Hyperlink" },
    { id: 2, name: "Population", role: "Hyperlink" },
  ],
  history: [{ action: "run", target: "Start-Process https://example.com", ok: true, summary: "" }],
};
const filler = Array.from({ length: 40 }, (_, index) => ({
  id: index + 10,
  name: `Field ${index}`,
  role: "Edit",
}));
const obvious = (v: LocalHostView, marks: readonly LocalHostMark[] = pickLocalMarks(v)) =>
  obviousHostAction(v, marks, nextPlanStep(v));
const shot = (v: LocalHostView, extra: Record<string, unknown> = {}) => ({
  ok: true,
  summary: "ok",
  marks: v.marks,
  frontWindow: v.frontWindow,
  ...extra,
});

describe("local host target scope", () => {
  test("a duplicate outside the shortlist blocks the shortcut and survives shortlisting", () => {
    const crowded = { ...page, marks: [...page.marks, ...filler, { id: 60, name: "countries" }] };
    const shortlist = [crowded.marks[0]!];
    expect(obvious(crowded, shortlist)).toBeNull();
    const picked = pickLocalMarks(crowded);
    expect(
      resolveLocalHostAction({ action: "click", mark: 1 }, { ...crowded, marks: picked }, picked)
        .kind,
    ).toBe("handoff");
  });

  test("finds a unique target that fell outside the shortlist", () => {
    const crowded = { ...page, marks: [...filler, ...page.marks] };
    expect(obvious(crowded, filler.slice(0, 32))).toEqual({
      kind: "act",
      args: { action: "click", mark: 1, element: "Countries" },
    });
    const fields = {
      ...view,
      marks: [...view.marks, { id: 70, name: "Search archives", role: "Edit" }],
    };
    expect(obvious(fields, [view.marks[3]!])).toBeNull();
  });

  test("counts duplicates from the elements listing without double counting one control", () => {
    const one = { ...page, elements: [{ name: "Countries", role: "Hyperlink" }] };
    expect(obvious(one)?.kind).toBe("act");
    const two = { ...page, elements: [{ name: "Countries" }, { name: "Countries" }] };
    expect(obvious(two)).toBeNull();
    expect(resolve({ action: "click", mark: 1 }, two).kind).toBe("handoff");
  });

  test("skips disabled controls", () => {
    for (const off of [
      { ...page, marks: [{ id: 1, name: "Countries", enabled: false }] },
      { ...page, marks: [{ id: 1, name: "Countries", disabled: true }] },
      { ...page, elements: [{ name: "Countries", enabled: false }] },
    ]) {
      expect(pickLocalMarks(off).some((mark) => mark.id === 1)).toBe(false);
      expect(obvious(off, off.marks)).toBeNull();
      expect(resolveLocalHostAction({ action: "click", mark: 1 }, off, off.marks).kind).toBe(
        "handoff",
      );
    }
    const field = { ...view, marks: [{ id: 4, name: "Search", role: "Edit", enabled: false }] };
    expect(
      resolveLocalHostAction({ action: "type", mark: 4, text: "Alan Turing" }, field, field.marks)
        .kind,
    ).toBe("handoff");
  });

  test("truncated lookups hand off", async () => {
    const cut = { ...page, sources: { uia: "truncated" as const } };
    expect(obvious(cut)).toBeNull();
    expect(resolve({ action: "click", mark: 1 }, cut).kind).toBe("handoff");
    expect(obvious({ ...page, sources: { uia: "complete", ocr: "unavailable" } })?.kind).toBe(
      "act",
    );
    const executor = await warmExecutor(page.task, fakeModel({ action: "click", mark: 1 }));
    executor.observe(
      "HostComputer",
      { action: "run", command: "Start-Process https://example.com" },
      shot(page, { sources: { uia: "truncated" } }),
      false,
    );
    expect((await executor.next(page.plan))?.args ?? null).toBeNull();
  });

  test("actions need an exact name and fuzzy matches are only suggestions", () => {
    const quoted = {
      ...page,
      plan: 'Open example.com\nClick "Countries"\nReport the answer',
      marks: [{ id: 1, name: "Countries archive", role: "Hyperlink" }],
    };
    expect(obvious(quoted)).toBeNull();
    const decision = resolve({ action: "click", mark: 1 }, quoted);
    expect(decision.kind).toBe("handoff");
    expect(decision.kind === "handoff" && decision.reason).toContain("Countries archive");
    expect(local.suggestHostTargets(quoted, "Countries")).toEqual(["Countries archive"]);
    const near = { ...page, marks: [...page.marks, { id: 3, name: "Countries archive" }] };
    expect(resolve({ action: "click", mark: 3 }, near).kind).toBe("handoff");
    expect(resolve({ action: "click", mark: 1, element: "Countr" }, page).kind).toBe("handoff");
    expect(resolve({ action: "click", mark: 1, element: " countries " }, page).kind).toBe("act");
  });

  test("clears stale candidates when the observation changes without a new listing", async () => {
    const first = shot(page, {
      observationId: "a",
      captureGeneration: 1,
      identity: { window: "w1", epoch: 1 },
    });
    for (const change of [
      { observationId: "b" },
      { captureGeneration: 2 },
      { identity: { window: "w2", epoch: 1 } },
      { identity: { window: "w1", epoch: 2 } },
      { frontWindow: "Other" },
      { stale: true },
    ]) {
      for (const action of ["elements", "windows"]) {
        const executor = await warmExecutor(page.task, fakeModel({ action: "click", mark: 1 }));
        executor.observe("HostComputer", { action: "screenshot" }, first, false);
        executor.observe("HostComputer", { action }, { ok: true, ...change }, false);
        expect(await executor.next("")).toBeNull();
      }
    }
    const same = await warmExecutor(page.task, fakeModel({ action: "click", mark: 1 }));
    same.observe("HostComputer", { action: "screenshot" }, first, false);
    same.observe(
      "HostComputer",
      { action: "elements" },
      { ok: true, observationId: "a", elements: [{ name: "Countries" }, { name: "Countries" }] },
      false,
    );
    expect((await same.next(""))?.args ?? null).toBeNull();
  });

  test("drops a decision when the screen changed while the model was thinking", async () => {
    let executor: LocalHostExecutor | null = null;
    const slow = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.messages.length) executor?.invalidate();
      return new Response(
        JSON.stringify({ message: { content: JSON.stringify({ action: "click", mark: 1 }) } }),
      );
    }) as unknown as typeof fetch;
    executor = await warmExecutor(page.task, slow);
    executor.observe("HostComputer", { action: "screenshot" }, shot(page), false);
    expect((await executor.next(""))?.args ?? null).toBeNull();
  });
});

describe("local host input intent", () => {
  test("preserves every scroll direction and declines invalid ones", () => {
    for (const direction of ["up", "down", "left", "right"]) {
      expect(resolve({ action: "scroll", direction })).toMatchObject({
        kind: "act",
        args: { action: "scroll", direction },
      });
    }
    for (const direction of ["diagonal", "", 3, ["up"]]) {
      expect(resolve({ action: "scroll", direction }).kind).toBe("handoff");
    }
    const left = { ...page, plan: "Open example.com\nScroll left\nReport the answer" };
    expect(resolve({ action: "scroll", direction: "down" }, left).kind).toBe("handoff");
    expect(resolve({ action: "scroll" }, left)).toMatchObject({ args: { direction: "left" } });
  });

  test("never infers submit from a label or quoted text", () => {
    const typing = (task: string, step: string, name: string): LocalHostView => ({
      ...page,
      task,
      plan: `Open example.com\n${step}\nReport the answer`,
      frontWindow: "Notes",
      marks: [{ id: 1, name, role: "Edit" }],
    });
    for (const v of [
      typing('Type "hello" in the box', 'Type "hello" in the box', "Search"),
      typing('Type "hello" into Submit note', 'Type "hello" into Submit note', "Submit note"),
      typing('Type "press enter"', 'Type "press enter"', "Search"),
      typing('Type "hello" in the search box', 'Type "hello" in the search box', "Search"),
    ]) {
      const text = v.task.match(/"([^"]+)"/)![1]!;
      const shortcut = obvious(v);
      expect(shortcut?.kind).toBe("act");
      expect(shortcut?.kind === "act" && shortcut.args.submit).toBeUndefined();
      const chosen = resolve({ action: "type", mark: 1, text, submit: true }, v);
      expect(chosen.kind === "act" && chosen.args.submit).toBeUndefined();
    }
    const asked = typing('Type "hello" and press Enter', 'Type "hello" and press Enter', "Note");
    expect(obvious(asked)).toMatchObject({ args: { submit: true } });
    expect(local.LOCAL_HOST_SYSTEM).not.toContain("submit:true for search");
  });

  test("keeps one action per decision", () => {
    expect(
      resolve({ action: "click", mark: 1, actions: [{ action: "click", mark: 2 }] }, page).kind,
    ).toBe("handoff");
  });
});

describe("local host executor health", () => {
  test("shares one outstanding warmup", async () => {
    let calls = 0;
    let release = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const model = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (!body.messages.length) {
        calls += 1;
        await gate;
      }
      return new Response(
        JSON.stringify({ message: { content: JSON.stringify({ action: "click", mark: 1 }) } }),
      );
    }) as unknown as typeof fetch;
    const a = new LocalHostExecutor(config, page.task, model);
    const b = new LocalHostExecutor(config, page.task, model);
    a.prewarm();
    a.prewarm();
    b.prewarm();
    expect(calls).toBe(1);
    release();
    await Bun.sleep(5);
    b.observe("HostComputer", { action: "screenshot" }, shot(page), false);
    expect((await b.next(""))?.reason).toBe("local");
    new LocalHostExecutor(config, page.task, model).prewarm();
    expect(calls).toBe(2);
  });

  test("reports real elapsed time when the model call throws", async () => {
    const model = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (!body.messages.length) return new Response("{}");
      await Bun.sleep(40);
      throw new Error("boom");
    }) as unknown as typeof fetch;
    const executor = await warmExecutor(page.task, model);
    executor.observe("HostComputer", { action: "screenshot" }, shot(page), false);
    const step = await executor.next("");
    expect(step?.reason).toBe("boom");
    expect(step?.ms).toBeGreaterThanOrEqual(25);
  });

  test("a failed capture does not count against the model", async () => {
    for (const failure of [
      { ok: false, error: "screen capture is unavailable", inputIssued: true },
      { ok: true, verified: false, summary: "Clicked. post-read failed", inputIssued: true },
      {
        ok: true,
        verified: false,
        telemetry: { version: 2, totalMs: 5, stages: {}, reason: "capture_failed" },
      },
      { ok: true, verified: false, sources: { uia: "timeout", ocr: "failed" } },
    ]) {
      const executor = await warmExecutor(page.task, fakeModel({ action: "click", mark: 1 }));
      for (let i = 0; i < 3; i += 1) {
        executor.observe("HostComputer", { action: "screenshot" }, shot(page), false);
        executor.beginStep();
        const step = await executor.next("");
        expect(step?.args).toBeTruthy();
        executor.observe("HostComputer", step?.args ?? {}, failure, failure.ok === false);
      }
    }
  });
});
