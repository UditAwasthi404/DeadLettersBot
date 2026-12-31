import { describe, expect, test } from "bun:test";
import type { InferenceSession, InferenceStreamEvent } from "@agentos/inference";
import type { ModelMessage } from "@agentos/shared";
import {
  MAX_COMPLETION_HOLDS,
  appendUnavailableVerificationNote,
  appendUnverifiedNote,
  parseVerificationVerdict,
  renderVerificationNudge,
  shouldVerifyCompletion,
  summarizeToolPayload,
  unwrapToolPayload,
  verifyTurnCompletion,
} from "./turn-verifier.ts";

function sessionReplying(
  reply: string,
  inspect?: (messages: ModelMessage[]) => void,
): InferenceSession {
  return {
    providerId: "mock",
    purpose: "summarization",
    async *streamComplete(messages): AsyncIterable<InferenceStreamEvent> {
      inspect?.(messages);
      yield { type: "token", delta: reply };
    },
  };
}

describe("unwrapToolPayload & summarizeToolPayload", () => {
  test("unwraps untrusted host_screen JSON and formats window + unchanged state", () => {
    const wrapped = {
      trust: "untrusted_external_data",
      source: "host_screen",
      content:
        '[UNTRUSTED_EXTERNAL_DATA]\n{"ok":true,"summary":"Clicking Screen did not visually change.","unchanged":true,"frontWindow":"OBS 33.0.1","screenSize":"1280x720"}\n[/UNTRUSTED_EXTERNAL_DATA]',
    };
    const inner = unwrapToolPayload(wrapped);
    expect(inner).toEqual({
      ok: true,
      summary: "Clicking Screen did not visually change.",
      unchanged: true,
      frontWindow: "OBS 33.0.1",
      screenSize: "1280x720",
    });
    const line = summarizeToolPayload("HostComputer", inner);
    expect(line).toContain('frontWindow="OBS 33.0.1"');
    expect(line).toContain("screen=1280x720");
  });

  test("puts verified, frontWindow, and controls ahead of Marks tail so truncation never hides them", () => {
    const hugeMarksSummary = `Clicked "Start Recording" — the control did NOT change state (still "Start Recording").\nMarks: ${Array.from({ length: 80 }, (_, i) => `${i + 1}:Control_${i + 1}`).join(", ")}`;
    const line = summarizeToolPayload("HostComputer", {
      ok: true,
      verified: false,
      frontWindow: "OBS 33.0.1 - Profile: Untitled",
      summary: hugeMarksSummary,
      elements: [{ name: "Start Recording" }, { name: "Settings" }],
      marks: Array.from({ length: 80 }, (_, i) => ({ id: i + 1, name: `Control_${i + 1}` })),
    });
    expect(line).toStartWith('verified=false | frontWindow="OBS 33.0.1 - Profile: Untitled"');
    expect(line).toContain('controls="Start Recording", "Settings"');
    expect(line).not.toContain("\nMarks:");
  });
});

describe("shouldVerifyCompletion", () => {
  test("verifies host and multi-step turns up to MAX_COMPLETION_HOLDS, skips chat and askFirst", () => {
    expect(
      shouldVerifyCompletion({
        endTurn: true,
        holds: 0,
        brief: null,
        hostActions: 3,
        browserActions: 0,
      }),
    ).toBe(true);
    expect(
      shouldVerifyCompletion({
        endTurn: true,
        holds: MAX_COMPLETION_HOLDS,
        brief: null,
        hostActions: 3,
        browserActions: 0,
      }),
    ).toBe(true);
    expect(
      shouldVerifyCompletion({
        endTurn: true,
        holds: MAX_COMPLETION_HOLDS + 1,
        brief: null,
        hostActions: 3,
        browserActions: 0,
      }),
    ).toBe(false);
    expect(
      shouldVerifyCompletion({
        endTurn: false,
        holds: 0,
        brief: null,
        hostActions: 3,
        browserActions: 0,
      }),
    ).toBe(false);
    expect(
      shouldVerifyCompletion({
        endTurn: true,
        holds: 0,
        brief: {
          kind: "transaction",
          goal: "book flight",
          surface: "vm",
          onScreen: true,
          steps: ["search"],
          sources: 2,
          deliverable: "",
          assumptions: [],
          askFirst: ["origin city"],
          confirmBefore: [],
        },
        hostActions: 0,
        browserActions: 0,
      }),
    ).toBe(false);
  });
});

describe("verifyTurnCompletion", () => {
  test("flags an incomplete OBS + Edge turn and attaches the screenshot to the verifier call", async () => {
    let seenMessages: ModelMessage[] = [];
    const session = sessionReplying(
      JSON.stringify({
        done: false,
        missing: [
          "OBS Studio never started recording (Start Recording was not clicked/confirmed)",
          "Edge search was typed without pressing Enter and no top 2-3 result tabs were opened",
        ],
        nextStep:
          "Focus OBS Studio, click the 'Start Recording' button in Controls, and confirm it changes to 'Stop Recording'.",
      }),
      (msgs) => {
        seenMessages = msgs;
      },
    );

    const outcome = await verifyTurnCompletion(session, {
      userPrompt:
        "First open OBS Studio and start recording, then open Edge and search headphones under 10000 and open 2-3 results",
      brief: null,
      proposedReply: "OBS recording started and top 3 results opened in Edge.",
      toolLog: [
        {
          name: "HostComputer",
          args: { action: "launch", target: "OBS Studio" },
          ok: true,
          result: 'Launched OBS Studio. | frontWindow="OBS 33.0.1"',
        },
        {
          name: "HostComputer",
          args: { action: "type", text: "headphones under 10000" },
          ok: true,
          result: 'Typed text. | frontWindow="New tab - Microsoft Edge"',
        },
      ],
      screenshot: { mediaType: "image/jpeg", data: "REAL_SCREEN_JPEG" },
      structuralState: {
        pendingDialog: { type: "confirm", message: "Submit order?" },
        browserUrl: "https://shop.example.com/checkout",
        lastMutationStatus: "POST api.example.com/graphql -> 200 (graphql/rpc error)",
      },
    });

    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") throw new Error("expected ok outcome");
    const verdict = outcome.verdict;
    expect(verdict.done).toBe(false);
    expect(verdict.missing).toHaveLength(2);
    expect(seenMessages[1]?.images?.[0]?.data).toBe("REAL_SCREEN_JPEG");
    expect(String(seenMessages[1]?.content)).toContain("BLOCKING BROWSER DIALOG OPEN");
    expect(String(seenMessages[1]?.content)).toContain(
      "POST api.example.com/graphql -> 200 (graphql/rpc error)",
    );
    const nudge = renderVerificationNudge(verdict);
    expect(nudge).toContain("NOT sent");
    expect(nudge).toContain("Start Recording");
  });

  test("returns unavailable outcome on malformed output or timeout and preserves lastMutationStatus in banner", async () => {
    expect(parseVerificationVerdict("not json")).toBeNull();
    expect(parseVerificationVerdict('{"done":false,"missing":[],"nextStep":""}')).toBeNull();
    expect(parseVerificationVerdict('{"done":true,"missing":["ignored"],"nextStep":"x"}')).toEqual({
      done: true,
      missing: [],
      nextStep: "",
    });

    const malformed = await verifyTurnCompletion(sessionReplying("not valid json"), {
      userPrompt: "submit form",
      brief: null,
      proposedReply: "Submitted!",
      toolLog: [],
    });
    expect(malformed).toEqual({
      status: "unavailable",
      reason: "malformed verifier response",
    });

    let transport: AbortSignal | undefined;
    const slowSession: InferenceSession = {
      providerId: "mock",
      purpose: "summarization",
      async *streamComplete(_messages, _tools, signal): AsyncIterable<InferenceStreamEvent> {
        transport = signal;
        await new Promise((resolve) => setTimeout(resolve, 120));
        yield { type: "token", delta: '{"done":true}' };
      },
    };
    const timedOut = await verifyTurnCompletion(slowSession, {
      userPrompt: "submit form",
      brief: null,
      proposedReply: "Submitted!",
      toolLog: [],
      timeoutMs: 25,
    });
    expect(transport?.aborted).toBe(true);
    expect(timedOut).toEqual({
      status: "unavailable",
      reason: "verifier timed out",
    });

    const banner = appendUnavailableVerificationNote(
      "Order submitted.",
      timedOut.status === "unavailable" ? timedOut.reason : "",
      "POST api.example.com/orders -> 200",
    );
    expect(banner).toContain("Screen verification unavailable (verifier timed out)");
    expect(banner).toContain("`POST api.example.com/orders -> 200`");
  });

  test("out of holds, the reply ships with what was not confirmed", () => {
    const text = appendUnverifiedNote("OBS recording started.", {
      done: false,
      missing: ["OBS still shows Start Recording"],
      nextStep: "click Start Recording",
    });
    expect(text).toStartWith("OBS recording started.");
    expect(text).toContain("Not confirmed on screen");
    expect(text).toContain("- OBS still shows Start Recording");
  });
});
