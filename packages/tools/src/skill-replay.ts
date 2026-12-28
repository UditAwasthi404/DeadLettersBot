/**
 * Replay a compiled skill with parameter substitution.
 * Unexpected UI drift falls back to the full agent loop.
 * Every step still passes the Tool Policy Gateway.
 */

import type { PolicyContext } from "./policy-gateway.ts";
import { decideToolPolicy } from "./policy-gateway.ts";
import { type CompiledSkill, SkillCompileError, substituteSkillParams } from "./skill-compiler.ts";
import type { SkillStoreRecord, SqliteSkillStore } from "./skill-store.ts";

export interface SkillObservation {
  windowTitle?: string;
  url?: string;
  domain?: string;
  screenText?: string;
  controls?: Array<{ name: string; role?: string; isPassword?: boolean }>;
  digest?: string;
}

export interface SkillStepResult {
  ok: boolean;
  detail?: string;
  observation?: SkillObservation;
}

export interface SkillReplayHost {
  observe(): Promise<SkillObservation> | SkillObservation;
  execute(
    args: Record<string, unknown>,
    observation: SkillObservation,
  ): Promise<SkillStepResult> | SkillStepResult;
  fallbackToAgent?(input: {
    reason: string;
    remaining: CompiledSkill["steps"];
    params: Record<string, string>;
  }): Promise<SkillReplayResult> | SkillReplayResult;
}

export interface SkillReplayResult {
  ok: boolean;
  status: "ok" | "paused" | "denied" | "drift" | "fallback" | "error";
  completed: number;
  error?: string;
  policyReason?: string;
  fallback?: boolean;
}

function controlVisible(
  step: CompiledSkill["steps"][number],
  observation: SkillObservation,
): boolean {
  const action = step.action.toLowerCase();
  if (
    action === "run" ||
    action === "launch" ||
    action === "wait" ||
    action === "key" ||
    action === "windows"
  ) {
    return true;
  }
  const names = (observation.controls ?? []).map((control) => control.name.toLowerCase());
  const screen = `${observation.screenText ?? ""} ${observation.windowTitle ?? ""}`.toLowerCase();
  const candidates = [
    step.selector.uia,
    step.selector.cdp,
    ...step.selector.fallbackHints,
    typeof step.args.element === "string" ? step.args.element : "",
  ]
    .filter((item): item is string => Boolean(item?.trim()))
    .map((item) => item.toLowerCase());
  if (!candidates.length) return true;
  return candidates.some(
    (candidate) =>
      names.some((name) => name.includes(candidate) || candidate.includes(name)) ||
      screen.includes(candidate),
  );
}

export async function replayCompiledSkill(
  skill: CompiledSkill,
  params: Record<string, string>,
  host: SkillReplayHost,
  policy: PolicyContext = {},
): Promise<SkillReplayResult> {
  let bound: CompiledSkill;
  try {
    bound = substituteSkillParams(skill, params);
  } catch (err) {
    return {
      ok: false,
      status: "error",
      completed: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  let completed = 0;
  for (const step of bound.steps) {
    const observation = await host.observe();
    const args: Record<string, unknown> = { ...step.args, action: step.action };
    const target = (observation.controls ?? []).find((control) => {
      const name = String(args.element ?? step.selector.uia ?? "").toLowerCase();
      return name && control.name.toLowerCase().includes(name);
    });
    const decision = decideToolPolicy(
      "HostComputer",
      args,
      {
        windowTitle: observation.windowTitle,
        url: observation.url,
        domain: observation.domain,
        elementName: typeof args.element === "string" ? args.element : step.selector.uia,
        elementRole: target?.role ?? step.selector.role,
        isPassword: target?.isPassword === true,
        text: typeof args.text === "string" ? args.text : undefined,
      },
      policy,
    );

    if (decision.decision === "deny") {
      return {
        ok: false,
        status: "denied",
        completed,
        error: decision.reason,
        policyReason: decision.reason,
      };
    }
    if (decision.decision === "pause" || decision.decision === "confirm") {
      return {
        ok: false,
        status: "paused",
        completed,
        error: decision.reason,
        policyReason: decision.reason,
      };
    }

    if (!controlVisible(step, observation)) {
      if (host.fallbackToAgent) {
        const fallback = await host.fallbackToAgent({
          reason: `UI drift: expected ${step.selector.uia ?? step.instruction}`,
          remaining: bound.steps.slice(completed),
          params,
        });
        return { ...fallback, fallback: true, status: fallback.ok ? "fallback" : fallback.status };
      }
      return {
        ok: false,
        status: "drift",
        completed,
        error: `UI drift: expected ${step.selector.uia ?? step.instruction}`,
        fallback: true,
      };
    }

    const result = await host.execute(args, observation);
    if (!result.ok) {
      if (host.fallbackToAgent) {
        const fallback = await host.fallbackToAgent({
          reason: result.detail ?? "Skill step failed",
          remaining: bound.steps.slice(completed),
          params,
        });
        return { ...fallback, fallback: true, status: fallback.ok ? "fallback" : fallback.status };
      }
      return {
        ok: false,
        status: "drift",
        completed,
        error: result.detail ?? "Skill step failed",
        fallback: true,
      };
    }
    completed += 1;
  }

  return { ok: true, status: "ok", completed };
}

export async function runSkill(
  store: SqliteSkillStore,
  skillId: string,
  params: Record<string, string>,
  host: SkillReplayHost,
  policy: PolicyContext = {},
): Promise<SkillReplayResult> {
  const skill: SkillStoreRecord | null = store.get(skillId);
  if (!skill) {
    throw new SkillCompileError(`Skill ${skillId} was not found.`);
  }
  return replayCompiledSkill(skill, params, host, policy);
}
