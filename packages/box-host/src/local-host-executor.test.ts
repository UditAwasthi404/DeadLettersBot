import { describe, expect, test } from "bun:test";
import {
  type LocalHostConfig,
  LocalHostExecutor,
  type LocalHostView,
  localHostConfig,
  nextPlanStep,
  obviousHostAction,
  pickLocalMarks,
  resolveLocalHostAction,
} from "./local-host-executor.ts";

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
