import { describe, expect, test } from "bun:test";
import type { HostEvidenceRequest, Observation } from "@agentos/shared";
import type { ToolLogEntry } from "./computer-mode.ts";
import {
  HostFinishReuse,
  type HostFinishReuseCheck,
  canUseQuickReport,
  hostFinishGuard,
} from "./host-finish.ts";

const profile: ToolLogEntry[] = [
  {
    name: "HostComputer",
    args: {
      action: "run",
      command: "Start-Process msedge 'https://www.example.com/in/real-profile/'",
    },
    ok: true,
    verified: true,
    result: 'verified=true | frontWindow="Profile - Microsoft Edge"',
  },
  {
    name: "HostComputer",
    args: { action: "screenshot" },
    ok: true,
    result: 'frontWindow="Profile - Microsoft Edge" | screen=1280x720',
  },
];

describe("host finish guard", () => {
  test("holds a missing-content reply when the screen still shows the section", () => {
    const verdict = hostFinishGuard({
      userPrompt: "Read the comments on this profile",
      proposedReply: "The page is black and there are no comments.",
      toolLog: profile,
      screenText: "Home Posts Comments Videos\nProfile header\nAbout this person",
      frontWindow: "Profile - Microsoft Edge",
    });
    expect(verdict?.done).toBe(false);
    expect(verdict?.missing.join(" ")).toMatch(/blank|comments/i);
  });

  test("holds a success reply after the last click failed", () => {
    const verdict = hostFinishGuard({
      userPrompt: "Click Posts and read them",
      proposedReply: "I opened Posts and read the latest updates.",
      toolLog: [
        ...profile,
        {
          name: "HostComputer",
          args: { action: "click", element: "Posts" },
          ok: false,
          resultOk: false,
          verified: false,
          result: 'Clicked "Posts" at 250,1576. outside the screenshot',
        },
      ],
      screenText: "Home Posts Comments",
      frontWindow: "Profile - Microsoft Edge",
    });
    expect(verdict?.done).toBe(false);
    expect(verdict?.nextStep).toContain("failed step");
  });

  test("holds a reply after the browser was left for another window", () => {
    const verdict = hostFinishGuard({
      userPrompt: "Read the comments on this profile",
      proposedReply: "I scrolled the feed and there are no comments.",
      toolLog: [
        ...profile,
        {
          name: "HostComputer",
          args: { action: "click", x: 250, y: 700 },
          ok: true,
          verified: false,
          result: 'frontWindow="Dynamic Island for Windows"',
        },
      ],
      screenText: "Dynamic Island",
      frontWindow: "Dynamic Island for Windows",
    });
    expect(verdict?.done).toBe(false);
  });

  test("holds a reply read from a different page than the one opened", () => {
    const verdict = hostFinishGuard({
      userPrompt: "Open https://www.example.com/in/real-profile/ and read the comments",
      proposedReply: "I scrolled the whole feed and found 3 comments.",
      toolLog: profile,
      screenText: "https://www.example.com/notifications/\nNotifications\nYou have no new alerts",
      frontWindow: "Notifications - Microsoft Edge",
    });
    expect(verdict?.done).toBe(false);
    expect(verdict?.missing[0]).toContain("/notifications");
  });

  test("allows an honest failure admission", () => {
    const verdict = hostFinishGuard({
      userPrompt: "Read the comments on this profile",
      proposedReply: "I could not read the comments because the Posts control stayed off screen.",
      toolLog: [
        {
          name: "HostComputer",
          args: { action: "click", element: "Posts" },
          ok: false,
          verified: false,
          result: "outside the screenshot",
        },
      ],
      screenText: "Home Posts Comments",
      frontWindow: "Profile - Microsoft Edge",
    });
    expect(verdict).toBeNull();
  });
});

const ON = { AGENTOS_HOST_REUSE_FINISH: "1" };

function observation(id = "o2", extra: Partial<Observation> = {}): Observation {
  return {
    version: 2,
    runId: "r1",
    observationId: id,
    captureId: "c2",
    capturedAt: 1_000,
    surface: "host",
    machine: { kind: "machine", id: "pc" },
    display: { id: "d1", scaleFactor: 1 },
    window: { id: "w1", title: "Untitled - Notepad" },
    document: null,
    focusedControl: null,
    geometry: {
      bounds: { x: 0, y: 0, width: 800, height: 600 },
      captureWidth: 800,
      captureHeight: 600,
      scaleX: 1,
      scaleY: 1,
    },
    redactedBlocks: [],
    coverage: { status: "visible" },
    sensitivity: { level: "none", reasons: [], maskVersion: "1" },
    ...extra,
  };
}

const args = { action: "type", text: "hello" };
const effect = { kind: "edit", status: "verified", proof: "field_readback", complete: true };
const identity = { window: "win-1", epoch: 4 };
const image = { mediaType: "image/png" as const, data: "cccc" };

function result(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: true,
    verified: true,
    inputIssued: true,
    observationId: "o2",
    taskRevision: 3,
    observation: observation(),
    frontWindow: "Untitled - Notepad",
    screenText: "File Edit View\nhello",
    effect,
    identity,
    sources: { uia: "complete", mask: "complete" },
    ...extra,
  };
}

const fresh = { ok: true, taskRevision: 3, revalidated: { observationId: "o2", fresh: true } };

function setup(recorded: Record<string, unknown> = result(), env: Record<string, string> = ON) {
  const reuse = new HostFinishReuse({ env });
  reuse.record({ args, result: recorded, image, revision: 3, owner: "bot", previousId: "o1" });
  const requests: HostEvidenceRequest[] = [];
  const check = (extra: Partial<HostFinishReuseCheck> = {}, reply: unknown = fresh) =>
    reuse.resolve({
      capabilities: ["evidence_v1", "revalidate"],
      state: { revision: 3, observationId: "o2", owner: "bot" },
      guard: {
        userPrompt: "Type hello in Notepad",
        proposedReply: "I typed hello in Notepad.",
        toolLog: [{ name: "HostComputer", args, ok: true, verified: true }],
      },
      revalidate: async (request) => {
        requests.push(request);
        return reply;
      },
      ...extra,
    });
  return { reuse, requests, check };
}

describe("host finish reuse", () => {
  test("reuses a verified observation once, after a current revalidation", async () => {
    const { check, requests } = setup();
    const outcome = await check({ remainingMs: 9_000 });
    expect(requests).toEqual([
      {
        purpose: "effect_check",
        required: ["controls"],
        attachment: false,
        remainingMs: 9_000,
        revalidate: "o2",
      },
    ]);
    expect(outcome).toMatchObject({
      kind: "reuse",
      effect,
      identity,
      capture: { fresh: true, id: "o2", window: "Untitled - Notepad", image },
    });
    expect(await check()).toMatchObject({ kind: "recapture", reason: "no_observation" });
    expect(requests).toHaveLength(1);
  });

  test("is off unless enabled and supported by the peer", async () => {
    for (const env of [
      {},
      { AGENTOS_HOST_REUSE_FINISH: "true" },
      { AGENTOS_HOST_REUSE_FINISH: "0" },
    ]) {
      const off = setup(result(), env as Record<string, string>);
      expect(await off.check()).toMatchObject({ kind: "recapture", reason: "disabled" });
      expect(off.requests).toHaveLength(0);
    }
    const peer = setup();
    expect(await peer.check({ capabilities: ["evidence_v1"] })).toMatchObject({
      reason: "unsupported_peer",
    });
    expect(await setup().check({ capabilities: undefined })).toMatchObject({
      reason: "unsupported_peer",
    });
    expect(peer.requests).toHaveLength(0);
  });

  test.each([
    ["no_effect", { effect: undefined }],
    ["no_effect", { effect: { ...effect, kind: "vibes" } }],
    ["no_effect", { effect: { ...effect, kind: "read" } }],
    ["no_effect", { effect: { ...effect, proof: "screen_changed" } }],
    ["effect_unverified", { effect: { ...effect, status: "unknown" } }],
    ["effect_unverified", { verified: false }],
    ["incomplete_evidence", { effect: { ...effect, complete: false } }],
    ["incomplete_evidence", { sources: { uia: "truncated" } }],
    ["incomplete_evidence", { sources: { mask: "failed" } }],
    ["incomplete_evidence", { observation: undefined }],
    [
      "incomplete_evidence",
      { observation: observation("o2", { coverage: { status: "partially_read" } }) },
    ],
    ["incomplete_evidence", { textCoverage: "partially_read" }],
    ["no_identity", { identity: undefined }],
    ["no_identity", { identity: { window: "", epoch: 1 } }],
    ["stale_revision", { taskRevision: 2 }],
    ["stale_revision", { taskRevision: undefined }],
    ["unusable_result", { ok: false }],
    ["unusable_result", { paused: true }],
    ["unusable_result", { duplicate: true }],
    ["unusable_result", { postReadFailed: true }],
    ["unusable_result", { captureFailed: true }],
    ["unusable_result", { batchStopped: { step: 0, reason: "x" } }],
    ["unusable_result", { needsConfirmation: true }],
    ["unusable_result", { observationId: "o1", observation: observation("o1") }],
    ["validator_failed", { validator: "NOT_DONE" }],
  ] as [string, Record<string, unknown>][])("refuses with %s (%#)", async (reason, extra) => {
    const { check, requests } = setup(result(extra));
    expect(await check()).toMatchObject({ kind: "recapture", reason });
    expect(requests).toHaveLength(0);
  });

  test.each([
    ["stale_revision", { revision: 4 }],
    ["stale_observation", { observationId: "o3" }],
    ["ownership_changed", { owner: "user" }],
    ["ownership_changed", { owner: undefined }],
    ["ownership_changed", { epoch: 5 }],
    ["workflow", { workflow: true }],
    ["approval_pending", { approvalPending: true }],
    ["interrupted", { interruption: { kind: "correction", reason: "changed" } }],
    ["interrupted", { interruption: { uncertainWrite: true } }],
    ["validator_failed", { validator: "BLOCKED" }],
    ["validator_failed", { validator: false }],
    ["generic_claim", { claim: "generic" }],
  ] as [string, Record<string, unknown>][])(
    "current state refuses with %s (%#)",
    async (reason, extra) => {
      const { check, requests } = setup();
      const state = { revision: 3, observationId: "o2", owner: "bot", ...extra };
      expect(await check({ state: state as HostFinishReuseCheck["state"] })).toMatchObject({
        kind: "recapture",
        reason,
      });
      expect(requests).toHaveLength(0);
    },
  );

  test("the finish guard still applies", async () => {
    const outcome = await setup().check({
      guard: {
        userPrompt: "Type hello in Notepad",
        proposedReply: "I typed hello.",
        toolLog: [{ name: "HostComputer", args, ok: false, verified: false }],
      },
    });
    expect(outcome).toMatchObject({ kind: "recapture", reason: "guard_held" });
    if (outcome.kind === "recapture") expect(outcome.verdict?.done).toBe(false);
  });

  test.each([
    ["stale", { ok: true, revalidated: { observationId: "o2", fresh: false } }],
    ["other observation", { ok: true, revalidated: { observationId: "o9", fresh: true } }],
    ["no proof", { ok: true, screenText: "hello" }],
    ["failed", { ...fresh, ok: false }],
    ["refused", { ...fresh, refused: true }],
    ["interrupted", { ...fresh, paused: true }],
    ["other revision", { ...fresh, taskRevision: 4 }],
    ["unsafe mask", { ...fresh, sources: { mask: "failed" } }],
    [
      "sensitive",
      {
        ...fresh,
        observation: observation("o2", {
          sensitivity: { level: "redacted", reasons: ["password"], maskVersion: "1" },
        }),
      },
    ],
    ["other window", { ...fresh, identity: { window: "win-2", epoch: 4 } }],
    ["other epoch", { ...fresh, identity: { window: "win-1", epoch: 5 } }],
    ["nothing", null],
  ] as [string, unknown][])("a %s revalidation falls back to recapture", async (_name, reply) => {
    const stored = result({ revalidated: { observationId: "o2", fresh: true } });
    expect(await setup(stored).check({}, reply)).toMatchObject({
      kind: "recapture",
      reason: "not_fresh",
    });
  });

  test("a revalidation error falls back to recapture", async () => {
    const outcome = await setup().check({
      revalidate: async () => {
        throw new Error("gone");
      },
    });
    expect(outcome).toMatchObject({ kind: "recapture", reason: "not_fresh" });
  });

  test("changes during revalidation are honored", async () => {
    const corrected = await setup().check({
      recheck: async () => ({ revision: 4, observationId: "o2", owner: "bot" }),
    });
    expect(corrected).toMatchObject({ kind: "recapture", reason: "stale_revision" });
    const t = setup();
    const dropped = await t.check({
      revalidate: async () => {
        t.reuse.invalidate();
        return fresh;
      },
    });
    expect(dropped).toMatchObject({ kind: "recapture", reason: "stale_observation" });
  });

  test("a later host result replaces the candidate", async () => {
    const t = setup();
    t.reuse.record({
      args: { action: "screenshot" },
      result: result(),
      revision: 3,
      owner: "bot",
    });
    expect(await t.check()).toMatchObject({ kind: "recapture", reason: "no_effect" });
  });

  test("required pixels must be present", async () => {
    const reuse = new HostFinishReuse({ env: ON });
    reuse.record({ args, result: result(), revision: 3, owner: "bot" });
    const outcome = await reuse.resolve({
      capabilities: ["revalidate"],
      state: { revision: 3, observationId: "o2", owner: "bot" },
      guard: { userPrompt: "Type hello", proposedReply: "Typed hello.", toolLog: [] },
      requirePixels: true,
      revalidate: async () => fresh,
    });
    expect(outcome).toMatchObject({ kind: "recapture", reason: "incomplete_evidence" });
  });

  test("only the runtime's own quick report may bypass verification", () => {
    const own = { quickStep: true, chosenAnswer: true, callId: "a", chosenId: "a" };
    expect(canUseQuickReport(own)).toBe(true);
    expect(canUseQuickReport({ ...own, quickStep: false })).toBe(false);
    expect(canUseQuickReport({ ...own, callId: "planner" })).toBe(false);
    expect(canUseQuickReport({ ...own, validator: "NOT_DONE" })).toBe(false);
    expect(canUseQuickReport({ ...own, validator: "DONE" })).toBe(true);
  });
});
