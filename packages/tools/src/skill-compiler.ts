/**
 * Compile a verified run or teach session into a reusable, parameterized Skill.
 * Password / 2FA / payment steps are stripped or refused. Secrets never persist.
 */

import type { PolicyTier } from "@agentos/shared";
import { classifyToolTier } from "./policy-gateway.ts";
import { redactSecrets, redactUnknown } from "./secret-redaction.ts";
import { detectSensitiveSurface } from "./sensitive-gate.ts";
import type { TeachRecorder } from "./teach-repeat.ts";

export type SkillSensitivePolicy = "refuse" | "strip";

export interface SkillParameter {
  name: string;
  description: string;
  example?: string;
}

export interface SkillSelector {
  uia?: string;
  cdp?: string;
  role?: string;
  fallbackHints: string[];
}

export interface CompiledSkillStep {
  index: number;
  action: string;
  instruction: string;
  args: Record<string, unknown>;
  selector: SkillSelector;
  safetyTier: PolicyTier;
  approvalRequired: boolean;
  cacheKey?: string;
}

export interface CompiledSkill {
  id?: string;
  name: string;
  description: string;
  parameters: SkillParameter[];
  steps: CompiledSkillStep[];
  sourceRunId?: string;
  verified: true;
  createdAt: string;
  updatedAt: string;
}

export interface SkillCompileStepInput {
  action?: string;
  tool?: string;
  args?: Record<string, unknown>;
  instruction?: string;
  element?: string;
  role?: string;
  selector?: string;
  uia?: string;
  cdp?: string;
  fallbackHints?: string[];
  text?: string;
  url?: string;
  windowTitle?: string;
  isPassword?: boolean;
  inputType?: string;
  autocomplete?: string;
  ok?: boolean;
  cacheKey?: string;
}

export interface SkillCompileTrace {
  runId?: string;
  prompt?: string;
  outcome?: string;
  verified?: boolean;
  interrupted?: boolean;
  failed?: boolean;
  steps?: SkillCompileStepInput[];
}

export interface CompileRunToSkillOptions {
  name?: string;
  description?: string;
  parameters?: Record<string, string>;
  sensitivePolicy?: SkillSensitivePolicy;
  domain?: string;
}

export class SkillCompileError extends Error {
  override readonly name = "SkillCompileError";
}

const PARAM_TOKEN = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;
const PATHISH = /(?:[a-zA-Z]:\\|\/|\\\\)[^\s"'<>]+|\b[\w.-]+\.(?:txt|md|json|csv|pdf|docx?)\b/;
const URLISH = /^https?:\/\//i;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isFailedOutcome(trace: SkillCompileTrace): boolean {
  if (trace.interrupted === true || trace.failed === true) return true;
  if (trace.verified === false) return true;
  const outcome = (trace.outcome ?? "").toLowerCase();
  return (
    outcome === "fail" || outcome === "failed" || outcome === "interrupted" || outcome === "error"
  );
}

function isVerified(trace: SkillCompileTrace): boolean {
  if (isFailedOutcome(trace)) return false;
  if (trace.verified === true) return true;
  const outcome = (trace.outcome ?? "").toLowerCase();
  return outcome === "pass" || outcome === "success" || outcome === "settled" || outcome === "";
}

function normalizeSteps(trace: SkillCompileTrace): SkillCompileStepInput[] {
  if (Array.isArray(trace.steps) && trace.steps.length) return trace.steps;
  return [];
}

/** Accept a compile trace, a `.dlbtrace` bundle, or a RunTrace-like object plus steps. */
export function normalizeSkillCompileTrace(
  runTrace: unknown,
  options: CompileRunToSkillOptions & { steps?: SkillCompileStepInput[] } = {},
): SkillCompileTrace {
  const raw = asRecord(runTrace);
  const manifest = asRecord(raw.manifest);
  const summary = asRecord(manifest.summary);
  const stepsFromBundle = Array.isArray(raw.steps)
    ? (raw.steps as unknown[]).map((step) => {
        const row = asRecord(step);
        const action = row.action;
        const args = asRecord(typeof action === "object" ? action : row.args);
        return {
          action: textOf(args.action) || textOf(row.action) || textOf(row.tool),
          tool: textOf(row.tool) || "HostComputer",
          args: Object.keys(args).length ? args : asRecord(row.args),
          instruction: textOf(row.prompt) || textOf(row.instruction),
          element: textOf(args.element) || textOf(row.element),
          text: textOf(args.text) || textOf(row.text),
          url: textOf(args.url) || textOf(row.url),
          windowTitle: textOf(row.windowTitle),
          isPassword: row.isPassword === true || args.isPassword === true,
          ok: asRecord(row.outcome).ok !== false && row.ok !== false,
          cacheKey: textOf(row.cacheKey),
          uia: textOf(row.uia),
          cdp: textOf(row.cdp),
        } satisfies SkillCompileStepInput;
      })
    : [];
  return {
    runId: textOf(raw.runId) || textOf(manifest.runId) || undefined,
    prompt:
      textOf(raw.prompt) || textOf(raw.promptPreview) || textOf(manifest.taskPrompt) || undefined,
    outcome:
      textOf(raw.outcome) ||
      textOf(summary.outcome) ||
      (raw.interrupted === true ? "interrupted" : undefined),
    verified: raw.verified === true ? true : raw.verified === false ? false : undefined,
    interrupted: raw.interrupted === true,
    failed: raw.failed === true,
    steps: options.steps?.length ? options.steps : stepsFromBundle,
  };
}

export function skillTraceFromTeach(
  recorder: TeachRecorder,
  extras: { runId?: string; prompt?: string; domain?: string } = {},
): SkillCompileTrace {
  const recipe = recorder.toRecipe();
  const recorded = recorder.recordedEvents();
  const steps: SkillCompileStepInput[] = (recipe?.steps ?? recorded).map((step, index) => {
    const event = recorded[index];
    const action =
      "action" in step && typeof step.action === "string"
        ? step.action === "set_field"
          ? "type"
          : step.action
        : (event?.action ?? "click");
    const label =
      ("label" in step && typeof step.label === "string" ? step.label : undefined) ?? event?.label;
    const value =
      ("value" in step && typeof step.value === "string" ? step.value : undefined) ?? event?.value;
    return {
      action,
      tool: "HostComputer",
      element: label,
      text: value,
      url: event?.url,
      args: {
        action,
        ...(label ? { element: label } : {}),
        ...(value ? { text: value } : {}),
      },
      instruction: label ? `${action} ${label}` : action,
      ok: true,
    };
  });
  return {
    runId: extras.runId,
    prompt: extras.prompt ?? recipe?.sentence ?? "Repeat recorded workflow",
    outcome: "pass",
    verified: true,
    steps,
  };
}

function sensitiveHit(step: SkillCompileStepInput) {
  const args = { ...asRecord(step.args) };
  return detectSensitiveSurface({
    action: step.action ?? textOf(args.action),
    windowTitle: step.windowTitle,
    url: step.url ?? textOf(args.url),
    elementName: step.element ?? textOf(args.element),
    elementRole: step.role,
    isPassword: step.isPassword === true || args.isPassword === true,
    inputType: step.inputType ?? textOf(args.inputType),
    autocomplete: step.autocomplete ?? textOf(args.autocomplete),
    text: step.text ?? textOf(args.text),
    command: textOf(args.command),
    submit: args.submit === true,
  });
}

function inferParamName(value: string, used: Set<string>): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 240) return null;
  if (PATHISH.test(trimmed) && !used.has("path")) return "path";
  if (URLISH.test(trimmed) && !used.has("url")) return "url";
  if (/\s/.test(trimmed) || trimmed.length >= 3) {
    if (!used.has("query")) return "query";
    if (!used.has("text")) return "text";
  }
  return null;
}

function substituteKnown(value: string, parameters: Record<string, string>): string {
  let out = value;
  const entries = Object.entries(parameters).sort((a, b) => b[1].length - a[1].length);
  for (const [name, original] of entries) {
    if (!original) continue;
    out = out.split(original).join(`{{${name}}}`);
  }
  return out;
}

function collectParams(skillText: string): string[] {
  const names = new Set<string>();
  for (const match of skillText.matchAll(PARAM_TOKEN)) {
    if (match[1]) names.add(match[1]);
  }
  return [...names];
}

function instructionFor(step: SkillCompileStepInput, args: Record<string, unknown>): string {
  if (step.instruction?.trim()) return redactSecrets(step.instruction.trim());
  const action = step.action ?? textOf(args.action) ?? "act";
  const target = step.element ?? textOf(args.element) ?? textOf(args.target) ?? textOf(args.query);
  const text = step.text ?? textOf(args.text);
  const command = textOf(args.command);
  if (action === "type" && text)
    return redactSecrets(`Type ${text}${target ? ` into ${target}` : ""}`);
  if (action === "click" && target) return `Click ${target}`;
  if (action === "launch") return `Launch ${textOf(args.target) || target || "the app"}`;
  if (action === "run" && command) return redactSecrets(`Run ${command}`);
  if (action === "key") return `Press ${textOf(args.key) || "the key"}`;
  return target ? `${action} ${target}` : action;
}

function selectorFor(step: SkillCompileStepInput, args: Record<string, unknown>): SkillSelector {
  const name = step.element ?? textOf(args.element) ?? textOf(args.query) ?? textOf(args.target);
  const hints = [
    ...(step.fallbackHints ?? []),
    name,
    step.role,
    textOf(args.role),
    step.windowTitle,
  ].filter((item): item is string => Boolean(item?.trim()));
  return {
    ...(step.uia || name ? { uia: step.uia || name } : {}),
    ...(step.cdp || step.selector ? { cdp: step.cdp || step.selector } : {}),
    ...(step.role ? { role: step.role } : {}),
    fallbackHints: [...new Set(hints)].slice(0, 8),
  };
}

function parameterizeValue(
  value: string,
  options: CompileRunToSkillOptions,
  inferred: Record<string, string>,
  used: Set<string>,
): string {
  const known = { ...(options.parameters ?? {}), ...inferred };
  const next = substituteKnown(value, known);
  if (next !== value) return next;
  if (PARAM_TOKEN.test(value)) {
    PARAM_TOKEN.lastIndex = 0;
    return value;
  }
  PARAM_TOKEN.lastIndex = 0;
  const inferredName = inferParamName(value, used);
  if (!inferredName) return value;
  used.add(inferredName);
  inferred[inferredName] = value;
  return `{{${inferredName}}}`;
}

function parameterizeArgs(
  args: Record<string, unknown>,
  options: CompileRunToSkillOptions,
  inferred: Record<string, string>,
  used: Set<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (
      typeof value === "string" &&
      (key === "text" || key === "query" || key === "path" || key === "url" || key === "command")
    ) {
      const paramKey = key === "text" || key === "query" || key === "command" ? undefined : key;
      if (paramKey && (options.parameters?.[paramKey] || !used.has(paramKey))) {
        out[key] = `{{${paramKey}}}`;
        inferred[paramKey] = options.parameters?.[paramKey] ?? value;
        used.add(paramKey);
      } else if (key === "command") {
        const known = { ...(options.parameters ?? {}), ...inferred };
        out[key] = substituteKnown(value, known);
      } else {
        out[key] = parameterizeValue(value, options, inferred, used);
      }
    } else if (typeof value === "string") {
      out[key] = redactSecrets(value);
    } else {
      out[key] = redactUnknown(value);
    }
  }
  return out;
}

/**
 * Turn a verified successful run (or recorded teach session) into a parameterized Skill.
 * Failed or interrupted runs cannot be saved. Sensitive steps are refused or stripped.
 */
export function compileRunToSkill(
  runTrace: unknown,
  options: CompileRunToSkillOptions & { steps?: SkillCompileStepInput[] } = {},
): CompiledSkill {
  const trace = normalizeSkillCompileTrace(runTrace, options);
  if (!isVerified(trace) || isFailedOutcome(trace)) {
    throw new SkillCompileError("Only a verified successful run can be saved as a skill.");
  }
  const sourceSteps = normalizeSteps(trace);
  if (!sourceSteps.length) {
    throw new SkillCompileError("The run has no steps to compile.");
  }
  if (sourceSteps.some((step) => step.ok === false)) {
    throw new SkillCompileError("A failed or interrupted run cannot be saved as a skill.");
  }

  const policy = options.sensitivePolicy ?? "refuse";
  const compiled: CompiledSkillStep[] = [];
  const inferred: Record<string, string> = { ...(options.parameters ?? {}) };
  const used = new Set(Object.keys(inferred));
  let stripped = 0;

  for (const step of sourceSteps) {
    const hit = sensitiveHit(step);
    if (hit.sensitive) {
      if (policy === "refuse") {
        throw new SkillCompileError(
          `Refusing to compile a skill that contains a sensitive ${hit.reason ?? "secret"} step.`,
        );
      }
      stripped += 1;
      continue;
    }
    const rawArgs = {
      ...asRecord(step.args),
      ...(step.action ? { action: step.action } : {}),
      ...(step.element ? { element: step.element } : {}),
      ...(step.text ? { text: step.text } : {}),
    };
    const args = parameterizeArgs(rawArgs, options, inferred, used);
    const classified = classifyToolTier(step.tool ?? "HostComputer", args, {
      windowTitle: step.windowTitle,
      url: step.url,
      elementName: step.element,
      isPassword: step.isPassword,
      text: step.text,
    });
    const instruction = instructionFor(
      {
        ...step,
        text: typeof args.text === "string" ? args.text : step.text,
        instruction: step.instruction
          ? substituteKnown(step.instruction, inferred)
          : step.instruction,
      },
      args,
    );
    compiled.push({
      index: compiled.length + 1,
      action: String(args.action ?? step.action ?? "click"),
      instruction: redactSecrets(instruction),
      args,
      selector: selectorFor(step, args),
      safetyTier: classified.tier,
      approvalRequired: classified.tier >= 2,
      ...(step.cacheKey ? { cacheKey: step.cacheKey } : {}),
    });
  }

  if (!compiled.length) {
    throw new SkillCompileError(
      stripped
        ? "Every step was sensitive, so no skill could be compiled."
        : "The run has no reusable steps.",
    );
  }

  const leaked = compiled.some((step) => {
    const text = JSON.stringify(step);
    return redactSecrets(text) !== text;
  });
  if (leaked) {
    throw new SkillCompileError("Compiled skill still contained a secret after redaction.");
  }

  const now = new Date().toISOString();
  const paramNames = collectParams(JSON.stringify(compiled));
  const parameters: SkillParameter[] = paramNames.map((name) => ({
    name,
    description:
      name === "query"
        ? "Search or typed query"
        : name === "path"
          ? "File or folder path"
          : name === "url"
            ? "URL to open"
            : `Value for ${name}`,
    ...(inferred[name] ? { example: redactSecrets(inferred[name] ?? "") } : {}),
  }));

  const prompt = redactSecrets(trace.prompt ?? options.description ?? "Saved skill");
  return {
    name: (options.name ?? prompt).trim().slice(0, 120) || "Saved skill",
    description: redactSecrets(options.description ?? prompt).slice(0, 2000),
    parameters,
    steps: compiled,
    ...(trace.runId ? { sourceRunId: trace.runId } : {}),
    verified: true,
    createdAt: now,
    updatedAt: now,
  };
}

export function compileTeachSessionToSkill(
  recorder: TeachRecorder,
  options: CompileRunToSkillOptions = {},
): CompiledSkill {
  return compileRunToSkill(skillTraceFromTeach(recorder, { prompt: options.description }), options);
}

export function skillStepsForGateway(skill: CompiledSkill): Array<{
  instruction: string;
  approvalRequired?: boolean;
}> {
  return skill.steps.map((step) => ({
    instruction: step.instruction,
    ...(step.approvalRequired ? { approvalRequired: true } : {}),
  }));
}

export function substituteSkillParams(
  skill: CompiledSkill,
  params: Record<string, string> = {},
): CompiledSkill {
  const apply = (value: string): string =>
    value.replace(PARAM_TOKEN, (_m, name: string) => {
      const next = params[name];
      if (next === undefined) {
        throw new SkillCompileError(`Missing skill parameter {{${name}}}.`);
      }
      return next;
    });
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return apply(value);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        out[key] = walk(item);
      }
      return out;
    }
    return value;
  };
  return {
    ...skill,
    steps: skill.steps.map((step) => ({
      ...step,
      instruction: apply(step.instruction),
      args: walk(step.args) as Record<string, unknown>,
      selector: {
        ...step.selector,
        fallbackHints: step.selector.fallbackHints.map(apply),
        ...(step.selector.uia ? { uia: apply(step.selector.uia) } : {}),
        ...(step.selector.cdp ? { cdp: apply(step.selector.cdp) } : {}),
      },
    })),
  };
}
