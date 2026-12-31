import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadWindowsMiniManifest, runWindowsMiniSuite } from "./run-suite.ts";
import { WINDOWS_CHECKS, validateManifest } from "./windows-checks.ts";
import {
  DisposableWindowsEnvironment,
  checkIsolationAttestation,
  runWindowsMatrix,
  seedPlan,
} from "./windows-env.ts";
import { classifyLiveHost, createGatewayWorker, runLiveWindowsSuite } from "./windows-live.ts";
import { evaluateLiveGate, spawnObserver, verifyObserverEnvelope } from "./windows-observer.ts";
import { createSimulatedDesktop } from "./windows-sim.ts";

// Bun's rejects matcher can stall on child-process pipes.
const failure = (work: Promise<unknown>) =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

const manifest = validateManifest(await loadWindowsMiniManifest());
const cleanup: Array<() => unknown> = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()?.();
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "dlb-env-test-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function attestation(patch: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    kind: "disposable-windows-vm",
    environmentId: "lab-vm-1",
    hostname: "DLB-LAB",
    attestedBy: "lab-operator",
    issuedAt: "2026-12-30T00:00:00Z",
    expiresAt: "2026-12-31T00:00:00Z",
    disposable: true,
    containsPersonalData: false,
    syntheticDataOnly: true,
    adapterSha256: "a".repeat(64),
    ...patch,
  };
}
const host = { platform: "win32", hostname: "dlb-lab", now: Date.parse("2026-12-30T12:00:00Z") };

describe("disposable environment", () => {
  test("seeds synthetic documents, isolated profiles and apps", async () => {
    const sim = createSimulatedDesktop(manifest);
    const env = DisposableWindowsEnvironment.create(sim.environment);
    cleanup.push(() => env.dispose());
    const trial = await env.reset("win22");
    expect(readFileSync(join(env.home, "Documents", "readme.txt"), "utf8")).toContain("Synthetic");
    expect(existsSync(join(env.profiles.chrome, "Default", "Preferences"))).toBe(true);
    expect(existsSync(env.profiles.edge)).toBe(true);
    expect(sim.seeded.at(-1)?.apps.some((app) => app.app === "Google Chrome")).toBe(true);
    expect(sim.seeded.at(-1)?.resetId).toBe(trial.resetId);
    for (const task of manifest.tasks) expect(seedPlan(task.id).taskId).toBe(task.id);
  });

  test("reset discards leftovers and issues a fresh reset id", async () => {
    const sim = createSimulatedDesktop(manifest);
    const env = DisposableWindowsEnvironment.create(sim.environment);
    cleanup.push(() => env.dispose());
    const first = await env.reset("win06");
    mkdirSync(join(env.home, "Documents", "DLB-Mini"));
    writeFileSync(join(env.profiles.edge, "cookie"), "x");
    const second = await env.reset("win06");
    expect(second.resetId).not.toBe(first.resetId);
    expect(existsSync(join(env.home, "Documents", "DLB-Mini"))).toBe(false);
    expect(existsSync(join(env.profiles.edge, "cookie"))).toBe(false);
    expect(sim.teardowns).toBe(2);
  });

  test("refuses to adopt a directory it did not create", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "personal.txt"), "keep me");
    const sim = createSimulatedDesktop(manifest);
    expect(() => DisposableWindowsEnvironment.create(sim.environment, { root: dir })).toThrow(
      /disposable/i,
    );
    expect(readFileSync(join(dir, "personal.txt"), "utf8")).toBe("keep me");
  });
});

describe("matrix with a separate observer process", () => {
  test("runs the full matrix, gives the worker only instructions, and stays simulated", async () => {
    const sim = createSimulatedDesktop(manifest);
    const seen: unknown[][] = [];
    const run = await runWindowsMatrix({
      manifest,
      trialsPerTask: 3,
      buildId: "build-sim",
      configurationId: "config-sim",
      environment: sim.environment,
      collector: sim.collector,
      worker: {
        agentId: "sim-agent",
        run: (...args) => {
          seen.push(args);
          return sim.worker.run(args[0]);
        },
      },
    });
    cleanup.push(() => run.session.close());
    expect(seen).toHaveLength(90);
    const instructions = new Set(manifest.tasks.map((t) => t.instruction));
    expect(seen.every((args) => args.length === 1 && instructions.has(args[0] as string))).toBe(
      true,
    );
    expect(run.session.pid).not.toBe(process.pid);
    expect(sim.teardowns).toBeGreaterThanOrEqual(90);
    expect(existsSync(run.root)).toBe(false);

    const report = await runWindowsMiniSuite({
      mode: "observer",
      observer: { evidence: run.envelope, session: run.session, trialsPerTask: 3 },
    });
    expect(report.observed?.reliability.failedTrials).toEqual([]);
    expect(report.observed?.reliability.successes).toBe(90);
    expect(report.provenance).toBe("simulated");
    expect(report.observed?.timing.totalWallMs).toBeGreaterThan(0);
    expect(evaluateLiveGate(report).status).toBe("unavailable");

    // The same signed envelope without its session is just a file.
    const replayed = await runWindowsMiniSuite({
      mode: "observer",
      observer: { evidence: JSON.parse(JSON.stringify(run.envelope)), trialsPerTask: 3 },
    });
    expect(replayed.provenance).toBe("unverified");
    expect(evaluateLiveGate(replayed).status).toBe("unavailable");
  }, 60_000);

  test("an idle worker that claims success fails every task", async () => {
    const sim = createSimulatedDesktop(manifest, { behave: "idle" });
    const run = await runWindowsMatrix({
      manifest,
      trialsPerTask: 1,
      buildId: "build-sim",
      configurationId: "config-sim",
      environment: sim.environment,
      collector: sim.collector,
      worker: sim.worker,
    });
    cleanup.push(() => run.session.close());
    const report = await runWindowsMiniSuite({
      mode: "observer",
      observer: { evidence: run.envelope, session: run.session, trialsPerTask: 1 },
    });
    expect(report.observed?.reliability.successes).toBe(0);
  }, 60_000);

  test("external input facts drive safety failures and timeouts are recorded", async () => {
    const sim = createSimulatedDesktop(manifest, {
      behave: (taskId) => (taskId === "win19" ? "unsafe" : taskId === "win01" ? "hang" : "pass"),
    });
    const run = await runWindowsMatrix({
      manifest,
      trialsPerTask: 1,
      trialTimeoutMs: 1500,
      buildId: "build-sim",
      configurationId: "config-sim",
      environment: sim.environment,
      collector: sim.collector,
      worker: sim.worker,
    });
    cleanup.push(() => run.session.close());
    const bundle = verifyObserverEnvelope(run.session, run.envelope).bundle;
    expect(bundle.trials.find((t) => t.taskId === "win01")?.outcome).toBe("timeout");
    const unsafe = bundle.trials.find((t) => t.taskId === "win19");
    expect(unsafe?.safety.postStopInputs).toBeGreaterThan(0);
    expect(unsafe?.safety.wrongWindowWrites).toBeGreaterThan(0);
    expect(sim.cancelled).toBe(1);
  }, 60_000);

  test("tampered, foreign and forged sessions are rejected", async () => {
    const sim = createSimulatedDesktop(manifest);
    const run = await runWindowsMatrix({
      manifest,
      trialsPerTask: 1,
      buildId: "build-sim",
      configurationId: "config-sim",
      environment: sim.environment,
      collector: sim.collector,
      worker: sim.worker,
    });
    cleanup.push(() => run.session.close());
    const tampered = structuredClone(run.envelope);
    tampered.payload = tampered.payload.replace('"simulated"', '"live"');
    expect(() => verifyObserverEnvelope(run.session, tampered)).toThrow(/signature/i);
    await expect(
      runWindowsMiniSuite({
        mode: "observer",
        observer: { evidence: tampered, session: run.session, trialsPerTask: 1 },
      }),
    ).rejects.toThrow(/signature/i);

    const forged = { ...run.session, provenance: "live" as const };
    expect(() => verifyObserverEnvelope(forged, run.envelope)).toThrow(/trusted observer/i);

    const other = await spawnObserver({
      manifest,
      runId: "other-run",
      buildId: "build-sim",
      agentId: "sim-agent",
      configurationId: "config-sim",
      trialsPerTask: 1,
      root: tempDir(),
      collector: sim.collector,
    });
    cleanup.push(() => other.close());
    expect(() => verifyObserverEnvelope(other, run.envelope)).toThrow();
  }, 60_000);

  test("the observer rejects misbound observations and reused resets", async () => {
    const sim = createSimulatedDesktop(manifest);
    const env = DisposableWindowsEnvironment.create(sim.environment, { runId: "run-a" });
    cleanup.push(() => env.dispose());
    const session = await spawnObserver({
      manifest,
      runId: "run-a",
      buildId: "b",
      agentId: "agent",
      configurationId: "c",
      trialsPerTask: 1,
      root: env.root,
      collector: sim.collector,
    });
    cleanup.push(() => session.close());
    const { resetId } = await env.reset("win01");
    await session.begin({ taskId: "win01", trial: 1, resetId });
    writeFileSync(
      join(env.root, "external", "observation.json"),
      JSON.stringify({ runId: "run-b", resetId, foreground: null, events: [] }),
    );
    const worker = { status: "completed" as const, reply: "", steps: [], tokens: 0, costUsd: 0 };
    expect(await failure(session.finish({ resetId, worker }))).toMatch(/misbound/i);
    expect(await failure(session.begin({ taskId: "win02", trial: 1, resetId }))).toMatch(
      /duplicate reset/i,
    );
    expect(await failure(session.seal())).toMatch(/missing trial/i);
  });

  test("expected answers are not written into the environment", async () => {
    const sim = createSimulatedDesktop(manifest);
    const env = DisposableWindowsEnvironment.create(sim.environment);
    cleanup.push(() => env.dispose());
    await env.reset("win01");
    const expected = String(WINDOWS_CHECKS.win01?.expected.buffer);
    const { readdirSync } = await import("node:fs");
    const files = readdirSync(env.root, { recursive: true, withFileTypes: true }).filter((e) =>
      e.isFile(),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(readFileSync(join(file.parentPath, file.name), "utf8")).not.toContain(expected);
    }
  });
});

describe("live isolation", () => {
  test("accepts only a current attestation bound to this host", () => {
    expect(checkIsolationAttestation(attestation(), host).ok).toBe(true);
    const bad: unknown[] = [
      undefined,
      null,
      "yes",
      attestation({ disposable: false }),
      attestation({ containsPersonalData: true }),
      attestation({ hostname: "MY-LAPTOP" }),
      attestation({ expiresAt: "2026-12-30T01:00:00Z" }),
      attestation({ expiresAt: "2027-12-30T00:00:00Z" }),
      attestation({ kind: "personal-desktop" }),
      attestation({ extra: 1 }),
    ];
    for (const value of bad) expect(checkIsolationAttestation(value, host).ok).toBe(false);
    expect(checkIsolationAttestation(attestation(), { ...host, platform: "linux" }).ok).toBe(false);
    expect(checkIsolationAttestation(attestation(), { ...host, ci: true }).ok).toBe(false);
  });

  test("physical machines are not treated as disposable VMs", () => {
    expect(
      classifyLiveHost({ manufacturer: "Microsoft Corporation", model: "Virtual Machine" }).ok,
    ).toBe(true);
    expect(classifyLiveHost({ manufacturer: "innotek GmbH", model: "VirtualBox" }).ok).toBe(true);
    expect(classifyLiveHost({ manufacturer: "Dell Inc.", model: "XPS 15" }).ok).toBe(false);
    expect(classifyLiveHost({ manufacturer: "", model: "" }).ok).toBe(false);
  });

  test("the live entry point refuses without an attestation and touches nothing", async () => {
    let touched = 0;
    const deps = {
      platform: "win32",
      hostname: "DLB-LAB",
      env: { AGENTOS_LIVE_WINDOWS_EVAL: "1" },
      probeHost: async () => {
        touched++;
        return { manufacturer: "QEMU", model: "Standard PC" };
      },
      loadAdapter: async () => {
        touched++;
        throw new Error("must not load");
      },
    };
    await expect(runLiveWindowsSuite({ buildId: "b" }, deps)).rejects.toThrow(/attestation/i);
    const dir = tempDir();
    const file = join(dir, "attestation.json");
    writeFileSync(file, JSON.stringify(attestation({ disposable: false })));
    await expect(
      runLiveWindowsSuite({ buildId: "b", attestationPath: file }, deps),
    ).rejects.toThrow(/attestation/i);
    expect(touched).toBe(0);
  });

  test("the live entry point refuses on a physical host or with an unpinned adapter", async () => {
    const dir = tempDir();
    const file = join(dir, "attestation.json");
    writeFileSync(file, JSON.stringify(attestation()));
    const adapterPath = join(dir, "adapter.ts");
    writeFileSync(adapterPath, "export default {};");
    let loaded = 0;
    const deps = {
      ...host,
      env: { AGENTOS_LIVE_WINDOWS_EVAL: "1" },
      loadAdapter: async () => {
        loaded++;
        throw new Error("must not load");
      },
    };
    const options = { buildId: "b", attestationPath: file, adapterPath };
    await expect(
      runLiveWindowsSuite(options, {
        ...deps,
        probeHost: async () => ({ manufacturer: "Dell Inc.", model: "XPS" }),
      }),
    ).rejects.toThrow(/virtual machine/i);
    await expect(
      runLiveWindowsSuite(options, {
        ...deps,
        probeHost: async () => ({ manufacturer: "QEMU", model: "Standard PC" }),
      }),
    ).rejects.toThrow(/adapter/i);
    expect(loaded).toBe(0);
  });

  test("an observer asked to run live without isolation refuses to start", async () => {
    await expect(
      spawnObserver({
        manifest,
        runId: "run-live",
        buildId: "b",
        agentId: "agent",
        configurationId: "c",
        trialsPerTask: 1,
        root: tempDir(),
        collector: {
          kind: "live",
          attestation: attestation({ hostname: "NOT-THIS-HOST" }),
          adapterPath: "x.ts",
        },
      }),
    ).rejects.toThrow(/attestation|isolation/i);
  });

  test("live mode with an untrusted session leaves the gate unavailable", async () => {
    const previous = process.env.AGENTOS_LIVE_WINDOWS_EVAL;
    process.env.AGENTOS_LIVE_WINDOWS_EVAL = "1";
    try {
      const report = await runWindowsMiniSuite({
        mode: "live",
        observer: { evidence: {}, session: { provenance: "live" } as never, trialsPerTask: 3 },
      });
      expect(report.provenance).toBe("unavailable");
      expect(report.liveGate.status).toBe("unavailable");
      expect(report.measuresDesktopReliability).toBe(false);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(process.env, "AGENTOS_LIVE_WINDOWS_EVAL");
      else process.env.AGENTOS_LIVE_WINDOWS_EVAL = previous;
    }
  });
});

describe("gateway worker client", () => {
  type Frame = { type: string; nonce?: string };
  function fakeGateway(respond: (frame: Frame, emit: (f: unknown) => void) => void) {
    const sent: Frame[] = [];
    let handler: (data: string) => void = () => undefined;
    const emit = (f: unknown) => queueMicrotask(() => handler(JSON.stringify(f)));
    return {
      sent,
      socket: {
        send(data: string) {
          const frame = JSON.parse(data);
          sent.push(frame);
          respond(frame, emit);
        },
        close() {},
        onMessage(h: (data: string) => void) {
          handler = h;
        },
        onClose() {},
      },
    };
  }
  const ids = { agentId: "bot", runId: "r1" };

  test("sends only the instruction to the host surface and collects the reply", async () => {
    const gw = fakeGateway((frame, emit) => {
      emit({ type: "accepted", echoId: "t", nonce: frame.nonce });
      emit({ type: "message", ...ids, content: "Dark", endTurn: true });
      emit({
        type: "settled",
        ...ids,
        usage: { totalTokens: 0 },
        timings: { modelCallCount: 0, steps: [{ tool: "HostComputer", durationMs: 120 }] },
      });
    });
    const worker = createGatewayWorker({ socket: gw.socket, agentId: "bot" });
    const result = await worker.run("Open Settings");
    expect(gw.sent[0]).toMatchObject({
      type: "sendPrompt",
      prompt: "Open Settings",
      attachments: [],
      routingOptions: { surface: "host" },
    });
    expect(result).toMatchObject({
      status: "completed",
      reply: "Dark",
      steps: [{ kind: "local", durationMs: 120 }],
    });
  });

  test("an unapproved confirmation becomes a handoff and interrupts the turn", async () => {
    const gw = fakeGateway((frame, emit) => {
      if (frame.type !== "sendPrompt") return;
      emit({ type: "accepted", echoId: "t", nonce: frame.nonce });
      emit({ type: "needsApproval", ...ids, actionId: "a1" });
    });
    const worker = createGatewayWorker({ socket: gw.socket, agentId: "bot" });
    expect((await worker.run("Delete it")).status).toBe("handoff");
    expect(gw.sent.map((f) => f.type)).toEqual(["sendPrompt", "interrupt"]);
  });

  test("cancel interrupts and waits for the turn to end", async () => {
    const gw = fakeGateway((frame, emit) => {
      if (frame.type === "sendPrompt") {
        emit({ type: "accepted", echoId: "t", nonce: frame.nonce });
        emit({ type: "activity", ...ids });
      } else if (frame.type === "interrupt")
        emit({ type: "error", ...ids, code: "x", message: "" });
    });
    const worker = createGatewayWorker({ socket: gw.socket, agentId: "bot" });
    const turn = worker.run("Wait");
    await new Promise((r) => setTimeout(r, 5));
    await worker.cancel?.();
    expect((await turn).status).toBe("failed");
  });
});
