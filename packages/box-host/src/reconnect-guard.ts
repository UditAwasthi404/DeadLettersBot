/**
 * Disconnect handling for the desktop helper and the VM browser.
 *
 * A disconnect pauses the run. Only an explicit resume continues it, and the
 * first action after that must be a fresh observation that reconciles any
 * input whose outcome is unknown.
 */

import { isBrowserDisconnectError } from "./computer-mode.ts";
import {
  type Args,
  type ControlObservation,
  type ControlSurface,
  appOf,
  asRecord,
  contains,
  controlAction,
  controlObservation,
  controlSurfaceOf,
  countOf,
  hostOf,
  isControlInspection,
  isControlRead,
  sameObservationContent,
  sameSite,
  sameWindow,
  squash,
  str,
} from "./control-observation.ts";
import { hostResultDisconnected, hostWriteUncertain, isHostWriteAction } from "./decision-shadow.ts";

export type ReconcileOutcome = "landed" | "missed" | "unresolved";

export interface Reconciliation {
  outcome: ReconcileOutcome;
  action: string;
  note: string;
}

interface UncertainWrite {
  tool: string;
  args: Args;
  before: ControlObservation | null;
}

const VM_PASSIVE = new Set(["move", "hover", "scroll", "scroll_until", "focus"]);
const MAX_INSPECTIONS = 2;

export function isControlWrite(tool: string, args: Args): boolean {
  if (tool === "HostComputer") return isHostWriteAction(args);
  if (controlSurfaceOf(tool) !== "vm" || isControlRead(tool, args)) return false;
  if (Array.isArray(args.actions) && args.actions.length) {
    return args.actions.some((step) => isControlWrite("Computer", asRecord(step) ?? {}));
  }
  return !VM_PASSIVE.has(controlAction(tool, args));
}

export function controlDisconnected(tool: string, result: unknown): boolean {
  const surface = controlSurfaceOf(tool);
  const row = asRecord(result);
  if (!surface || !row) return false;
  if (surface === "host") return hostResultDisconnected(row) || row.interruption === "disconnected";
  if (row.refused === true) return false;
  if (row.disconnected === true || row.failureClass === "disconnected") return true;
  if (row.terminal === true && row.recovered === false) return true;
  if (/couldn.t connect to the browser|could not connect to the browser/i.test(str(row.error))) return false;
  if (isBrowserDisconnectError(row)) return true;
  return /\b(?:vm|browser|websocket|cdp)\b.*\b(?:disconnected|connection (?:closed|lost|reset))\b|socket hang up|ECONNRESET/i.test(
    str(row.error),
  );
}

export function controlWriteUncertain(tool: string, args: Args, result: unknown): boolean {
  if (!isControlWrite(tool, args)) return false;
  const row = asRecord(result);
  if (!row) return true;
  if (tool === "HostComputer") {
    if (!hostWriteUncertain(args, result) || row.stopped === true) return false;
    // A delivered input without a verified effect is handled by the host write ledger.
    return (
      row.timedOut === true ||
      row.lostAck === true ||
      row.failureClass === "timeout" ||
      hostResultDisconnected(row) ||
      row.resumed === true ||
      row.paused === true ||
      Boolean(row.takeover) ||
      /did not respond|timed out|timeout|unreadable|empty host result|lost acknowledgement/i.test(str(row.error))
    );
  }
  if (row.refused === true || row.inputIssued === false) return false;
  if (row.timedOut === true || row.lostAck === true || row.failureClass === "timeout") return true;
  if (controlDisconnected(tool, row)) return true;
  return /^timed out after|lost acknowledgement/i.test(str(row.error));
}

function writeStep(tool: string, args: Args): { tool: string; args: Args } {
  if (Array.isArray(args.actions) && args.actions.length) {
    const step = args.actions.map(asRecord).find((item) => item && isControlWrite(tool, item));
    if (step) return { tool, args: step };
  }
  return { tool, args };
}

function targetOf(args: Args): string {
  return squash(str(args.element) || str(args.query) || str(args.target) || str(args.selector));
}

function sameWrite(left: { tool: string; args: Args }, right: { tool: string; args: Args }): boolean {
  const a = writeStep(left.tool, left.args);
  const b = writeStep(right.tool, right.args);
  const action = controlAction(a.tool, a.args);
  if (action !== controlAction(b.tool, b.args)) return false;
  for (const field of ["text", "key", "command", "url"]) {
    if (squash(str(a.args[field])) !== squash(str(b.args[field]))) return false;
  }
  const leftTarget = targetOf(a.args);
  const rightTarget = targetOf(b.args);
  if (leftTarget || rightTarget) return leftTarget === rightTarget;
  const handle = (args: Args) => `${str(args.ref)}|${args.mark ?? ""}|${args.x ?? ""},${args.y ?? ""}`;
  return handle(a.args) === handle(b.args);
}

/** Name the control behind a mark or ref so a repeat can be recognised on a later screen. */
function namedWrite(tool: string, args: Args, view: ControlObservation | null): Args {
  if (!view || targetOf(args) || Array.isArray(args.actions)) return args;
  const ref = str(args.ref).toLowerCase().replace(/^@s[a-z0-9]+:/, "@");
  const mark = typeof args.mark === "number" ? args.mark : undefined;
  const control = view.controls.find((item) =>
    view.surface === "host"
      ? mark !== undefined && item.mark === mark
      : Boolean(item.ref) && (item.ref?.toLowerCase() === ref || (mark !== undefined && item.ref === `@e${mark}`)),
  );
  if (!control?.name) return args;
  return tool === "HostComputer" ? { ...args, element: control.name } : { ...args, query: control.name };
}

function describeWrite(write: UncertainWrite): string {
  const step = writeStep(write.tool, write.args);
  const target = str(step.args.element) || str(step.args.query) || str(step.args.target) || str(step.args.url);
  return `${controlAction(step.tool, step.args)}${target ? ` "${target.slice(0, 80)}"` : ""}`;
}

/** Compare the destination after reconnecting with what the uncertain write intended. */
export function reconcileWrite(write: UncertainWrite, after: ControlObservation): ReconcileOutcome {
  const { tool, args } = writeStep(write.tool, write.args);
  const action = controlAction(tool, args);
  const before = write.before;
  const expect = str(args.expect) || str(args.recordId);
  if (expect && contains(`${after.text}\n${after.url}\n${after.window}`, expect)) {
    if (!before || !contains(`${before.text}\n${before.url}\n${before.window}`, expect)) return "landed";
  }
  if (action === "type" || action === "set_field") {
    const text = str(args.text) || str(args.value);
    if (text.trim()) {
      const now = countOf(after.text, text);
      const prior = before ? countOf(before.text, text) : 0;
      if (now > prior) return "landed";
      if (args.submit !== true && before && sameObservationContent(before, after)) return "missed";
    }
  }
  if (action === "navigate" || action === "new_tab") {
    const wanted = hostOf(str(args.url));
    if (wanted && after.url && sameSite(str(args.url), after.url) && (!before || before.url !== after.url)) {
      return "landed";
    }
  }
  if (action === "launch") {
    const wanted = str(args.target);
    if (wanted && contains(after.window, wanted) && (!before || !contains(before.window, wanted))) return "landed";
  }
  if (before?.complete && after.complete && sameObservationContent(before, after)) return "missed";
  return "unresolved";
}

function sameDestination(before: ControlObservation, after: ControlObservation): boolean {
  if (before.surface === "vm") {
    return !before.url || !after.url || sameSite(before.url, after.url);
  }
  if (!before.window || !after.window) return true;
  return sameWindow(before.window, after.window) || appOf(before.window) === appOf(after.window);
}

export class ReconnectGuard {
  private state: "connected" | "paused" | "inspecting" = "connected";
  private latest: ControlObservation | null = null;
  private uncertain: UncertainWrite | null = null;
  private held: UncertainWrite | null = null;
  private attempts = 0;
  private sequence = 0;
  private lastReconciliation: Reconciliation | null = null;

  constructor(readonly surface: ControlSurface) {}

  get paused(): boolean {
    return this.state === "paused";
  }

  get needsInspection(): boolean {
    return this.state === "inspecting";
  }

  get active(): boolean {
    return this.state !== "connected";
  }

  get exhausted(): boolean {
    return this.state === "inspecting" && this.attempts >= MAX_INSPECTIONS;
  }

  get reconciliation(): Reconciliation | null {
    return this.lastReconciliation;
  }

  get observation(): ControlObservation | null {
    return this.latest;
  }

  /** Pause after losing the helper or VM. */
  disconnect(inFlight?: { tool: string; args: Args }): void {
    this.remember(inFlight);
    this.state = "paused";
    this.attempts = 0;
    this.lastReconciliation = null;
  }

  /** An explicit resume. Reconnecting the helper alone never calls this. */
  resume(): boolean {
    if (this.state !== "paused") return false;
    this.state = "inspecting";
    this.attempts = 0;
    return true;
  }

  /** Settle a resumed link when the model checks state with commands instead of a screenshot. */
  clear(): void {
    if (this.state === "paused") return;
    this.state = "connected";
    this.uncertain = null;
    this.held = null;
    this.attempts = 0;
  }

  /** Require a fresh observation without pausing, e.g. after a timeout or checkpoint restore. */
  requireInspection(inFlight?: { tool: string; args: Args }): void {
    this.remember(inFlight);
    if (this.state === "connected") {
      this.state = "inspecting";
      this.attempts = 0;
    }
  }

  private remember(inFlight?: { tool: string; args: Args }): void {
    if (!inFlight || !isControlWrite(inFlight.tool, inFlight.args)) return;
    this.uncertain ??= {
      tool: inFlight.tool,
      args: namedWrite(inFlight.tool, inFlight.args, this.latest),
      before: this.latest,
    };
  }

  /** Count an inspection that could not be dispatched. */
  missedInspection(): void {
    if (this.state === "inspecting") this.attempts += 1;
  }

  /** Why this action cannot run now, or null. */
  check(tool: string, args: Args): string | null {
    if (controlSurfaceOf(tool) !== this.surface) return null;
    const where = this.surface === "host" ? "host helper" : "VM browser";
    if (this.state === "paused") {
      return `The ${where} disconnected. The run stays paused until you resume it.`;
    }
    if (this.state === "inspecting") {
      if (isControlInspection(tool, args)) return null;
      const look = this.surface === "host" ? "screenshot" : "snapshot";
      return `Take a fresh ${look} of the destination before any other action.`;
    }
    if (this.held && isControlWrite(tool, args) && sameWrite(this.held, { tool, args: namedWrite(tool, args, this.latest) })) {
      return `The earlier ${describeWrite(this.held)} may already have landed. Do not repeat it.`;
    }
    return null;
  }

  /** Record a dispatched result. Returns a reconciliation when an inspection settles a write. */
  observe(
    tool: string,
    args: Args,
    result: unknown,
    input: { revision: number; imagePresent?: boolean } = { revision: 1 },
  ): Reconciliation | null {
    if (controlSurfaceOf(tool) !== this.surface) return null;
    const row = asRecord(result);
    if (row?.refused === true) {
      if (isControlInspection(tool, args)) this.missedInspection();
      return null;
    }
    if (controlDisconnected(tool, result)) {
      this.disconnect(row?.inputIssued === false ? undefined : { tool, args });
      return null;
    }
    if (controlWriteUncertain(tool, args, result)) {
      this.requireInspection({ tool, args });
      return null;
    }
    this.sequence += 1;
    const view = controlObservation(tool, result, {
      revision: input.revision,
      fallbackId: `${this.surface}-${this.sequence}`,
      imagePresent: input.imagePresent,
      previous: this.latest,
    });
    if (this.state === "inspecting") {
      if (!isControlInspection(tool, args)) return null;
      this.attempts += 1;
      if (!view) return null;
      const before = this.uncertain?.before ?? this.latest;
      if (this.surface === "host" && before && view.id === before.id) return null;
      if (this.uncertain) {
        const write = this.uncertain;
        const outcome = reconcileWrite(write, view);
        const moves = ["navigate", "new_tab", "launch", "run", "switch_tab"].includes(
          controlAction(writeStep(write.tool, write.args).tool, writeStep(write.tool, write.args).args),
        );
        if (outcome !== "landed" && !moves && write.before && !sameDestination(write.before, view)) {
          return null;
        }
        const action = describeWrite(write);
        this.held = outcome === "missed" ? null : write;
        this.uncertain = null;
        this.lastReconciliation = {
          outcome,
          action,
          note:
            outcome === "landed"
              ? `The interrupted ${action} landed. Do not repeat it.`
              : outcome === "missed"
                ? `The destination is unchanged, so the interrupted ${action} did not land.`
                : `The destination changed after the interrupted ${action}, but its effect is not confirmed. Do not repeat it; choose the next step from the current screen.`,
        };
        this.latest = view;
        this.state = "connected";
        this.attempts = 0;
        return this.lastReconciliation;
      }
      this.latest = view;
      this.state = "connected";
      this.attempts = 0;
      return null;
    }
    if (this.state === "paused") return null;
    if (view && (view.complete || !this.latest || !isControlRead(tool, args))) this.latest = view;
    else if (!view && this.latest && isControlWrite(tool, args) && row?.inputIssued !== false) {
      this.latest = { ...this.latest, complete: false, url: str(row?.url) || this.latest.url };
    }
    if (this.held && isControlWrite(tool, args) && row?.ok !== false && !str(row?.error)) this.held = null;
    return null;
  }
}

export function isExplicitResume(text: string): boolean {
  return /^\s*(?:please\s+)?(?:resume|reconnect|continue|carry on|go on)(?:\s+(?:now|the\s+(?:run|task)))?\s*[.!]?\s*$/i.test(
    text,
  );
}
