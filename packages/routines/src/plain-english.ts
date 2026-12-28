/**
 * Deterministic plain-English schedule parser.
 * Converts phrases such as "every weekday at 9am" into five-field cron
 * or a fixed interval, with a next-run preview.
 */

import { isValidCron, nextCronOccurrence } from "./cron.ts";

export type PlainEnglishScheduleKind = "cron" | "interval";

export interface PlainEnglishSchedule {
  ok: true;
  kind: PlainEnglishScheduleKind;
  phrase: string;
  cron?: string;
  intervalMs?: number;
  nextRunAt: string | null;
  summary: string;
}

export interface PlainEnglishScheduleError {
  ok: false;
  phrase: string;
  error: string;
}

export type PlainEnglishScheduleResult = PlainEnglishSchedule | PlainEnglishScheduleError;

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

function fail(phrase: string, error: string): PlainEnglishScheduleError {
  return { ok: false, phrase, error };
}

function pad(value: number): string {
  return String(value);
}

function parseClock(text: string): { hour: number; minute: number } | null {
  const trimmed = text.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === "noon" || trimmed === "midday") return { hour: 12, minute: 0 };
  if (trimmed === "midnight") return { hour: 0, minute: 0 };
  const match = trimmed.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] === undefined ? 0 : Number(match[2]);
  const meridiem = match[3]?.toLowerCase();
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === "am") hour = hour === 12 ? 0 : hour;
    else hour = hour === 12 ? 12 : hour + 12;
  } else if (hour > 23) {
    return null;
  }
  return { hour, minute };
}

function namedHour(word: string): { hour: number; minute: number } | null {
  switch (word) {
    case "morning":
      return { hour: 8, minute: 0 };
    case "afternoon":
      return { hour: 14, minute: 0 };
    case "evening":
      return { hour: 18, minute: 0 };
    case "night":
      return { hour: 21, minute: 0 };
    default:
      return parseClock(word);
  }
}

function cronResult(
  phrase: string,
  cron: string,
  summary: string,
  now: Date,
): PlainEnglishScheduleResult {
  if (!isValidCron(cron)) return fail(phrase, "Compiled schedule is not a valid five-field cron.");
  const next = nextCronOccurrence(cron, now);
  return {
    ok: true,
    kind: "cron",
    phrase,
    cron,
    nextRunAt: next ? next.toISOString() : null,
    summary,
  };
}

function intervalResult(
  phrase: string,
  intervalMs: number,
  summary: string,
  now: Date,
): PlainEnglishScheduleResult {
  if (!Number.isFinite(intervalMs) || intervalMs < 60_000) {
    return fail(phrase, "Interval must be at least one minute.");
  }
  return {
    ok: true,
    kind: "interval",
    phrase,
    intervalMs,
    nextRunAt: new Date(now.getTime() + intervalMs).toISOString(),
    summary,
  };
}

/**
 * Parse a human schedule phrase into cron or an interval.
 * Invalid or ambiguous phrases return `{ ok: false }` with a reason.
 */
export function parsePlainEnglishSchedule(
  phrase: string,
  now = new Date(),
): PlainEnglishScheduleResult {
  const raw = phrase.trim();
  if (!raw) return fail(phrase, "Schedule phrase is empty.");
  if (raw.length > 200) return fail(phrase, "Schedule phrase is too long.");
  const text = raw
    .toLowerCase()
    .replace(/[.,!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (isValidCron(raw)) {
    return cronResult(raw, raw.trim().replace(/\s+/g, " "), "Custom cron schedule", now);
  }

  const everyMinutes = text.match(/^every\s+(\d+)\s*(minutes?|mins?|m)$/);
  if (everyMinutes) {
    const n = Number(everyMinutes[1]);
    if (!Number.isInteger(n) || n < 1 || n > 24 * 60) {
      return fail(raw, "Minute interval must be between 1 and 1440.");
    }
    if (n === 60) return cronResult(raw, "0 * * * *", "Every hour", now);
    if (60 % n === 0 || n % 60 === 0) {
      if (n < 60) return cronResult(raw, `*/${n} * * * *`, `Every ${n} minutes`, now);
    }
    return intervalResult(raw, n * 60_000, `Every ${n} minutes`, now);
  }

  const everyHours = text.match(/^every\s+(\d+)\s*(hours?|hrs?|h)$/);
  if (everyHours) {
    const n = Number(everyHours[1]);
    if (!Number.isInteger(n) || n < 1 || n > 24) {
      return fail(raw, "Hour interval must be between 1 and 24.");
    }
    if (n === 1) return cronResult(raw, "0 * * * *", "Every hour", now);
    if (24 % n === 0) return cronResult(raw, `0 */${n} * * *`, `Every ${n} hours`, now);
    return intervalResult(raw, n * 3_600_000, `Every ${n} hours`, now);
  }

  if (/^(hourly|every hour)$/.test(text)) {
    return cronResult(raw, "0 * * * *", "Every hour", now);
  }

  const weekdayAt = text.match(
    /^every\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)\s+(?:at\s+)?(.+)$/,
  );
  if (weekdayAt) {
    const day = WEEKDAYS[weekdayAt[1] ?? ""];
    const clock = parseClock(weekdayAt[2] ?? "") ?? namedHour(weekdayAt[2] ?? "");
    if (day === undefined || !clock) return fail(raw, "Could not read the weekday or time.");
    return cronResult(
      raw,
      `${pad(clock.minute)} ${pad(clock.hour)} * * ${day}`,
      `Every ${weekdayAt[1]} at ${clock.hour}:${String(clock.minute).padStart(2, "0")}`,
      now,
    );
  }

  const weekdaysAt =
    text.match(/^every\s+weekdays?\s+(?:at\s+)?(.+)$/) ?? text.match(/^weekdays?\s+at\s+(.+)$/);
  if (weekdaysAt) {
    const clock = parseClock(weekdaysAt[1] ?? "") ?? namedHour(weekdaysAt[1] ?? "");
    if (!clock) return fail(raw, "Could not read the weekday time.");
    return cronResult(
      raw,
      `${pad(clock.minute)} ${pad(clock.hour)} * * 1-5`,
      `Every weekday at ${clock.hour}:${String(clock.minute).padStart(2, "0")}`,
      now,
    );
  }

  const morning = text.match(/^every\s+morning(?:\s+at\s+(.+))?$/);
  if (morning) {
    const clock = morning[1] ? parseClock(morning[1]) : { hour: 8, minute: 0 };
    if (!clock) return fail(raw, "Could not read the morning time.");
    return cronResult(
      raw,
      `${pad(clock.minute)} ${pad(clock.hour)} * * *`,
      `Every morning at ${clock.hour}:${String(clock.minute).padStart(2, "0")}`,
      now,
    );
  }

  const daily = text.match(
    /^(?:every\s+day|daily|every\s+night|every\s+evening)(?:\s+at\s+(.+))?$/,
  );
  if (daily) {
    const fallback = text.includes("night")
      ? { hour: 21, minute: 0 }
      : text.includes("evening")
        ? { hour: 18, minute: 0 }
        : { hour: 9, minute: 0 };
    const clock = daily[1] ? (parseClock(daily[1]) ?? namedHour(daily[1])) : fallback;
    if (!clock) return fail(raw, "Could not read the daily time.");
    return cronResult(
      raw,
      `${pad(clock.minute)} ${pad(clock.hour)} * * *`,
      `Daily at ${clock.hour}:${String(clock.minute).padStart(2, "0")}`,
      now,
    );
  }

  const atOnly = text.match(/^(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)|noon|midnight)$/);
  if (atOnly) {
    const clock = parseClock(atOnly[1] ?? "");
    if (!clock) return fail(raw, "Could not read the time.");
    return cronResult(
      raw,
      `${pad(clock.minute)} ${pad(clock.hour)} * * *`,
      `Daily at ${clock.hour}:${String(clock.minute).padStart(2, "0")}`,
      now,
    );
  }

  return fail(raw, "Unrecognized schedule. Try “every weekday at 9am” or “every 30 minutes”.");
}

export function nextRunForSchedule(parsed: PlainEnglishSchedule, now = new Date()): Date | null {
  if (parsed.kind === "interval" && parsed.intervalMs) {
    return new Date(now.getTime() + parsed.intervalMs);
  }
  if (parsed.cron) return nextCronOccurrence(parsed.cron, now);
  return null;
}
