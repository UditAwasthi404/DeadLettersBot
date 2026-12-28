/**
 * Local routine store for desktop / headless runs.
 * A routine may invoke a prompt or a compiled skill. History records status,
 * duration, trace link, and error. Policy pauses stay paused.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { nextCronOccurrence } from "./cron.ts";
import { type PlainEnglishSchedule, parsePlainEnglishSchedule } from "./plain-english.ts";

export type LocalRoutineAction =
  | { type: "prompt"; prompt: string }
  | { type: "skill"; skillId: string; params?: Record<string, string> };

export type LocalRoutineTrigger =
  | { type: "cron"; schedule: string; phrase?: string }
  | { type: "interval"; intervalMs: number; phrase?: string }
  | { type: "webhook" }
  | { type: "file_change"; path: string }
  | { type: "event"; name: string };

export interface LocalRoutine {
  id: string;
  name: string;
  enabled: boolean;
  action: LocalRoutineAction;
  trigger: LocalRoutineTrigger;
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string;
}

export interface LocalRoutineRun {
  id: string;
  routineId: string;
  status: "queued" | "running" | "settled" | "paused" | "error";
  startedAt: string;
  durationMs: number | null;
  traceLink: string | null;
  error: string | null;
}

export interface LocalRoutineStoreSnapshot {
  routines: LocalRoutine[];
  runs: LocalRoutineRun[];
}

export interface RoutinePolicyDecision {
  decision: "allow" | "confirm" | "pause" | "deny";
  reason: string;
}

export interface LocalRoutineExecutor {
  runPrompt(prompt: string): Promise<{ ok: boolean; error?: string; traceLink?: string }>;
  runSkill(
    skillId: string,
    params: Record<string, string>,
  ): Promise<{ ok: boolean; paused?: boolean; error?: string; traceLink?: string }>;
  decidePolicy?(action: LocalRoutineAction): RoutinePolicyDecision;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function triggerFromPhrase(phrase: string, now = new Date()): LocalRoutineTrigger {
  const parsed = parsePlainEnglishSchedule(phrase, now);
  if (!parsed.ok) throw new Error(parsed.error);
  return triggerFromParsed(parsed);
}

export function triggerFromParsed(parsed: PlainEnglishSchedule): LocalRoutineTrigger {
  if (parsed.kind === "interval" && parsed.intervalMs) {
    return { type: "interval", intervalMs: parsed.intervalMs, phrase: parsed.phrase };
  }
  if (!parsed.cron) throw new Error("Parsed schedule did not include cron or an interval.");
  return { type: "cron", schedule: parsed.cron, phrase: parsed.phrase };
}

export function nextLocalRun(routine: LocalRoutine, now = new Date()): Date | null {
  if (!routine.enabled) return null;
  if (routine.trigger.type === "cron") return nextCronOccurrence(routine.trigger.schedule, now);
  if (routine.trigger.type === "interval") {
    const last = routine.lastRunAt ? Date.parse(routine.lastRunAt) : now.getTime();
    return new Date((Number.isFinite(last) ? last : now.getTime()) + routine.trigger.intervalMs);
  }
  return null;
}

export class LocalRoutineStore {
  private routines = new Map<string, LocalRoutine>();
  private runs: LocalRoutineRun[] = [];

  constructor(private readonly path?: string) {
    if (path) this.load();
  }

  list(): LocalRoutine[] {
    return [...this.routines.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id: string): LocalRoutine | null {
    return this.routines.get(id) ?? null;
  }

  create(input: {
    name: string;
    action: LocalRoutineAction;
    trigger?: LocalRoutineTrigger;
    schedulePhrase?: string;
    enabled?: boolean;
  }): LocalRoutine {
    const name = input.name.trim();
    if (!name) throw new Error("Routine name is required.");
    const trigger =
      input.trigger ?? (input.schedulePhrase ? triggerFromPhrase(input.schedulePhrase) : null);
    if (!trigger) throw new Error("A trigger or plain-English schedule is required.");
    if (input.action.type === "prompt" && !input.action.prompt.trim()) {
      throw new Error("Prompt routines need a prompt.");
    }
    if (input.action.type === "skill" && !input.action.skillId.trim()) {
      throw new Error("Skill routines need a skillId.");
    }
    const stamp = nowIso();
    const routine: LocalRoutine = {
      id: crypto.randomUUID(),
      name: name.slice(0, 120),
      enabled: input.enabled ?? true,
      action: input.action,
      trigger,
      createdAt: stamp,
      updatedAt: stamp,
    };
    this.routines.set(routine.id, routine);
    this.persist();
    return routine;
  }

  update(
    id: string,
    patch: Partial<Pick<LocalRoutine, "name" | "enabled" | "action" | "trigger">> & {
      schedulePhrase?: string;
    },
  ): LocalRoutine | null {
    const current = this.routines.get(id);
    if (!current) return null;
    const trigger = patch.schedulePhrase
      ? triggerFromPhrase(patch.schedulePhrase)
      : (patch.trigger ?? current.trigger);
    const next: LocalRoutine = {
      ...current,
      ...patch,
      trigger,
      name: (patch.name ?? current.name).trim().slice(0, 120),
      updatedAt: nowIso(),
    };
    this.routines.set(id, next);
    this.persist();
    return next;
  }

  delete(id: string): boolean {
    const existed = this.routines.delete(id);
    if (existed) {
      this.runs = this.runs.filter((run) => run.routineId !== id);
      this.persist();
    }
    return existed;
  }

  history(routineId: string, limit = 20): LocalRoutineRun[] {
    return this.runs
      .filter((run) => run.routineId === routineId)
      .slice(-limit)
      .reverse();
  }

  async runNow(id: string, executor: LocalRoutineExecutor): Promise<LocalRoutineRun> {
    const routine = this.routines.get(id);
    if (!routine) throw new Error("Routine not found.");
    const started = Date.now();
    const run: LocalRoutineRun = {
      id: crypto.randomUUID(),
      routineId: id,
      status: "running",
      startedAt: new Date(started).toISOString(),
      durationMs: null,
      traceLink: null,
      error: null,
    };
    this.runs.push(run);

    const policy = executor.decidePolicy?.(routine.action);
    if (
      policy &&
      (policy.decision === "pause" || policy.decision === "confirm" || policy.decision === "deny")
    ) {
      run.status = policy.decision === "deny" ? "error" : "paused";
      run.error = policy.reason;
      run.durationMs = Date.now() - started;
      this.persist();
      return run;
    }

    try {
      const result =
        routine.action.type === "skill"
          ? await executor.runSkill(routine.action.skillId, routine.action.params ?? {})
          : await executor.runPrompt(routine.action.prompt);
      run.traceLink = result.traceLink ?? null;
      if ("paused" in result && result.paused) {
        run.status = "paused";
        run.error = result.error ?? "Paused by the tool policy gateway.";
      } else if (!result.ok) {
        run.status = "error";
        run.error = result.error ?? "Routine failed.";
      } else {
        run.status = "settled";
      }
    } catch (err) {
      run.status = "error";
      run.error = err instanceof Error ? err.message : String(err);
    }
    run.durationMs = Date.now() - started;
    routine.lastRunAt = nowIso();
    routine.updatedAt = routine.lastRunAt;
    this.persist();
    return run;
  }

  snapshot(): LocalRoutineStoreSnapshot {
    return { routines: this.list(), runs: [...this.runs] };
  }

  private load(): void {
    if (!this.path) return;
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as LocalRoutineStoreSnapshot;
      for (const routine of parsed.routines ?? []) this.routines.set(routine.id, routine);
      this.runs = Array.isArray(parsed.runs) ? parsed.runs : [];
    } catch {
      this.routines.clear();
      this.runs = [];
    }
  }

  private persist(): void {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, `${JSON.stringify(this.snapshot(), null, 2)}\n`, "utf8");
  }
}
