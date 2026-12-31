import { describe, expect, test } from "bun:test";
import type { HostComputerResultFrame, Observation } from "@agentos/shared";
import { encodeHostResult, finishCapture, hostResultPayload, readHostResult } from "./host-evidence.ts";

const observation: Observation = {
  version: 2, runId: "r1", observationId: "o1", captureId: "c1", capturedAt: 123,
  surface: "host", machine: { kind: "machine", id: "pc" }, display: { id: "d1", scaleFactor: 1 },
  window: null, document: null, focusedControl: null,
  geometry: { bounds: { x: 0, y: 0, width: 800, height: 600 }, captureWidth: 800,
    captureHeight: 600, scaleX: 1, scaleY: 1 },
  redactedBlocks: [], coverage: { status: "visible" },
  sensitivity: { level: "none", reasons: [], maskVersion: "1" },
};
const frame: HostComputerResultFrame = {
  type: "hostComputerResult", runId: "r1", actionId: "a1", observationId: "o1",
  ok: true, observation, taskRevision: 3, result: { ok: true, screenText: "hello" },
};

describe("desktop observation transport", () => {
  test("a reply must match the run, observation, machine and task revision", () => {
    const encoded = encodeHostResult(frame);
    expect(readHostResult(encoded, "pc", 3).ok).toBe(true);
    expect(readHostResult(encoded, "pc", 4).lostAck).toBe(true);
    expect(readHostResult(encoded, "other", 3).lostAck).toBe(true);
    expect(hostResultPayload({ ...frame, runId: "different" }).lostAck).toBe(true);
    expect(hostResultPayload({ ...frame, observationId: "different" }).lostAck).toBe(true);
    expect(hostResultPayload({ ...frame, ok: false }).ok).toBe(false);
    expect(readHostResult("{}", "pc").verified).not.toBe(true);
    expect(readHostResult("broken", "pc").lostAck).toBe(true);
  });

  test("withheld observations never leak raw nested output", () => {
    const encoded = encodeHostResult({
      ...frame, observation: { ...observation, sensitivity: { level: "withheld", maskVersion: "2", reasons: ["password"] } },
      result: { image: { data: "SECRET" }, draftText: "SECRET", pending: { text: "SECRET" }, summary: "SECRET" },
    });
    expect(encoded).not.toContain("SECRET");
    expect(JSON.parse(encoded).sensitiveGatePaused).toBe(true);
  });

  test("large replies discard pixels first and never yield broken JSON", () => {
    const large = "猫".repeat(150_000);
    expect(JSON.parse(encodeHostResult({ ...frame, result: { image: { data: large }, screenText: "7" } })))
      .toMatchObject({ ok: true, imageOmitted: true, screenText: "7" });
    expect(JSON.parse(encodeHostResult({ ...frame, result: { screenText: large } })))
      .toMatchObject({ ok: false, lostAck: true });
  });

  test("a blocked, stale or replayed capture cannot contribute text or pixels", () => {
    const good = { ...hostResultPayload(frame), image: { data: "aGVsbG8=", mediaType: "image/png" } };
    expect(finishCapture(good, "o0")).toMatchObject({ fresh: true, coverage: "visible", text: "hello" });
    for (const bad of [{ ...good, stale: true }, { ...good, blocker: "dialog" }, good]) {
      expect(finishCapture(bad, bad === good ? "o1" : "o0")).toMatchObject({
        fresh: false, image: null, text: "", id: "",
      });
    }
  });
});

describe("optional desktop evidence and telemetry", () => {
  const telemetry = {
    version: 2 as const, totalMs: 300, stages: { uia: 140, ocr: 180, grab: 0 },
    mechanism: "cdp" as const, attempts: [{ mechanism: "cdp" as const, outcome: "issued" as const }],
    cache: "none" as const, bytes: 2048, reason: "target_ambiguous",
  };
  const effect = { kind: "scroll" as const, status: "verified" as const, proof: "pane_offset", complete: true };
  const sources = { uia: "complete" as const, ocr: "timeout" as const };
  const identity = { window: "w-abc", document: "d-abc", epoch: 2 };
  const revalidated = { observationId: "o0", fresh: true };

  test("valid fields survive transport without unknown extras", () => {
    const result = {
      ok: true,
      telemetry: { ...telemetry, extra: "x", stages: { ...telemetry.stages, bogus: 5 } },
      effect: { ...effect, extra: "x" }, sources, identity: { ...identity, hwnd: 1234 }, revalidated,
    };
    const payload = readHostResult(encodeHostResult({ ...frame, result }), "pc", 3);
    expect(payload.telemetry).toEqual(telemetry);
    expect(payload.effect).toEqual(effect);
    expect(payload.sources).toEqual(sources);
    expect(payload.identity).toEqual(identity);
    expect(payload.revalidated).toEqual(revalidated);
  });

  test("invalid optional fields are dropped and the result is kept", () => {
    const bad = {
      ok: true, screenText: "hello", telemetry: { version: 1, totalMs: 5 },
      effect: { kind: "nope" }, sources: "uia", identity: { window: "", epoch: -1 }, revalidated: 7,
    };
    for (const payload of [hostResultPayload({ ...frame, result: bad }), readHostResult(JSON.stringify(bad), "pc")]) {
      expect(payload.ok).toBe(true);
      expect(payload.screenText).toBe("hello");
      for (const key of ["telemetry", "effect", "sources", "identity", "revalidated"]) {
        expect(key in payload).toBe(false);
      }
    }
    expect("telemetry" in hostResultPayload(frame)).toBe(false);
  });

  test("the withheld path keeps only content-free telemetry", () => {
    const result = {
      skipScreenshot: true, screenText: "SECRET",
      telemetry: { ...telemetry, reason: "hunter2", note: "SECRET" },
      effect, sources, identity: { ...identity, window: "SECRET" }, revalidated,
    };
    for (const payload of [hostResultPayload({ ...frame, result }), readHostResult(JSON.stringify(result), "pc")]) {
      const { reason: _reason, ...safe } = telemetry;
      expect(payload.telemetry).toEqual(safe);
      const text = JSON.stringify([payload.telemetry, payload.identity]);
      expect(text).not.toContain("SECRET");
      expect(text).not.toContain("hunter2");
      for (const key of ["effect", "sources", "identity", "revalidated"]) expect(key in payload).toBe(false);
    }
    expect(JSON.stringify(hostResultPayload({ ...frame, result }))).not.toContain("SECRET");
  });
});
