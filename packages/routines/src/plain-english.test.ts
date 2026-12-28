import { describe, expect, test } from "bun:test";
import { isValidCron, nextCronOccurrence } from "./cron.ts";
import { LocalRoutineStore } from "./local-routines.ts";
import { parsePlainEnglishSchedule } from "./plain-english.ts";

describe("parsePlainEnglishSchedule", () => {
  const now = new Date(2026, 10, 2, 8, 0, 0); // Monday

  test("compiles common phrases to cron with a next-run preview", () => {
    const weekday = parsePlainEnglishSchedule("every weekday at 9am", now);
    expect(weekday.ok).toBe(true);
    if (!weekday.ok) return;
    expect(weekday.cron).toBe("0 9 * * 1-5");
    expect(isValidCron(weekday.cron ?? "")).toBe(true);
    expect(weekday.nextRunAt).toBeTruthy();
    expect(nextCronOccurrence(weekday.cron ?? "", now)?.getHours()).toBe(9);

    const morning = parsePlainEnglishSchedule("every morning at 8:30", now);
    expect(morning.ok && morning.cron).toBe("30 8 * * *");

    const interval = parsePlainEnglishSchedule("every 30 minutes", now);
    expect(interval.ok && interval.cron).toBe("*/30 * * * *");

    const monday = parsePlainEnglishSchedule("every Monday at 10am", now);
    expect(monday.ok && monday.cron).toBe("0 10 * * 1");

    const daily = parsePlainEnglishSchedule("daily at 6pm", now);
    expect(daily.ok && daily.cron).toBe("0 18 * * *");
  });

  test("rejects empty, unknown, and impossible phrases", () => {
    expect(parsePlainEnglishSchedule("").ok).toBe(false);
    expect(parsePlainEnglishSchedule("whenever I feel like it").ok).toBe(false);
    expect(parsePlainEnglishSchedule("every weekday at 99am").ok).toBe(false);
    expect(parsePlainEnglishSchedule("every 0 minutes").ok).toBe(false);
  });
});

describe("local routines", () => {
  test("creates a skill routine from plain English and records history", async () => {
    const store = new LocalRoutineStore();
    const routine = store.create({
      name: "Weekday search",
      schedulePhrase: "every weekday at 9am",
      action: { type: "skill", skillId: "skill-1", params: { query: "inbox" } },
    });
    expect(routine.trigger.type).toBe("cron");
    const paused = await store.runNow(routine.id, {
      runPrompt: async () => ({ ok: true }),
      runSkill: async () => ({ ok: false, paused: true, error: "L3 password pause" }),
    });
    expect(paused.status).toBe("paused");
    expect(store.history(routine.id)[0]?.error).toContain("L3");

    const promptRoutine = store.create({
      name: "Morning brief",
      schedulePhrase: "every morning at 8:30",
      action: { type: "prompt", prompt: "Summarize overnight mail" },
    });
    const settled = await store.runNow(promptRoutine.id, {
      runPrompt: async () => ({ ok: true, traceLink: "trace://run-1" }),
      runSkill: async () => ({ ok: true }),
    });
    expect(settled.status).toBe("settled");
    expect(settled.traceLink).toBe("trace://run-1");
    expect(typeof settled.durationMs).toBe("number");
  });

  test("policy gateway pause happens before a scheduled skill runs", async () => {
    const store = new LocalRoutineStore();
    const routine = store.create({
      name: "Pay bill",
      schedulePhrase: "daily at 6pm",
      action: { type: "skill", skillId: "pay", params: {} },
    });
    let ran = false;
    const result = await store.runNow(routine.id, {
      runPrompt: async () => ({ ok: true }),
      runSkill: async () => {
        ran = true;
        return { ok: true };
      },
      decidePolicy: () => ({ decision: "pause", reason: "L3 payment always pauses" }),
    });
    expect(ran).toBe(false);
    expect(result.status).toBe("paused");
  });
});
