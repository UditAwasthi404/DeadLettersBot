/**
 * Keep a named control attached to the latest listing.
 * Mark numbers are observation-local, so a moved control is reacquired by name.
 * Off unless AGENTOS_HOST_TRACKING=1.
 */

export interface TrackedControl {
  name: string;
  role?: string;
  mark?: number;
  x?: number;
  y?: number;
}

export interface ListedControl {
  id?: number;
  name: string;
  role?: string;
  x?: number;
  y?: number;
  enabled?: boolean;
}

export function hostTrackingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENTOS_HOST_TRACKING === "1";
}

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Rebind a previous target onto the current listing. Ambiguous names stay unresolved. */
export function reacquireTarget(
  previous: TrackedControl,
  listing: readonly ListedControl[],
): { ok: true; control: ListedControl; moved: boolean } | { ok: false; reason: "missing" | "ambiguous" | "disabled" } {
  const name = norm(previous.name);
  const matches = listing.filter((item) => norm(item.name) === name && (!previous.role || !item.role || item.role === previous.role));
  if (matches.length === 0) return { ok: false, reason: "missing" };
  if (matches.length > 1) return { ok: false, reason: "ambiguous" };
  const control = matches[0]!;
  if (control.enabled === false) return { ok: false, reason: "disabled" };
  const moved =
    (previous.mark != null && control.id != null && previous.mark !== control.id) ||
    (previous.x != null && control.x != null && previous.x !== control.x) ||
    (previous.y != null && control.y != null && previous.y !== control.y);
  return { ok: true, control, moved };
}

export type ActionPostcondition =
  | { kind: "focus"; name: string }
  | { kind: "value"; name: string; text: string }
  | { kind: "toggle"; name: string }
  | { kind: "window"; title: string }
  | { kind: "pixels" };

/** Prefer a semantic postcondition. Pixel change alone is not proof of the intended effect. */
export function postconditionFor(args: Record<string, unknown>): ActionPostcondition {
  const action = String(args.action ?? "");
  const name = String(args.element ?? args.target ?? "");
  if (action === "type" && typeof args.text === "string") return { kind: "value", name, text: args.text };
  if (action === "click" && name) return { kind: "toggle", name };
  if (action === "launch" || action === "focus") return { kind: "window", title: String(args.target ?? args.windowId ?? "") };
  if (action === "key") return { kind: "focus", name };
  return { kind: "pixels" };
}

export function postconditionHolds(
  need: ActionPostcondition,
  after: { focus?: string; value?: string; toggle?: string; window?: string; pixelsChanged?: boolean },
): boolean {
  if (need.kind === "value") return typeof after.value === "string" && after.value.includes(need.text);
  if (need.kind === "focus") return Boolean(after.focus);
  if (need.kind === "toggle") return Boolean(after.toggle);
  if (need.kind === "window") return Boolean(after.window && after.window.toLowerCase().includes(need.title.toLowerCase()));
  return after.pixelsChanged === true;
}

function resultRow(result: unknown): Record<string, unknown> {
  return result && typeof result === "object" ? (result as Record<string, unknown>) : {};
}

function listedElements(row: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(row.elements)
    ? row.elements.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    : [];
}

/**
 * Judge an action from semantic evidence already on the result.
 * Missing evidence stays undecided. A readable contradiction fails.
 * Pixel change alone never passes a value, focus, toggle or window check.
 */
export function judgeHostPostcondition(
  args: Record<string, unknown>,
  result: unknown,
): boolean | null {
  const need = postconditionFor(args);
  if (need.kind === "pixels") return null;
  const row = resultRow(result);
  const elements = listedElements(row);
  if (need.kind === "value") {
    const named = elements.find((item) => String(item.name ?? "") === need.name && typeof item.value === "string");
    const value = typeof named?.value === "string"
      ? named.value
      : typeof row.draftText === "string"
        ? row.draftText
        : undefined;
    if (value === undefined) return null;
    return value.includes(need.text);
  }
  if (need.kind === "window") {
    const window = typeof row.frontWindow === "string" ? row.frontWindow : "";
    if (!window || !need.title) return null;
    return window.toLowerCase().includes(need.title.toLowerCase());
  }
  if (need.kind === "focus") {
    const focused = elements.find((item) => item.focused === true);
    if (!focused) return null;
    if (!need.name) return true;
    return String(focused.name ?? "") === need.name;
  }
  const named = elements.find((item) => String(item.name ?? "") === need.name);
  if (!named || typeof named.toggleState !== "string" || !named.toggleState) return null;
  return named.toggleState.toLowerCase() !== "off";
}
