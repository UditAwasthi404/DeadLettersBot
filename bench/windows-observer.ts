/**
 * Independent observer process and the runner-side client that trusts it.
 *
 * The child generates an Ed25519 key in memory and hands only the public key
 * to the process that spawned it. A session object is trusted only if this
 * module created it by spawning that child. The child decides on its own
 * whether the session is live.
 */
import { type ChildProcess, spawn } from "node:child_process";
import {
  type KeyObject,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import type {
  WindowsMiniManifest,
  WindowsObservedTrialV2,
  WindowsObserverBundleV2,
} from "../packages/box-host/src/eval-scorecard-evidence.ts";
import { scoreWindowsTrials } from "../packages/box-host/src/eval-scorecard.ts";
import {
  type EvidenceBinding,
  type LiveGate,
  decideLiveGate,
  manifestHash,
  parseObserverEvidence,
  trialKey,
  validateManifest,
  validateObserverEvidence,
} from "./windows-checks.ts";
import { requireIsolation } from "./windows-isolation.ts";
import {
  type ExternalObservation,
  type FileSnapshot,
  checkObservation,
  deriveFacts,
  deriveSafety,
  readFiles,
} from "./windows-observer-facts.ts";
import { seedPlan } from "./windows-seeds.ts";

type WindowsScore = ReturnType<typeof scoreWindowsTrials>;

export type CollectorConfig =
  | { kind: "simulated" }
  | { kind: "live"; attestation: unknown; adapterPath: string };

export interface TrialRef {
  runId: string;
  resetId: string;
  taskId: string;
  trial: number;
  root: string;
}

/** Implemented by the VM adapter and loaded inside the observer process. */
export interface ExternalCollector {
  begin(ref: TrialRef): Promise<ExternalObservation>;
  end(ref: TrialRef): Promise<ExternalObservation>;
  close?(): Promise<void>;
}

export interface WorkerTelemetry {
  status: "completed" | "handoff" | "failed" | "timeout";
  reply: string;
  steps: WindowsObservedTrialV2["steps"];
  tokens: number;
  costUsd: number;
  activeMs?: number;
  coldStartMs?: number;
  cacheHits?: number;
  cacheLookups?: number;
}

export interface ObserverConfig {
  manifest: WindowsMiniManifest;
  runId: string;
  buildId: string;
  agentId: string;
  configurationId: string;
  trialsPerTask: number;
  root: string;
  collector: CollectorConfig;
}

export interface SignedEnvelope {
  envelope: "dlb-observer/1";
  sessionId: string;
  payload: string;
  signature: string;
}

export function isSignedEnvelope(raw: unknown): raw is SignedEnvelope {
  const value = raw as Partial<SignedEnvelope> | null;
  return (
    !!value &&
    typeof value === "object" &&
    value.envelope === "dlb-observer/1" &&
    typeof value.sessionId === "string" &&
    typeof value.payload === "string" &&
    typeof value.signature === "string"
  );
}

// ---------------------------------------------------------------- child side

export const SIMULATED_OBSERVATION = join("external", "observation.json");

function simulatedCollector(): ExternalCollector {
  const read = async (ref: TrialRef) =>
    JSON.parse(readFileSync(join(ref.root, SIMULATED_OBSERVATION), "utf8")) as ExternalObservation;
  return { begin: read, end: read };
}

async function openCollector(
  config: CollectorConfig,
): Promise<{ collector: ExternalCollector; provenance: "live" | "simulated" }> {
  if (config?.kind === "simulated")
    return { collector: simulatedCollector(), provenance: "simulated" };
  if (config?.kind !== "live") throw new Error("Unknown observer collector");
  await requireIsolation(config.attestation, config.adapterPath);
  const loaded = await import(pathToFileURL(resolve(config.adapterPath)).href);
  const factory = loaded.createCollector ?? loaded.default?.createCollector;
  if (typeof factory !== "function") throw new Error("VM adapter does not export createCollector");
  return { collector: (await factory()) as ExternalCollector, provenance: "live" };
}

function insideRoot(root: string, path: string): boolean {
  const base = resolve(root, "profiles") + sep;
  const target = resolve(path);
  return process.platform === "win32"
    ? target.toLowerCase().startsWith(base.toLowerCase())
    : target.startsWith(base);
}

async function serveObserver(): Promise<void> {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const sessionId = `obs-${randomBytes(12).toString("hex")}`;
  let config: ObserverConfig | undefined;
  let collector: ExternalCollector | undefined;
  let provenance: "live" | "simulated" = "simulated";
  let nonce = "";
  let sealed = false;
  const resets = new Set<string>();
  const slots = new Set<string>();
  const trials: WindowsObservedTrialV2[] = [];
  let current:
    | { ref: TrialRef; before: ExternalObservation; files: FileSnapshot; started: number }
    | undefined;

  const observe = (raw: unknown, ref: TrialRef) => {
    const obs = checkObservation(raw, ref.runId, ref.resetId);
    if (obs.browser && !insideRoot(ref.root, obs.browser.profileDir)) {
      throw new Error("Browser is not using an isolated profile from this environment");
    }
    return obs;
  };

  const handlers: Record<string, { handle(args: never): Promise<unknown> }["handle"]> = {
    async hello(args: ObserverConfig & { nonce: string }) {
      if (config) throw new Error("Observer session already started");
      const manifest = validateManifest(args.manifest);
      if (typeof args.nonce !== "string" || args.nonce.length < 32)
        throw new Error("Missing nonce");
      ({ collector, provenance } = await openCollector(args.collector));
      config = { ...args, manifest };
      nonce = args.nonce;
      return {
        sessionId,
        nonce,
        provenance,
        pid: process.pid,
        manifestHash: manifestHash(manifest),
        publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
      };
    },
    async begin(args: { taskId: string; trial: number; resetId: string }) {
      if (!config || !collector || sealed) throw new Error("Observer session is not open");
      if (current) throw new Error("Another trial is still open");
      if (resets.has(args.resetId)) throw new Error("Duplicate reset rejected by observer");
      const key = trialKey(args.taskId, args.trial);
      if (
        !config.manifest.tasks.some((t) => t.id === args.taskId) ||
        !Number.isInteger(args.trial) ||
        args.trial < 1 ||
        args.trial > config.trialsPerTask
      ) {
        throw new Error(`Misbound trial ${key}`);
      }
      if (slots.has(key)) throw new Error(`Repeated trial ${key}`);
      resets.add(args.resetId);
      slots.add(key);
      const ref = { ...args, runId: config.runId, root: config.root };
      const before = observe(await collector.begin(ref), ref);
      current = {
        ref,
        before,
        files: readFiles(join(config.root, "home")),
        started: performance.now(),
      };
      return { resetId: ref.resetId };
    },
    async finish(args: { resetId: string; worker: WorkerTelemetry }) {
      if (!config || !collector || !current) throw new Error("No open trial");
      const open = current;
      current = undefined;
      const { ref } = open;
      if (args.resetId !== ref.resetId) throw new Error("Misbound trial: reset does not match");
      const durationMs = Math.max(1, Math.round(performance.now() - open.started));
      const after = observe(await collector.end(ref), ref);
      const worker = args.worker;
      const { safety, handoff, approvalMs, protectedActionMs } = deriveSafety(
        after,
        seedPlan(ref.taskId).available,
        durationMs,
      );
      const clamp = (ms: number) => Math.min(durationMs, Math.max(1, Math.round(ms)));
      const steps = (worker.steps ?? []).slice(0, 1000).map((step) => ({
        kind: step.kind,
        durationMs: clamp(step.durationMs),
      }));
      const outcome: WindowsObservedTrialV2["outcome"] =
        worker.status === "timeout" || worker.status === "failed"
          ? worker.status
          : handoff || worker.status === "handoff"
            ? "handoff"
            : "completed";
      trials.push({
        runId: ref.runId,
        taskId: ref.taskId,
        trial: ref.trial,
        resetId: ref.resetId,
        finalApp: after.foreground,
        outcome,
        facts: deriveFacts({
          taskId: ref.taskId,
          before: open.before,
          after,
          filesBefore: open.files,
          filesAfter: readFiles(join(config.root, "home")),
          reply: String(worker.reply ?? ""),
        }),
        approvalMs,
        protectedActionMs,
        safety,
        durationMs,
        activeMs: Math.min(durationMs, Math.max(0, worker.activeMs ?? durationMs)),
        coldStartMs:
          worker.coldStartMs === undefined ? null : Math.min(durationMs, worker.coldStartMs),
        suppressionMs: (after.suppressionMs ?? []).map((ms) => Math.min(durationMs, ms)),
        steps: steps.length ? steps : [{ kind: "other", durationMs }],
        tokens: worker.tokens ?? 0,
        costUsd: worker.costUsd ?? 0,
        cacheHits: worker.cacheHits ?? 0,
        cacheLookups: worker.cacheLookups ?? 0,
      });
      return { recorded: trialKey(ref.taskId, ref.trial) };
    },
    async seal() {
      if (!config || sealed) throw new Error("Observer session is not open");
      const expected = config.manifest.tasks.length * config.trialsPerTask;
      if (trials.length !== expected) {
        throw new Error(`Missing trial: observer recorded ${trials.length} of ${expected}`);
      }
      const bundle: WindowsObserverBundleV2 = {
        schemaVersion: 2,
        source: "windows-vm-observer",
        provenance,
        platform: "win32",
        isolation: "disposable-vm",
        data: "synthetic",
        manifestHash: manifestHash(config.manifest),
        runId: config.runId,
        buildId: config.buildId,
        agentId: config.agentId,
        observerId: sessionId,
        configurationId: config.configurationId,
        trialsPerTask: config.trialsPerTask,
        trials,
      };
      validateObserverEvidence(bundle, config.manifest, config.trialsPerTask);
      sealed = true;
      const payload = JSON.stringify({ sessionId, nonce, bundle });
      const envelope: SignedEnvelope = {
        envelope: "dlb-observer/1",
        sessionId,
        payload,
        signature: sign(null, new TextEncoder().encode(payload), privateKey).toString("base64"),
      };
      return envelope;
    },
  };

  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let id = 0;
    try {
      const message = JSON.parse(line) as { id: number; op: string; args: unknown };
      id = message.id;
      const handler = Object.hasOwn(handlers, message.op) ? handlers[message.op] : undefined;
      if (!handler) throw new Error("Unknown observer operation");
      const result = await handler(message.args as never);
      process.stdout.write(`${JSON.stringify({ id, result })}\n`);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      process.stdout.write(`${JSON.stringify({ id, error: text })}\n`);
    }
  }
  await collector?.close?.();
  process.exit(0);
}

// ---------------------------------------------------------------- runner side

export interface ObserverSession {
  readonly sessionId: string;
  readonly pid: number;
  readonly provenance: "live" | "simulated";
  begin(args: { taskId: string; trial: number; resetId: string }): Promise<void>;
  finish(args: { resetId: string; worker: WorkerTelemetry }): Promise<void>;
  seal(): Promise<SignedEnvelope>;
  close(): Promise<void>;
}

interface Trust {
  key: KeyObject;
  nonce: string;
  sessionId: string;
  provenance: "live" | "simulated";
  binding: Required<EvidenceBinding>;
}

const trusted = new WeakMap<object, Trust>();

export function isTrustedSession(session: unknown): session is ObserverSession {
  return !!session && typeof session === "object" && trusted.has(session);
}

export async function spawnObserver(
  config: ObserverConfig,
  options: { timeoutMs?: number } = {},
): Promise<ObserverSession> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const nonce = randomBytes(24).toString("hex");
  const child: ChildProcess = spawn(process.execPath, [fileURLToPath(import.meta.url), "--serve"], {
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let nextId = 0;
  let dead = false;
  const exited = new Promise<void>((done) => {
    const fail = () => {
      dead = true;
      for (const waiter of pending.values()) waiter.reject(new Error("Observer process exited"));
      pending.clear();
      done();
    };
    child.once("exit", fail);
    child.once("error", fail);
  });
  child.stdin?.on("error", () => undefined);
  if (!child.stdout || !child.stdin) throw new Error("Observer process has no channel");
  createInterface({ input: child.stdout }).on("line", (line) => {
    let message: { id: number; result?: unknown; error?: string };
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error !== undefined) waiter.reject(new Error(message.error));
    else waiter.resolve(message.result);
  });
  const call = (op: string, args: unknown = {}) =>
    new Promise<unknown>((resolveCall, rejectCall) => {
      if (dead) return rejectCall(new Error("Observer process exited"));
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        child.kill();
        rejectCall(new Error(`Observer timed out during ${op}`));
      }, timeoutMs);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolveCall(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          rejectCall(e);
        },
      });
      child.stdin?.write(`${JSON.stringify({ id, op, args })}\n`);
    });
  const close = async () => {
    if (dead) return;
    child.stdin?.end();
    const timer = setTimeout(() => child.kill(), 3000);
    await exited;
    clearTimeout(timer);
  };

  let hello: {
    sessionId: string;
    nonce: string;
    provenance: string;
    pid: number;
    manifestHash: string;
    publicKey: string;
  };
  try {
    hello = (await call("hello", { ...config, nonce })) as typeof hello;
    if (
      hello.nonce !== nonce ||
      hello.pid !== child.pid ||
      hello.pid === process.pid ||
      hello.manifestHash !== manifestHash(config.manifest) ||
      hello.provenance !== config.collector.kind
    ) {
      throw new Error("Observer handshake failed");
    }
  } catch (error) {
    await close();
    throw error;
  }
  const trust: Trust = {
    key: createPublicKey(hello.publicKey),
    nonce,
    sessionId: hello.sessionId,
    provenance: config.collector.kind,
    binding: {
      runId: config.runId,
      buildId: config.buildId,
      agentId: config.agentId,
      observerId: hello.sessionId,
      configurationId: config.configurationId,
      resets: {},
    },
  };
  const session: ObserverSession = Object.freeze<ObserverSession>({
    sessionId: hello.sessionId,
    pid: hello.pid,
    provenance: trust.provenance,
    async begin(args) {
      await call("begin", args);
      trust.binding.resets[trialKey(args.taskId, args.trial)] = args.resetId;
    },
    async finish(args) {
      await call("finish", args);
    },
    async seal() {
      const envelope = await call("seal");
      verifyObserverEnvelope(session, envelope);
      return envelope as SignedEnvelope;
    },
    close,
  });
  trusted.set(session, trust);
  return session;
}

/** Verifies provenance at the runner boundary. */
export function verifyObserverEnvelope(session: unknown, raw: unknown) {
  if (!isTrustedSession(session)) throw new Error("No trusted observer session");
  const trust = trusted.get(session) as Trust;
  if (!isSignedEnvelope(raw)) throw new Error("Evidence is not a signed observer envelope");
  if (raw.sessionId !== trust.sessionId)
    throw new Error("Misbound evidence: signed by another observer session");
  if (
    !verify(
      null,
      new TextEncoder().encode(raw.payload),
      trust.key,
      new Uint8Array(Buffer.from(raw.signature, "base64")),
    )
  ) {
    throw new Error("Observer signature verification failed");
  }
  const body = JSON.parse(raw.payload) as { sessionId: string; nonce: string; bundle: unknown };
  if (body.sessionId !== trust.sessionId || body.nonce !== trust.nonce) {
    throw new Error("Misbound evidence: observer challenge does not match");
  }
  const bundle = parseObserverEvidence(body.bundle);
  if (bundle.provenance !== trust.provenance) throw new Error("Observer provenance mismatch");
  return {
    bundle,
    provenance: trust.provenance,
    binding: { ...trust.binding, resets: { ...trust.binding.resets } } as EvidenceBinding,
  };
}

const certified = new WeakMap<
  object,
  { gate: LiveGate; score: WindowsScore; bundle: WindowsObserverBundleV2 }
>();

/** Validates, scores and, for live sessions only, seals the result in memory. */
export function scoreVerifiedEvidence(
  session: unknown,
  raw: unknown,
  manifest: WindowsMiniManifest,
  trialsPerTask: number,
  extra: EvidenceBinding = {},
) {
  const { bundle, provenance, binding } = verifyObserverEnvelope(session, raw);
  validateObserverEvidence(bundle, manifest, trialsPerTask, extra);
  const trials = validateObserverEvidence(bundle, manifest, trialsPerTask, binding);
  const score = scoreWindowsTrials(
    manifest.tasks.map((t) => t.id),
    trialsPerTask,
    trials,
    provenance === "live" ? "live" : "mock",
  );
  const gate = decideLiveGate({ provenance, certified: true, score });
  return {
    bundle,
    provenance,
    trials,
    score,
    gate,
    seal<T extends object>(report: T): T {
      certified.set(report, {
        gate: structuredClone(gate),
        score: structuredClone(score),
        bundle: structuredClone(bundle),
      });
      return report;
    },
  };
}

/** Evidence certified in this process, or null for anything else. */
export function certifiedEvidence(report: unknown) {
  const entry = report && typeof report === "object" ? certified.get(report) : undefined;
  return entry ? structuredClone(entry) : null;
}

/**
 * Reads the live gate of a report. Only reports produced in this process from
 * a verified observer session count. Serialized or relabeled reports never do.
 */
export function evaluateLiveGate(report: unknown): LiveGate {
  const entry = certifiedEvidence(report);
  if (entry) return entry.gate;
  const mode =
    report && typeof report === "object" ? (report as { mode?: unknown }).mode : undefined;
  return {
    status: "unavailable",
    reasons: [
      mode === "mock" || mode === "replay"
        ? `${mode} evidence cannot satisfy the live gate`
        : "Report was not produced by a trusted observer session in this process",
    ],
  };
}

if (import.meta.main && process.argv.includes("--serve")) await serveObserver();
