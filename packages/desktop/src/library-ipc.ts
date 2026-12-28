/**
 * Local skills / routines / memory stores for the desktop shell.
 * Kept in the Electron main process so PR 5/6 can list, search, edit, pin, and delete.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ipcMain } from "electron";

type JsonMap = Record<string, unknown>;

interface SkillRow {
  id: string;
  name: string;
  description: string;
  parameters: Array<{ name: string; description: string; example?: string }>;
  steps: unknown[];
  createdAt: string;
  updatedAt: string;
}

interface RoutineRow {
  id: string;
  name: string;
  enabled: boolean;
  action:
    | { type: "prompt"; prompt: string }
    | { type: "skill"; skillId: string; params?: Record<string, string> };
  trigger: JsonMap;
  createdAt: string;
  updatedAt: string;
}

interface RoutineRunRow {
  id: string;
  routineId: string;
  status: string;
  startedAt: string;
  durationMs: number | null;
  traceLink: string | null;
  error: string | null;
}

interface MemoryRow {
  id: string;
  layer: "working" | "semantic" | "procedural";
  content: string;
  tags: string[];
  pinned: boolean;
  source: string;
  createdAt: string;
  updatedAt: string;
}

const SECRET = /\b(password|passwd|passcode|pwd|otp|2fa|cvv|cvc|pin)\b(\s*[:=]\s*)([^\s,;]+)/gi;
const API_KEY = /\b(?:sk|rk|pk|api|key|token)[-_]?[A-Za-z0-9]{16,}\b/g;

function scrub(text: string): string {
  return text
    .replace(SECRET, (_m, key: string, sep: string) => `${key}${sep}[secret]`)
    .replace(API_KEY, "[secret]");
}

function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function parseClock(text: string): { hour: number; minute: number } | null {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === "noon") return { hour: 12, minute: 0 };
  if (trimmed === "midnight") return { hour: 0, minute: 0 };
  const match = trimmed.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] === undefined ? 0 : Number(match[2]);
  const meridiem = match[3]?.toLowerCase();
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = meridiem === "am" ? (hour === 12 ? 0 : hour) : hour === 12 ? 12 : hour + 12;
  } else if (hour > 23) return null;
  return { hour, minute };
}

export function parseDesktopSchedule(phrase: string): {
  ok: boolean;
  cron?: string;
  intervalMs?: number;
  error?: string;
  summary?: string;
} {
  const text = phrase.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return { ok: false, error: "Schedule phrase is empty." };
  const minutes = text.match(/^every\s+(\d+)\s*minutes?$/);
  if (minutes) {
    const n = Number(minutes[1]);
    if (n < 1 || n > 1440)
      return { ok: false, error: "Minute interval must be between 1 and 1440." };
    return n < 60
      ? { ok: true, cron: `*/${n} * * * *`, summary: `Every ${n} minutes` }
      : { ok: true, intervalMs: n * 60_000, summary: `Every ${n} minutes` };
  }
  const weekday = text.match(/^every weekday at (.+)$/);
  if (weekday) {
    const clock = parseClock(weekday[1] ?? "");
    if (!clock) return { ok: false, error: "Could not read the weekday time." };
    return { ok: true, cron: `${clock.minute} ${clock.hour} * * 1-5`, summary: phrase };
  }
  const morning = text.match(/^every morning(?: at (.+))?$/);
  if (morning) {
    const clock = morning[1] ? parseClock(morning[1]) : { hour: 8, minute: 0 };
    if (!clock) return { ok: false, error: "Could not read the morning time." };
    return { ok: true, cron: `${clock.minute} ${clock.hour} * * *`, summary: phrase };
  }
  const monday = text.match(/^every monday at (.+)$/);
  if (monday) {
    const clock = parseClock(monday[1] ?? "");
    if (!clock) return { ok: false, error: "Could not read the time." };
    return { ok: true, cron: `${clock.minute} ${clock.hour} * * 1`, summary: phrase };
  }
  const daily = text.match(/^(?:daily|every day) at (.+)$/);
  if (daily) {
    const clock = parseClock(daily[1] ?? "");
    if (!clock) return { ok: false, error: "Could not read the daily time." };
    return { ok: true, cron: `${clock.minute} ${clock.hour} * * *`, summary: phrase };
  }
  return { ok: false, error: "Unrecognized schedule." };
}

function compileLocalSkill(input: JsonMap): SkillRow {
  const run = (input.run ?? input) as JsonMap;
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const outcome = String(run.outcome ?? "");
  if (run.interrupted === true || outcome === "fail" || run.verified === false) {
    throw new Error("Only a verified successful run can be saved as a skill.");
  }
  const compiled = [];
  for (const raw of steps) {
    const step = raw && typeof raw === "object" ? (raw as JsonMap) : {};
    const args = step.args && typeof step.args === "object" ? (step.args as JsonMap) : {};
    const element = String(step.element ?? args.element ?? "");
    const text = String(step.text ?? args.text ?? "");
    const password =
      step.isPassword === true ||
      args.isPassword === true ||
      /\b(password|passcode|otp|2fa)\b/i.test(`${element} ${step.windowTitle ?? ""}`);
    if (password) {
      if (input.sensitivePolicy === "strip") continue;
      throw new Error("Refusing to compile a skill that contains a sensitive password step.");
    }
    compiled.push({
      action: String(step.action ?? args.action ?? "click"),
      instruction: scrub(String(step.instruction ?? `${step.action ?? "act"} ${element}`.trim())),
      args: {
        ...args,
        ...(text ? { text: text.length >= 3 ? "{{query}}" : scrub(text) } : {}),
      },
      selector: { uia: element || undefined, fallbackHints: element ? [element] : [] },
    });
  }
  if (!compiled.length) throw new Error("The run has no reusable steps.");
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    name: scrub(String(input.name ?? run.prompt ?? "Saved skill")).slice(0, 120),
    description: scrub(String(input.description ?? run.prompt ?? "")).slice(0, 2000),
    parameters: compiled.some((step) => JSON.stringify(step).includes("{{query}}"))
      ? [{ name: "query", description: "Search or typed query" }]
      : [],
    steps: compiled,
    createdAt: now,
    updatedAt: now,
  };
}

export function registerLibraryIpc(userData: string): void {
  const skillsPath = join(userData, "skills", "skills.json");
  const routinesPath = join(userData, "routines", "routines.json");
  const memoryPath = join(userData, "memory", "layers.json");

  const loadSkills = () => readJson<SkillRow[]>(skillsPath, []);
  const loadRoutines = () =>
    readJson<{ routines: RoutineRow[]; runs: RoutineRunRow[] }>(routinesPath, {
      routines: [],
      runs: [],
    });
  const loadMemory = () => readJson<MemoryRow[]>(memoryPath, []);

  ipcMain.handle("skills:list", () => loadSkills());
  ipcMain.handle("skills:search", (_event, query: unknown) => {
    const needle = String(query ?? "").toLowerCase();
    return loadSkills().filter((skill) =>
      `${skill.name} ${skill.description}`.toLowerCase().includes(needle),
    );
  });
  ipcMain.handle(
    "skills:get",
    (_event, id: unknown) => loadSkills().find((skill) => skill.id === id) ?? null,
  );
  ipcMain.handle("skills:save", (_event, payload: unknown) => {
    const skill = compileLocalSkill((payload ?? {}) as JsonMap);
    const rows = loadSkills();
    rows.unshift(skill);
    writeJson(skillsPath, rows);
    return skill;
  });
  ipcMain.handle("skills:update", (_event, id: unknown, patch: unknown) => {
    const rows = loadSkills();
    const index = rows.findIndex((skill) => skill.id === id);
    if (index < 0) return null;
    const current = rows[index];
    if (!current) return null;
    const next = {
      ...current,
      ...(patch && typeof patch === "object" ? (patch as Partial<SkillRow>) : {}),
      id: current.id,
      updatedAt: new Date().toISOString(),
    };
    rows[index] = next;
    writeJson(skillsPath, rows);
    return next;
  });
  ipcMain.handle("skills:delete", (_event, id: unknown) => {
    const rows = loadSkills();
    const next = rows.filter((skill) => skill.id !== id);
    writeJson(skillsPath, next);
    return next.length !== rows.length;
  });
  ipcMain.handle("skills:compile", (_event, payload: unknown) =>
    compileLocalSkill((payload ?? {}) as JsonMap),
  );
  ipcMain.handle("skills:run", (_event, id: unknown, params: unknown) => {
    const skill = loadSkills().find((row) => row.id === id);
    if (!skill) return { ok: false, error: "Skill not found." };
    const values = params && typeof params === "object" ? (params as Record<string, string>) : {};
    const steps = skill.steps.map((step) => {
      const text = JSON.stringify(step).replace(
        /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g,
        (_m, name: string) => {
          return values[name] ?? "";
        },
      );
      return JSON.parse(text) as unknown;
    });
    return { ok: true, skillId: skill.id, steps, fallbackOnDrift: true };
  });

  ipcMain.handle("routines:parseSchedule", (_event, phrase: unknown) =>
    parseDesktopSchedule(String(phrase ?? "")),
  );
  ipcMain.handle("routines:list", () => loadRoutines().routines);
  ipcMain.handle(
    "routines:get",
    (_event, id: unknown) => loadRoutines().routines.find((row) => row.id === id) ?? null,
  );
  ipcMain.handle("routines:save", (_event, payload: unknown) => {
    const body = (payload ?? {}) as JsonMap;
    const phrase = typeof body.schedulePhrase === "string" ? body.schedulePhrase : "";
    const parsed = phrase
      ? parseDesktopSchedule(phrase)
      : { ok: true, cron: String((body.trigger as JsonMap | undefined)?.schedule ?? "") };
    if (!parsed.ok) throw new Error(parsed.error ?? "Invalid schedule");
    const now = new Date().toISOString();
    const routine: RoutineRow = {
      id: crypto.randomUUID(),
      name: String(body.name ?? "Routine").slice(0, 120),
      enabled: body.enabled !== false,
      action: body.skillId
        ? {
            type: "skill",
            skillId: String(body.skillId),
            params: (body.params as Record<string, string>) ?? {},
          }
        : { type: "prompt", prompt: String(body.prompt ?? "") },
      trigger: parsed.cron
        ? { type: "cron", schedule: parsed.cron, phrase }
        : { type: "interval", intervalMs: parsed.intervalMs ?? 60_000, phrase },
      createdAt: now,
      updatedAt: now,
    };
    const store = loadRoutines();
    store.routines.unshift(routine);
    writeJson(routinesPath, store);
    return routine;
  });
  ipcMain.handle("routines:update", (_event, id: unknown, patch: unknown) => {
    const store = loadRoutines();
    const index = store.routines.findIndex((row) => row.id === id);
    if (index < 0) return null;
    const current = store.routines[index];
    if (!current) return null;
    const next = {
      ...current,
      ...(patch && typeof patch === "object" ? (patch as Partial<RoutineRow>) : {}),
      id: current.id,
      updatedAt: new Date().toISOString(),
    };
    store.routines[index] = next;
    writeJson(routinesPath, store);
    return next;
  });
  ipcMain.handle("routines:delete", (_event, id: unknown) => {
    const store = loadRoutines();
    const next = store.routines.filter((row) => row.id !== id);
    writeJson(routinesPath, {
      routines: next,
      runs: store.runs.filter((run) => run.routineId !== id),
    });
    return next.length !== store.routines.length;
  });
  ipcMain.handle("routines:history", (_event, id: unknown) =>
    loadRoutines()
      .runs.filter((run) => run.routineId === id)
      .slice(-20)
      .reverse(),
  );
  ipcMain.handle("routines:run", (_event, id: unknown) => {
    const store = loadRoutines();
    const routine = store.routines.find((row) => row.id === id);
    if (!routine) return { ok: false, error: "Routine not found." };
    const started = Date.now();
    const run: RoutineRunRow = {
      id: crypto.randomUUID(),
      routineId: routine.id,
      status: "queued",
      startedAt: new Date(started).toISOString(),
      durationMs: 0,
      traceLink: null,
      error: null,
    };
    store.runs.push(run);
    writeJson(routinesPath, store);
    return { ok: true, run, action: routine.action };
  });

  ipcMain.handle("memory:list", (_event, layer: unknown) => {
    const rows = loadMemory();
    return typeof layer === "string" ? rows.filter((row) => row.layer === layer) : rows;
  });
  ipcMain.handle("memory:search", (_event, query: unknown, layer: unknown) => {
    const needle = String(query ?? "").toLowerCase();
    return loadMemory().filter((row) => {
      if (typeof layer === "string" && row.layer !== layer) return false;
      return `${row.content} ${row.tags.join(" ")}`.toLowerCase().includes(needle);
    });
  });
  ipcMain.handle("memory:save", (_event, payload: unknown) => {
    const body = (payload ?? {}) as JsonMap;
    const layer = body.layer === "working" || body.layer === "procedural" ? body.layer : "semantic";
    const now = new Date().toISOString();
    const row: MemoryRow = {
      id: crypto.randomUUID(),
      layer,
      content: scrub(String(body.content ?? "")).slice(0, 4000),
      tags: Array.isArray(body.tags) ? body.tags.map((tag) => scrub(String(tag))).slice(0, 16) : [],
      pinned: body.pinned === true,
      source: String(body.source ?? "user"),
      createdAt: now,
      updatedAt: now,
    };
    if (!row.content) throw new Error("Memory content is required.");
    const rows = loadMemory();
    rows.unshift(row);
    writeJson(memoryPath, rows);
    return row;
  });
  ipcMain.handle("memory:update", (_event, id: unknown, patch: unknown) => {
    const rows = loadMemory();
    const index = rows.findIndex((row) => row.id === id);
    if (index < 0) return null;
    const current = rows[index];
    if (!current) return null;
    const body = patch && typeof patch === "object" ? (patch as JsonMap) : {};
    const next: MemoryRow = {
      ...current,
      content:
        body.content !== undefined ? scrub(String(body.content)).slice(0, 4000) : current.content,
      tags: Array.isArray(body.tags) ? body.tags.map((tag) => scrub(String(tag))) : current.tags,
      pinned: typeof body.pinned === "boolean" ? body.pinned : current.pinned,
      updatedAt: new Date().toISOString(),
    };
    rows[index] = next;
    writeJson(memoryPath, rows);
    return next;
  });
  ipcMain.handle("memory:pin", (_event, id: unknown, pinned: unknown) => {
    const rows = loadMemory();
    const row = rows.find((item) => item.id === id);
    if (!row) return null;
    row.pinned = pinned !== false;
    row.updatedAt = new Date().toISOString();
    writeJson(memoryPath, rows);
    return row;
  });
  ipcMain.handle("memory:delete", (_event, id: unknown) => {
    const rows = loadMemory();
    const next = rows.filter((row) => row.id !== id);
    writeJson(memoryPath, next);
    return next.length !== rows.length;
  });
  ipcMain.handle("memory:clearWorking", (_event, sessionId: unknown) => {
    const rows = loadMemory();
    const next = rows.filter(
      (row) =>
        row.layer !== "working" || (typeof sessionId === "string" && row.source !== sessionId),
    );
    writeJson(memoryPath, next);
    return { cleared: rows.length - next.length };
  });
}
