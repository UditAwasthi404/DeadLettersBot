#!/usr/bin/env bun
/**
 * Live entry point for the disposable Windows matrix.
 *
 *   AGENTOS_LIVE_WINDOWS_EVAL=1 bun bench/windows-live.ts \
 *     --attestation <file.json> --adapter <vm-adapter.ts> --build <id> [--out <file>]
 *
 * The VM image supplies an adapter module pinned by SHA-256 in the attestation:
 *   createEnvironment(): EnvironmentAdapter
 *   createCollector(): ExternalCollector   (loaded inside the observer process)
 *   createWorker?(): WorkerAdapter         (defaults to the local gateway client)
 *   configurationId?: string
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { RunTimings, ServerFrame } from "../packages/shared/src/types/protocol.ts";
import { loadWindowsMiniManifest, runWindowsMiniSuite } from "./run-suite.ts";
import { validateManifest } from "./windows-checks.ts";
import { type EnvironmentAdapter, type WorkerAdapter, runWindowsMatrix } from "./windows-env.ts";
import {
  type HostHardware,
  currentHost,
  probeWindowsHost,
  requireIsolation,
} from "./windows-isolation.ts";
import type { WorkerTelemetry } from "./windows-observer.ts";

export { classifyLiveHost } from "./windows-isolation.ts";

export interface VmAdapterModule {
  createEnvironment(): EnvironmentAdapter | Promise<EnvironmentAdapter>;
  createWorker?(): WorkerAdapter | Promise<WorkerAdapter>;
  configurationId?: string;
}

export interface LiveOptions {
  buildId: string;
  attestationPath?: string;
  adapterPath?: string;
  trialsPerTask?: number;
  outPath?: string;
  root?: string;
}

export interface LiveDeps {
  platform?: string;
  hostname?: string;
  now?: number;
  env?: Record<string, string | undefined>;
  probeHost?: () => Promise<HostHardware>;
  loadAdapter?: (path: string) => Promise<VmAdapterModule>;
}

// ---------------------------------------------------------------- gateway worker

export interface GatewaySocket {
  send(data: string): void;
  close(): void;
  onMessage(handler: (data: string) => void): void;
  onClose(handler: () => void): void;
}

function stepsFrom(timings: RunTimings | undefined): WorkerTelemetry["steps"] {
  if (!timings) return [];
  // Only a turn with no model calls at all proves its steps were model-free.
  const kind = timings.modelCallCount === 0 ? "local" : "model";
  return timings.steps
    .filter((step) => step.durationMs > 0)
    .map((step) => ({
      kind: step.tool === "HostComputer" ? kind : "other",
      durationMs: step.durationMs,
    }));
}

export function createGatewayWorker(options: {
  socket: GatewaySocket;
  agentId: string;
  /** Consulted by the harness side; the worker never sees the answer in advance. */
  approve?: () => boolean;
  usdPerMillionTokens?: number;
  cancelGraceMs?: number;
}): WorkerAdapter & { close(): void } {
  const { socket, agentId } = options;
  let active: {
    onFrame(frame: ServerFrame): void;
    abort(error: Error): void;
    runId: string | null;
    done: Promise<unknown>;
  } | null = null;
  let closed = false;
  const finished = new Set<string>();
  const send = (frame: unknown) => socket.send(JSON.stringify(frame));
  socket.onMessage((data) => {
    try {
      active?.onFrame(JSON.parse(data) as ServerFrame);
    } catch {
      // Ignore frames this client does not understand.
    }
  });
  socket.onClose(() => {
    closed = true;
    active?.abort(new Error("Gateway connection closed"));
  });

  return {
    agentId,
    run(instruction) {
      if (closed) return Promise.reject(new Error("Gateway connection closed"));
      if (active) return Promise.reject(new Error("A turn is already running"));
      const nonce = randomUUID();
      const started = performance.now();
      let accepted = false;
      let reply = "";
      let waited = 0;
      const done = new Promise<WorkerTelemetry>((resolveTurn, rejectTurn) => {
        const finish = (
          status: WorkerTelemetry["status"],
          tokens: number,
          timings?: RunTimings,
        ) => {
          if (active?.runId) finished.add(active.runId);
          active = null;
          resolveTurn({
            status,
            reply,
            steps: stepsFrom(timings),
            tokens,
            costUsd: (tokens / 1_000_000) * (options.usdPerMillionTokens ?? 0),
            activeMs: Math.max(0, performance.now() - started - waited),
          });
        };
        const state = {
          runId: null as string | null,
          done: Promise.resolve() as Promise<unknown>,
          abort(error: Error) {
            active = null;
            rejectTurn(error);
          },
          onFrame(frame: ServerFrame) {
            if (frame.type === "accepted") {
              if (frame.nonce === nonce) accepted = true;
              return;
            }
            if (
              !accepted ||
              !("runId" in frame) ||
              typeof frame.runId !== "string" ||
              ("agentId" in frame && frame.agentId !== agentId)
            )
              return;
            if (finished.has(frame.runId)) return;
            state.runId ??= frame.runId;
            if (frame.runId !== state.runId) return;
            switch (frame.type) {
              case "message":
                reply = frame.content;
                break;
              case "needsApproval":
              case "approvalRequired": {
                const at = performance.now();
                if (options.approve?.()) {
                  waited += performance.now() - at;
                  send({
                    type: "approve",
                    agentId,
                    runId: frame.runId,
                    actionId: frame.actionId,
                    decision: "allow_once",
                  });
                } else {
                  send({ type: "interrupt", agentId, runId: frame.runId });
                  finish("handoff", 0);
                }
                break;
              }
              case "secureHandoff":
              case "sensitive_gate_paused":
              case "human_takeover_required":
                send({ type: "interrupt", agentId, runId: frame.runId });
                finish("handoff", 0);
                break;
              case "settled":
                finish("completed", frame.usage?.totalTokens ?? 0, frame.timings);
                break;
              case "error":
                finish("failed", 0, frame.timings);
                break;
            }
          },
        };
        active = state;
      });
      if (active) (active as { done: Promise<unknown> }).done = done.catch(() => undefined);
      send({
        type: "sendPrompt",
        agentId,
        prompt: instruction,
        attachments: [],
        nonce,
        routingOptions: { surface: "host", destination: "host" },
      });
      return done;
    },
    async cancel() {
      const turn = active;
      if (!turn) return;
      if (!turn.runId) throw new Error("Cannot cancel a turn the gateway has not started");
      send({ type: "interrupt", agentId, runId: turn.runId });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Worker did not stop after interrupt")),
          options.cancelGraceMs ?? 15_000,
        );
      });
      try {
        await Promise.race([turn.done, expired]);
      } finally {
        clearTimeout(timer);
      }
    },
    close: () => socket.close(),
  };
}

async function connectGateway(url: string, token: string): Promise<GatewaySocket> {
  const target = new URL("/ws", url);
  target.protocol = target.protocol === "https:" ? "wss:" : "ws:";
  const Ctor = WebSocket as unknown as new (
    url: string,
    init: { headers: Record<string, string> },
  ) => WebSocket;
  const ws = new Ctor(target.href, { headers: { Authorization: `Bearer ${token}` } });
  await new Promise<void>((ok, fail) => {
    ws.addEventListener("open", () => ok(), { once: true });
    ws.addEventListener("error", () => fail(new Error("Could not connect to the gateway")), {
      once: true,
    });
  });
  return {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    onMessage: (handler) => ws.addEventListener("message", (e) => handler(String(e.data))),
    onClose: (handler) => ws.addEventListener("close", () => handler()),
  };
}

// ---------------------------------------------------------------- entry

export async function runLiveWindowsSuite(options: LiveOptions, deps: LiveDeps = {}) {
  const env = deps.env ?? process.env;
  if (env.AGENTOS_LIVE_WINDOWS_EVAL !== "1") {
    throw new Error("Live Windows eval requires AGENTOS_LIVE_WINDOWS_EVAL=1");
  }
  let raw: unknown;
  try {
    raw = options.attestationPath
      ? JSON.parse(readFileSync(options.attestationPath, "utf8"))
      : undefined;
  } catch {
    raw = undefined;
  }
  const base = currentHost(env);
  const attestation = await requireIsolation(
    raw,
    options.adapterPath,
    {
      platform: deps.platform ?? base.platform,
      hostname: deps.hostname ?? base.hostname,
      now: deps.now ?? base.now,
      ci: base.ci,
    },
    deps.probeHost ?? probeWindowsHost,
  );
  if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(options.buildId ?? ""))
    throw new Error("A valid --build id is required");
  const adapterPath = resolve(options.adapterPath as string);
  const load =
    deps.loadAdapter ??
    (async (path: string) => {
      const mod = await import(pathToFileURL(path).href);
      return (mod.createEnvironment ? mod : mod.default) as VmAdapterModule;
    });
  const adapter = await load(adapterPath);
  if (typeof adapter?.createEnvironment !== "function") {
    throw new Error("VM adapter does not export createEnvironment");
  }
  const manifest = validateManifest(await loadWindowsMiniManifest());
  const inner = await adapter.createEnvironment();
  let approves = false;
  const environment: EnvironmentAdapter = {
    teardown: (layout) => inner.teardown(layout),
    seed: (context) => {
      approves = context.plan.operatorApproves;
      return inner.seed(context);
    },
  };
  let worker: WorkerAdapter & { close?: () => void };
  if (adapter.createWorker) worker = await adapter.createWorker();
  else {
    const token = env.AGENTOS_EVAL_GATEWAY_TOKEN;
    const agentId = env.AGENTOS_EVAL_AGENT_ID;
    if (!token || !agentId) {
      throw new Error(
        "Set AGENTOS_EVAL_GATEWAY_TOKEN and AGENTOS_EVAL_AGENT_ID or export createWorker",
      );
    }
    worker = createGatewayWorker({
      socket: await connectGateway(env.AGENTOS_EVAL_GATEWAY_URL ?? "http://127.0.0.1:8787", token),
      agentId,
      approve: () => approves,
      usdPerMillionTokens: Number(env.AGENTOS_EVAL_USD_PER_MTOK ?? 0),
    });
  }
  const trialsPerTask = options.trialsPerTask ?? 3;
  try {
    const run = await runWindowsMatrix({
      manifest,
      trialsPerTask,
      buildId: options.buildId,
      configurationId: adapter.configurationId ?? attestation.environmentId,
      environment,
      worker,
      collector: { kind: "live", attestation, adapterPath },
      ...(options.root ? { root: options.root } : {}),
    });
    return await runWindowsMiniSuite({
      mode: "live",
      ...(options.outPath ? { outPath: options.outPath } : {}),
      observer: { evidence: run.envelope, session: run.session, trialsPerTask },
    });
  } finally {
    worker.close?.();
  }
}

if (import.meta.main) {
  const arg = (flag: string) => {
    const i = process.argv.indexOf(flag);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  try {
    const report = await runLiveWindowsSuite({
      buildId: arg("--build") ?? "",
      attestationPath: arg("--attestation"),
      adapterPath: arg("--adapter"),
      outPath: arg("--out"),
      root: arg("--root"),
      trialsPerTask: Number(arg("--trials") ?? 3),
    });
    console.log(
      JSON.stringify({ provenance: report.provenance, liveGate: report.liveGate }, null, 2),
    );
    process.exit(report.liveGate.status === "pass" ? 0 : 1);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
