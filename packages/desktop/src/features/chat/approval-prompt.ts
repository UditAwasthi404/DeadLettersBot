export type ApprovalDecision = "allow_once" | "deny" | "always_allow";

export type ApprovalToolCall = { toolName: string; params: unknown };

export type ApprovalPrompt = {
  /** Short sentence naming what the agent wants to do. */
  title: string;
  /** Command or arguments to review. */
  detail: string;
  /** Where the action happens. */
  scope: string;
};

type ApprovalItem = {
  content: string;
  runId?: string;
  approval?: { actionId: string; permissionLevel: number; prompt?: ApprovalPrompt };
};

const MAX_DETAIL = 20_000;
/** Gateway action ids are UUIDs, so this cannot collide with one. */
export const HANDOFF_APPROVAL_ID = "handoff";

const TOOL_LABELS: Record<string, string> = {
  HostComputer: "On this computer",
  RunShell: "Shell",
  RequestLocalExec: "On this computer",
  ConnectorCall: "Connected app",
  MCPCall: "MCP server",
  CallDynamicTool: "MCP server",
};

const HOST_TITLES: Record<string, string> = {
  run: "Run a command on this computer",
  click: "Click on this computer",
  double_click: "Double-click on this computer",
  right_click: "Right-click on this computer",
  drag: "Drag on this computer",
  type: "Type on this computer",
  key: "Press keys on this computer",
  launch: "Open an app on this computer",
  focus: "Switch windows on this computer",
  batch: "Take several steps on this computer",
};

function spaced(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ");
}

function clip(text: string): string {
  return text.length > MAX_DETAIL
    ? `${text.slice(0, MAX_DETAIL)}\n… ${text.length - MAX_DETAIL} more characters not shown`
    : text;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pretty(value: unknown): string {
  const row = record(value);
  if (row && Object.keys(row).length === 0) return "";
  if (value === undefined || value === null) return "";
  try {
    return clip(JSON.stringify(value, null, 2) ?? "");
  } catch {
    return "";
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Shows the main value first and keeps every other argument beside it. */
function withRest(value: string, params: Record<string, unknown>, shown: string[]): string {
  const rest = Object.fromEntries(Object.entries(params).filter(([key]) => !shown.includes(key)));
  const extra = pretty(rest);
  return clip(extra ? `${value}\n\n${extra}` : value);
}

/**
 * The gateway shortens commands in its approval text, so the full command
 * comes from the tool call that started just before it.
 */
export function describeApproval(description: string, call?: ApprovalToolCall): ApprovalPrompt {
  const raw = description.trim() || "This action needs your approval.";
  const match = /^([A-Za-z][\w.-]*): ([\s\S]*)$/.exec(raw);
  const tool = match?.[1] ?? "";
  const known =
    tool && (tool === call?.toolName || tool in TOOL_LABELS || /^[A-Z][a-z]+[A-Z]/.test(tool));
  if (!match || !known) {
    return {
      title: raw,
      detail: "",
      scope: raw.startsWith("Skill checkpoint") ? "Skill" : "",
    };
  }
  const summary = (match[2] ?? "").trim();
  const scope = TOOL_LABELS[tool] ?? spaced(tool);
  const params = call?.toolName === tool ? record(call.params) : null;

  if (tool === "HostComputer") {
    const action = text(params?.action) || (Array.isArray(params?.actions) ? "batch" : "");
    const hostTitle = Object.prototype.hasOwnProperty.call(HOST_TITLES, action)
      ? HOST_TITLES[action]
      : undefined;
    const title = hostTitle ?? (summary || "Act on this computer");
    let detail = "";
    if (params) {
      const field = action === "run" ? "command" : action === "type" ? "text" : "";
      const value = field ? text(params[field]) : "";
      if (value) detail = withRest(value, params, ["action", field]);
      else {
        const { action: _action, ...rest } = params;
        detail = pretty(hostTitle ? rest : params);
      }
    } else if (summary !== title) detail = summary;
    return { title, detail: clip(detail), scope };
  }
  if (tool === "RunShell" || tool === "RequestLocalExec") {
    const command = text(params?.command);
    return {
      title: tool === "RunShell" ? "Run a shell command" : "Run a command on this computer",
      detail:
        command && params
          ? withRest(command, params, ["command"])
          : tool === "RunShell"
            ? clip(summary)
            : pretty(params),
      scope,
    };
  }
  if (tool === "ConnectorCall" || tool === "MCPCall" || tool === "CallDynamicTool") {
    const named =
      tool === "ConnectorCall"
        ? { drop: ["service", "action"], body: "params" }
        : { drop: ["serverId", "toolName"], body: tool === "MCPCall" ? "arguments" : "args" };
    const rest = Object.fromEntries(
      Object.entries(params ?? {}).filter(([key]) => !named.drop.includes(key)),
    );
    const keys = Object.keys(rest);
    return {
      title: `Use ${summary}`,
      detail: pretty(keys.length === 1 && keys[0] === named.body ? rest[named.body] : rest),
      scope,
    };
  }
  return {
    title: summary && summary !== tool ? summary : `Use ${spaced(tool)}`,
    detail: pretty(params),
    scope,
  };
}

/**
 * The gateway reports its strictest permission tier as a handoff, and returning
 * control runs the action. For tools that do not use the agent's screen, ask
 * for approval instead. Returns the approval text, or null for a real handoff.
 */
export function handoffApproval(reason: string | undefined, call?: ApprovalToolCall) {
  const tool = /^Secure handoff required before ([\w.-]+)$/.exec(reason?.trim() ?? "")?.[1];
  if (!tool || tool === "SecureHandoff" || tool === "Computer" || tool.startsWith("Browser"))
    return null;
  const params = call?.toolName === tool ? record(call.params) : null;
  let detail = tool;
  if (tool === "ConnectorCall")
    detail = `${text(params?.service) || "service"}.${text(params?.action) || "action"}`;
  else if (tool === "MCPCall" || tool === "CallDynamicTool")
    detail = text(params?.toolName) || "an MCP tool";
  else if (tool === "HostComputer" && !params) detail = "Act on this computer";
  else if (tool === "RunShell") detail = text(params?.command) || "Run a shell command";
  const description = `${tool}: ${detail}`;
  const prompt = describeApproval(description, call);
  return {
    description,
    prompt: {
      ...prompt,
      scope: prompt.scope ? `${prompt.scope} · Sensitive action` : "Sensitive action",
    },
  };
}

export function promptFor(item: ApprovalItem): ApprovalPrompt {
  return item.approval?.prompt ?? describeApproval(item.content);
}

export function decisionLabel(decision: string | undefined): string {
  if (decision === "allow_once") return "Allowed";
  if (decision === "always_allow") return "Always allowed";
  if (decision === "deny") return "Denied";
  return "Closed without a decision";
}

/** Close pending approvals that match. Returns the same array when none do. */
export function closeApprovals<T extends ApprovalItem>(
  items: T[],
  match: { runId?: string; actionId?: string },
  decision?: string,
): T[] {
  const hit = (item: T) =>
    Boolean(item.approval) &&
    (!match.runId || item.runId === match.runId) &&
    (!match.actionId || item.approval?.actionId === match.actionId);
  if (!items.some(hit)) return items;
  return items.map((item) =>
    hit(item)
      ? {
          ...item,
          approval: undefined,
          content: `${item.content}\nDecision: ${decisionLabel(decision)}`,
        }
      : item,
  );
}
