import {
  type HostEvidencePurpose,
  type HostEvidenceRequest,
  parseHostEffect,
  parseHostIdentity,
  parseHostRevalidation,
  parseHostSources,
  parseObservation,
  type ToolCall,
} from "@agentos/shared";
import { redactSecrets } from "@agentos/tools";
import { resolveHostSurface } from "@agentos/tools/host";
import {
  explicitTurnDestination,
  finishProbeIsFresh,
  hostResultInterruption,
} from "./decision-shadow.ts";
import {
  hostScrollDirection,
  readHostScope,
  resolveHostTarget,
  suggestHostTargets,
} from "./local-host-executor.ts";

type Command =
  | { kind: "text" | "window" }
  | { kind: "scroll"; direction: string }
  | { kind: "click"; label: string }
  | { kind: "launch"; app: "Calculator" | "Notepad" };

type Step = Pick<ToolCall, "name" | "args">;
const host = (args: ToolCall["args"]): Step => ({ name: "HostComputer", args });
const reply = (content: string): Step => ({ name: "SendToUser", args: { content, endTurn: true } });
const uncertain = "I couldn't verify the result on screen. I stopped without repeating the action.";

export function quickHostCandidate(
  turn:
    | {
        type: string;
        input: {
          prompt?: unknown;
          skillId?: unknown;
          resumeCheckpointBlobId?: unknown;
          attachments?: readonly unknown[];
        };
      }
    | undefined,
): Command | null {
  if (process.env.AGENTOS_FAST_HOST === "0" || turn?.type !== "user") return null;
  const input = turn.input;
  if (
    input.skillId ||
    input.resumeCheckpointBlobId ||
    input.attachments?.length ||
    typeof input.prompt !== "string"
  )
    return null;
  const destination = explicitTurnDestination(input);
  if (destination === "chat" || resolveHostSurface(input.prompt, destination) !== "host")
    return null;
  return parseQuickHostCommand(input.prompt);
}

// This grammar consumes the entire user instruction. Never parse screen text or a model response here.
export function parseQuickHostCommand(prompt: string): Command | null {
  if (prompt.length > 160 || /[\r\n]/.test(prompt)) return null;
  const text = prompt
    .trim()
    .replace(/[.!?]$/, "")
    .replace(/^on (?:my|this) (?:pc|computer|desktop)[,:]? +/i, "")
    .replace(/^please +/i, "")
    .replace(/ +/g, " ");
  if (
    /^(?:(?:read|show|copy out|transcribe) (?:me )?(?:(?:the )?visible text(?: on (?:my|this|the) screen)?|(?:the )?text on (?:my|this|the) screen|(?:my|this|the) screen)|what text is (?:visible )?on (?:my|this|the) screen)$/i.test(
      text,
    )
  ) {
    return { kind: "text" };
  }
  if (
    /^(?:(?:which|what) (?:window|app) is (?:active|in focus|in front|open in front)|(?:show|read) (?:the )?active window title)$/i.test(
      text,
    )
  ) {
    return { kind: "window" };
  }
  const direction = /^scroll (up|down|left|right)(?: once)?$/i.exec(text)?.[1];
  if (direction) return { kind: "scroll", direction: direction.toLowerCase() };
  const app = /^(?:open|launch|start) (notepad|calculator)$/i.exec(text)?.[1];
  if (app)
    return { kind: "launch", app: app.toLowerCase() === "notepad" ? "Notepad" : "Calculator" };
  const target = /^(?:click|tap) (?:on )?(?:the )?(.+?)(?: button)?$/i.exec(text)?.[1];
  const label = target?.replace(/^(?:"([^"]+)"|“([^”]+)”)$/, "$1$2");
  if (
    label &&
    /^(home|back|forward|search|settings|help|menu|more options|view|history|favorites|bookmarks|new tab|downloads|inbox|library|tools|zoom in|zoom out)$/i.test(
      label,
    )
  ) {
    return { kind: "click", label };
  }
  return null;
}

function literal(value: string): string {
  const text = redactSecrets(value)
    .slice(0, 6000)
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "");
  // Untrusted screen text stays literal, including links and embedded Markdown fences.
  const fence = String.fromCharCode(96).repeat(
    1 + Math.max(2, ...(text.match(/\x60+/g) ?? []).map((s) => s.length)),
  );
  return [fence, text, fence].join("\n");
}

/** The evidence a QuickHost command needs. `acting` is the input step after the first read. */
export function quickHostEvidencePurpose(command: Command, acting = false): HostEvidencePurpose {
  if (acting) return "effect_check";
  switch (command.kind) {
    case "window":
      return "title";
    case "text":
      return "visible_text";
    case "click":
      return "named_control";
    case "scroll":
      return "pane";
    case "launch":
      return "effect_check";
  }
}

/** Request metadata for `HostComputerRequestFrame.evidence`. Never put this in tool args. */
export function quickHostEvidence(
  command: Command,
  options: { acting?: boolean; remainingMs?: number } = {},
): HostEvidenceRequest {
  const purpose = quickHostEvidencePurpose(command, options.acting);
  const remaining =
    typeof options.remainingMs === "number" &&
    Number.isFinite(options.remainingMs) &&
    options.remainingMs >= 0
      ? { remainingMs: Math.floor(options.remainingMs) }
      : {};
  if (purpose === "title") return { purpose, required: [], attachment: false, ...remaining };
  // Every other claim still needs a full fresh observation.
  return {
    purpose,
    required: purpose === "visible_text" ? ["text"] : ["controls"],
    attachment: true,
    ...remaining,
  };
}

function clickTarget(label: string, row: Record<string, unknown>): Step {
  const scope = readHostScope(row);
  const found = resolveHostTarget(scope, label);
  const mark = found.ok ? found.mark : null;
  const raw = Array.isArray(row.marks) ? row.marks : [];
  if (
    !mark ||
    !Number.isSafeInteger(mark.id) ||
    mark.id < 1 ||
    mark.id > 120 ||
    raw.filter((other) => other?.id === mark.id).length !== 1 ||
    !/^(button|menuitem|tabitem|hyperlink|listitem|splitbutton|treeitem)$/i.test(mark.role ?? "")
  ) {
    const reason = found.ok ? "" : found.reason;
    if (reason === "disabled") {
      return reply("“" + label + "” is disabled right now. I left the screen unchanged.");
    }
    if (reason === "truncated") {
      return reply(
        "I couldn't read every control on screen to confirm one unique “" +
          label +
          "”. I left the screen unchanged.",
      );
    }
    const similar = reason === "missing" ? suggestHostTargets(scope, label) : [];
    return reply(
      "I couldn't identify one unique clickable control named “" +
        label +
        "”. I left the screen unchanged." +
        (similar.length ? "\n\nSimilar controls\n\n" + literal(similar.join("\n")) : ""),
    );
  }
  return host({ action: "click", mark: mark.id, element: mark.name });
}

/** A title read natively, with pixels deliberately omitted. Only valid for title-only queries. */
function semanticTitle(
  row: Record<string, unknown>,
  previousId: string,
  revision: number,
): { id: string; title: string } | null {
  const id = typeof row.observationId === "string" ? row.observationId : "";
  const title = typeof row.frontWindow === "string" ? row.frontWindow.trim() : "";
  if (
    !id.trim() ||
    !title ||
    row.ok !== true ||
    row.verified === false ||
    row.imageOmitted !== true ||
    row.pixelEvidence !== "omitted" ||
    !parseHostIdentity(row.identity) ||
    (row.taskRevision !== undefined && row.taskRevision !== revision) ||
    (row.inputIssued !== undefined && row.inputIssued !== false) ||
    row.interruption ||
    row.needsConfirmation ||
    hostResultInterruption(row) ||
    // Reuse every rejection rule of a finish probe; only the content requirement is waived.
    !finishProbeIsFresh(row, true, previousId)
  )
    return null;
  const mask = parseHostSources(row.sources)?.mask;
  if (mask && mask !== "complete" && mask !== "empty" && mask !== "skipped") return null;
  if (row.revalidated !== undefined && !parseHostRevalidation(row.revalidated)?.fresh) return null;
  if (row.effect !== undefined && parseHostEffect(row.effect)?.status !== "verified") return null;
  if (row.observation !== undefined) {
    const parsed = parseObservation(row.observation);
    if (
      !parsed.ok ||
      parsed.value.surface !== "host" ||
      parsed.value.observationId !== id ||
      parsed.value.sensitivity.level !== "none" ||
      parsed.value.window?.title?.trim() !== title
    )
      return null;
  }
  return { id, title };
}

/** One fresh view, at most one input, then a literal result. Dispatch stays in the normal tool loop. */
export class QuickHost {
  private step: Step;
  private observationId = "";

  constructor(
    private readonly command: Command,
    private readonly revision: number,
  ) {
    this.step =
      command.kind === "launch"
        ? host({ action: "launch", target: command.app })
        : host({ action: "screenshot" });
  }

  next(currentId: string, revision: number): Step {
    if (revision !== this.revision || currentId !== this.observationId) {
      this.step = reply("The screen or request changed. I stopped before taking another action.");
    }
    return this.step;
  }

  /** Evidence the pending desktop request needs, or null once only the reply is left. */
  evidencePurpose(): HostEvidencePurpose | null {
    if (this.step.name !== "HostComputer") return null;
    return quickHostEvidencePurpose(this.command, this.step.args.action !== "screenshot");
  }

  evidenceRequest(remainingMs?: number): HostEvidenceRequest | null {
    if (this.step.name !== "HostComputer") return null;
    return quickHostEvidence(this.command, {
      acting: this.step.args.action !== "screenshot",
      ...(remainingMs !== undefined ? { remainingMs } : {}),
    });
  }

  observe(raw: unknown, previousId: string, failed = false): void {
    if (this.step.name !== "HostComputer") return;
    const read = this.step.args.action === "screenshot";
    this.step = reply(read ? "I couldn't read a fresh view of this screen." : uncertain);
    if (failed || !raw || typeof raw !== "object" || previousId !== this.observationId) return;
    const row = raw as Record<string, unknown>;
    if (read && this.command.kind === "window" && row.pixelEvidence === "omitted") {
      const seen = semanticTitle(row, previousId, this.revision);
      if (seen) {
        this.observationId = seen.id;
        this.step = reply("Active window\n\n" + literal(seen.title));
        return;
      }
      // A deferred image on an otherwise full read may still pass the ordinary checks.
      if (row.identity !== undefined || row.revalidated !== undefined) return;
    }
    const parsed = parseObservation(row.observation);
    if (
      !parsed.ok ||
      parsed.value.surface !== "host" ||
      parsed.value.observationId !== row.observationId ||
      row.taskRevision !== this.revision ||
      parsed.value.sensitivity.level !== "none" ||
      row.interruption ||
      row.needsConfirmation ||
      hostResultInterruption(row) ||
      !finishProbeIsFresh(row, false, previousId)
    )
      return;
    this.observationId = parsed.value.observationId;
    const title = parsed.value.window?.title?.trim();
    if (!title || title !== String(row.frontWindow ?? "").trim()) return;
    const command = this.command;
    if (read) {
      if (row.inputIssued !== false) return;
      if (command.kind === "window") this.step = reply("Active window\n\n" + literal(title));
      if (command.kind === "text" && typeof row.screenText === "string" && row.screenText.trim()) {
        const text = row.screenText.replace(/\n\[more screen text; continuation [\d:]+\]$/, "");
        const partial =
          text !== row.screenText ||
          text.length > 6000 ||
          row.textCoverage === "partially_read" ||
          parsed.value.coverage.status === "partially_read";
        this.step = reply(
          (partial ? "Visible text (partial)" : "Visible text") + "\n\n" + literal(text),
        );
      }
      if (command.kind === "scroll") {
        const direction = hostScrollDirection(command.direction);
        this.step = direction
          ? host({ action: "scroll", direction })
          : reply("I can't scroll in that direction. I left the screen unchanged.");
      }
      if (command.kind === "click") this.step = clickTarget(command.label, row);
      return;
    }
    if (row.inputIssued !== true || row.verified !== true || row.unchanged) return;
    if (row.effect !== undefined && parseHostEffect(row.effect)?.status !== "verified") return;
    if (command.kind === "scroll") this.step = reply("Scrolled " + command.direction + ".");
    if (command.kind === "click") this.step = reply("Clicked “" + command.label + "”.");
    if (command.kind === "launch") {
      const name = title.split(" - ").at(-1)?.toLowerCase();
      if (name === command.app.toLowerCase()) this.step = reply(command.app + " is in front.");
    }
  }
}
