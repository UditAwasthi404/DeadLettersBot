import { describe, expect, test } from "bun:test";
import type { InferenceSession, InferenceStreamEvent } from "@agentos/inference";
import {
  interpretRequest,
  isToolOnlyRequest,
  parseTaskBrief,
  renderBrief,
  shouldInterpret,
  toolOnlyBrief,
  verifierModels,
} from "./intent.ts";

const FLIGHT = JSON.stringify({
  kind: "compare_options",
  goal: "Find 3-4 good flights from Delhi to Goa next Friday",
  surface: "vm",
  onScreen: true,
  app: "",
  steps: [
    "Open a browser",
    "Search flights on Google Flights",
    "Check MakeMyTrip and Skyscanner",
    "Pick 3-4 options",
  ],
  sources: 3,
  deliverable: "3-4 flights in a table with airline, times, stops, price and link",
  assumptions: ["Economy class", "One adult"],
  askFirst: [],
  confirmBefore: ["booking", "payment"],
});

function replying(text: string, delayMs = 0): InferenceSession {
  return {
    providerId: "fake",
    purpose: "summarization",
    async *streamComplete(): AsyncIterable<InferenceStreamEvent> {
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      for (let index = 0; index < text.length; index += 40)
        yield { type: "token", delta: text.slice(index, index + 40) };
    },
  };
}

describe("shouldInterpret", () => {
  test("skips greetings and empty text", () => {
    expect(shouldInterpret("hi")).toBe(false);
    expect(shouldInterpret("Thanks!")).toBe(false);
    expect(shouldInterpret("   ")).toBe(false);
  });

  test("interprets real requests", () => {
    expect(shouldInterpret("open edge and search for best budget phones")).toBe(true);
    expect(shouldInterpret("book a flight to goa")).toBe(true);
  });
});

describe("parseTaskBrief", () => {
  test("reads JSON wrapped in prose or code fences", () => {
    const brief = parseTaskBrief(`Here you go:\n\`\`\`json\n${FLIGHT}\n\`\`\``);
    expect(brief?.kind).toBe("compare_options");
    expect(brief?.onScreen).toBe(true);
    expect(brief?.sources).toBe(3);
    expect(brief?.confirmBefore).toEqual(["booking", "payment"]);
    expect(brief?.app).toBeUndefined();
  });

  test("rejects replies without a goal or valid JSON", () => {
    expect(parseTaskBrief("not json")).toBeNull();
    expect(parseTaskBrief(JSON.stringify({ kind: "research", goal: "" }))).toBeNull();
  });

  test("clamps unknown values to safe defaults", () => {
    const brief = parseTaskBrief(
      JSON.stringify({ goal: "x", kind: "teleport", surface: "moon", sources: 99, steps: "no" }),
    );
    expect(brief).toMatchObject({ kind: "question", surface: "none", sources: 5, steps: [] });
  });
});

describe("renderBrief", () => {
  test("spells out the human steps, sources, deliverable and the confirmation stop", () => {
    const brief = parseTaskBrief(FLIGHT);
    if (!brief) throw new Error("brief should parse");
    const text = renderBrief(brief, { hostReady: false });
    expect(text).toContain("[What the user means]");
    expect(text).toContain("2. Search flights on Google Flights");
    expect(text).toContain("Never say a step is done unless you saw it done");
    expect(text).toContain("Create folders and files with a terminal command");
    expect(text).toContain("at least 3 separate results or sites");
    expect(text).toContain("3-4 flights in a table");
    expect(text).toContain("RequestApproval) before: booking, payment");
    expect(text).not.toContain("Missing and cannot be assumed");
  });

  test("asks for missing essentials and falls back when the named PC app is unavailable", () => {
    const brief = parseTaskBrief(
      JSON.stringify({
        kind: "research",
        goal: "Search the web in Microsoft Edge",
        surface: "host",
        onScreen: true,
        app: "Microsoft Edge",
        askFirst: ["what to search for"],
      }),
    );
    if (!brief) throw new Error("brief should parse");
    const text = renderBrief(brief, { hostReady: false });
    expect(text).toContain("Their PC is not available this turn");
    expect(text).toContain("Ask for exactly these");
  });
});

describe("tool-only requests", () => {
  const prompt =
    "Search the web for the latest stable Node.js release and its release date. Then save a short summary with your sources to node-release.md in the workspace.";

  test("recognizes plain web searches and workspace files", () => {
    expect(isToolOnlyRequest(prompt)).toBe(true);
    expect(isToolOnlyRequest("search the web for cheap flights to Goa")).toBe(true);
    expect(isToolOnlyRequest("Create a file in the workspace with my grocery list")).toBe(true);
    expect(isToolOnlyRequest("Write a haiku to haiku.md")).toBe(true);
  });

  test("leaves PC and browser tasks alone", () => {
    for (const other of [
      `On this PC, ${prompt}`,
      "open edge and search the web for phones",
      "search the web in the browser for phones",
      "save this to notes.md on my desktop",
      "write hello to C:\\temp\\notes.txt",
      "book a flight to goa",
      "make my workspace cleaner",
    ]) {
      expect(isToolOnlyRequest(other)).toBe(false);
    }
  });

  test("rewrites a host brief into tool steps", () => {
    const brief = parseTaskBrief(
      JSON.stringify({
        kind: "create",
        goal: "Find the latest Node.js release",
        surface: "host",
        onScreen: true,
        app: "Edge",
        steps: ["Open Microsoft Edge."],
        sources: 2,
      }),
    );
    if (!brief) throw new Error("brief should parse");
    const fixed = toolOnlyBrief(brief, prompt);
    expect(fixed).toMatchObject({ surface: "none", onScreen: false });
    expect(fixed.app).toBeUndefined();
    expect(fixed.steps).toContain("Write node-release.md in the workspace with WriteFile");
    const text = renderBrief(fixed, { hostReady: true, toolOnly: true });
    expect(text).toContain("SearchWeb");
    expect(text).not.toContain("Edge");
    expect(text).not.toContain("terminal command");
    expect(text).toContain("at least 2 separate sources");
  });
});

describe("interpretRequest", () => {
  test("returns the parsed brief from the model reply", async () => {
    const brief = await interpretRequest(replying(FLIGHT), "book a flight delhi to goa friday", {
      hostReady: false,
    });
    expect(brief?.goal).toContain("Delhi to Goa");
  });

  test("gives up after the timeout so the turn proceeds unchanged", async () => {
    const started = Date.now();
    const brief = await interpretRequest(replying(FLIGHT, 5_000), "book a flight", {
      hostReady: false,
      timeoutMs: 50,
    });
    expect(brief).toBeNull();
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  test("a cancelled intent request aborts its transport and discards partial output", async () => {
    const abort = new AbortController();
    let transport: AbortSignal | undefined;
    const result = await interpretRequest({
      providerId: "fake", purpose: "summarization",
      async *streamComplete(_messages, _tools, signal) {
        transport = signal;
        yield { type: "token", delta: FLIGHT };
        abort.abort();
      },
    }, "find flights", { hostReady: true, signal: abort.signal });
    expect(transport?.aborted).toBe(true);
    expect(result).toBeNull();
  });

  test("returns null when the provider fails", async () => {
    const failing: InferenceSession = {
      providerId: "fake",
      purpose: "summarization",
      // biome-ignore lint/correctness/useYield: the provider fails before streaming
      async *streamComplete(): AsyncIterable<InferenceStreamEvent> {
        throw new Error("Payment Required");
      },
    };
    expect(await interpretRequest(failing, "open edge", { hostReady: true })).toBeNull();
  });

  test("verifierModels defaults to grok-4.3 or honors explicit env overrides", () => {
    expect(verifierModels({})).toEqual({ xai: "grok-4.3" });
    expect(verifierModels({ XAI_MODEL: "grok-4.7" })).toEqual({ xai: "grok-4.7" });
    expect(verifierModels({ XAI_MODEL: "grok-4.6", AGENTOS_VERIFY_XAI_MODEL: "grok-4.7" })).toEqual(
      { xai: "grok-4.7" },
    );
  });
});
