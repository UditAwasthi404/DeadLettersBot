import { Select } from "@radix-ui/themes";
import * as React from "react";
import type { ComposerChip } from "../components/ComposerTray.tsx";

export function agentAccent(name: string): string {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i += 1) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `hsl(${252 + (Math.abs(hash) % 16)} 46% 78%)`;
}

export function clerkPublishableKey(): string {
  const mock = import.meta.env.CLERK_MOCK ?? import.meta.env.VITE_CLERK_MOCK;
  if (mock === "1") return "";
  return (
    import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ||
    import.meta.env.CLERK_PUBLISHABLE_KEY ||
    ""
  ).trim();
}

export type AppSelectProps = {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: React.ChangeEventHandler<HTMLSelectElement>;
  children: React.ReactNode;
  className?: string;
  "aria-label"?: string;
  disabled?: boolean;
  required?: boolean;
  name?: string;
};

export function AppSelect({
  value,
  defaultValue,
  onChange,
  children,
  className,
  "aria-label": ariaLabel,
  disabled,
  required,
  name,
}: AppSelectProps) {
  const options = React.Children.toArray(children).filter(
    (child): child is React.ReactElement<React.OptionHTMLAttributes<HTMLOptionElement>> =>
      React.isValidElement(child) && child.type === "option",
  );
  // Radix Select.Item forbids value=""; map empty options to a sentinel and never
  // pass a controlled value that is missing from the item list (that blanks the UI).
  const emptyOptionValue = "__agentos_empty_option__";
  const placeholder = options.find((option) => option.props.value === "");
  const selectedValue = value == null ? undefined : String(value);
  const initialValue = defaultValue == null ? undefined : String(defaultValue);
  const itemValues = new Set(
    options.map((option, index) => {
      const raw = String(option.props.value ?? index);
      return raw === "" ? emptyOptionValue : raw;
    }),
  );
  const fallbackValue = itemValues.values().next().value as string | undefined;
  const resolve = (raw: string | undefined): string | undefined => {
    if (raw === undefined) return undefined;
    if (itemValues.size === 0) return undefined;
    const candidate = raw === "" ? emptyOptionValue : raw;
    if (itemValues.has(candidate)) return candidate;
    if (placeholder) return emptyOptionValue;
    return fallbackValue;
  };
  const resolvedValue = resolve(selectedValue);
  const resolvedDefault = resolve(initialValue);
  const controlled = value !== undefined;

  return (
    <Select.Root
      value={controlled ? resolvedValue : undefined}
      defaultValue={controlled ? undefined : resolvedDefault}
      onValueChange={(nextValue) => {
        const nextTarget = { value: nextValue === emptyOptionValue ? "" : nextValue };
        onChange?.({ target: nextTarget } as React.ChangeEvent<HTMLSelectElement>);
      }}
      disabled={disabled || itemValues.size === 0}
      required={required}
      name={name}
    >
      <Select.Trigger
        className={`app-select${className ? ` ${className}` : ""}`}
        aria-label={ariaLabel}
        placeholder={
          placeholder ? String(placeholder.props.children ?? "Choose an option") : undefined
        }
      />
      <Select.Content position="popper">
        {options.map((option, index) => {
          const rawValue = String(option.props.value ?? index);
          const optionValue = rawValue === "" ? emptyOptionValue : rawValue;
          return (
            <Select.Item key={optionValue} value={optionValue} disabled={option.props.disabled}>
              {option.props.children ??
                option.props.label ??
                (rawValue === "" ? "Default" : rawValue)}
            </Select.Item>
          );
        })}
      </Select.Content>
    </Select.Root>
  );
}

export type LocalPolicy = "never" | "always_confirm" | "always_allow";
export type PermissionLevel = 0 | 1 | 2 | 3;
export type AutoReviewRule = { actionPattern: string; mode: "require" | "always_allow" };

export function exactToolPattern(toolName: string): string {
  return `^${toolName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
}

export interface Bot {
  id: string;
  name: string;
  role: string;
  inferenceSettings?: { providerId?: string; model?: string };
  localMachineAccess?: LocalPolicy;
  hostMaster?: boolean;
  retainData?: boolean;
  approvalSettings?: { autoReviewRules: AutoReviewRule[]; defaultLevel: PermissionLevel };
}

export function isLocalPolicy(value: string | null | undefined): value is LocalPolicy {
  return value === "never" || value === "always_confirm" || value === "always_allow";
}
export interface MemoryEntry {
  id: string;
  scope: "agent" | "user" | "project";
  content: string;
  source: string;
  isUserAuthored: boolean;
  updatedAt: string;
  staleAfter: string | null;
}
export interface MemoryEvidenceEntry {
  id: string;
  turnId: string;
  createdAt: string;
}
export interface MemoryReviewSuggestion {
  id: string;
  memoryId: string;
  turnId: string;
  action: "update" | "delete";
  existingContent: string;
  currentContent: string | null;
  proposedContent: string | null;
  reason: string | null;
  createdAt: string;
}
export interface SkillItem {
  id: string;
  ownerBotId: string | null;
  name: string;
  description: string;
  version?: number;
  steps: Array<{
    instruction: string;
    approvalRequired?: boolean;
    onError?: "stop" | "retry" | "skip" | "notify_user" | "custom_prompt";
    maxAttempts?: number;
    customPrompt?: string;
  }>;
}
export interface SkillStepDraft {
  instruction: string;
  approvalRequired: boolean;
  onError: "stop" | "retry" | "skip" | "notify_user" | "custom_prompt";
  maxAttempts: number;
  customPrompt: string;
}
export interface RoutineItem {
  id: string;
  botId: string;
  skillId: string;
  name: string;
  enabled: boolean;
  trigger:
    | { type: "cron"; schedule?: string }
    | { type: "webhook" }
    | { type: "inter_bot_message"; senderBotId?: string }
    | { type: "file_change"; path?: string }
    | {
        type: "connector_event";
        service: "gmail" | "google-calendar";
        sender?: string;
        subject?: string;
        query?: string;
        calendarId?: string;
      };
  lastTriggeredAt: string | null;
  nextRunAt?: string | null;
  cronTimezone?: string | null;
  onError?: "notify_user" | "retry" | "pause";
}
export interface RoutineRunItem {
  id: string;
  triggeredAt: string;
  status: string;
  durationMs: number | null;
  inputSummary: string;
  outputSummary: string;
  errorMessage: string | null;
}

export function routineTriggerLabel(trigger: RoutineItem["trigger"], bots: Bot[]): string {
  if (trigger.type === "cron") return trigger.schedule ?? "Cron";
  if (trigger.type === "webhook") return "Webhook";
  if (trigger.type === "file_change") return `File change ${trigger.path ?? ""}`.trim();
  if (trigger.type === "connector_event")
    return trigger.service === "gmail"
      ? `Gmail event${trigger.sender ? ` from ${trigger.sender}` : ""}${trigger.subject ? ` · ${trigger.subject}` : ""}`
      : `Calendar event${trigger.subject ? ` · ${trigger.subject}` : ""}`;
  const senderName = trigger.senderBotId
    ? (bots.find((bot) => bot.id === trigger.senderBotId)?.name ?? "selected bot")
    : "any bot";
  return `Inter-bot message from ${senderName}`;
}

export function subagentToolLabels(allowedTools: string[]): string[] {
  const tools = new Set(allowedTools);
  return [
    tools.has("ReadFile") || tools.has("ListDirectory") ? "Workspace files" : "",
    [...tools].some((tool) => tool.startsWith("Browser")) ? "Browser" : "",
    tools.has("SearchWeb") || tools.has("FetchURL") ? "Web search" : "",
    tools.has("ConnectorCall") ? "Read-only connectors" : "",
  ].filter(Boolean);
}

export const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  mistral: "Mistral",
  ollama: "Ollama",
  local: "Local",
};

export function providerLabel(id: string): string {
  return PROVIDER_LABELS[id] ?? id.replace(/^\w/, (letter) => letter.toUpperCase());
}

const CONNECTOR_LABELS: Record<string, string> = {
  gmail: "Gmail",
  "google-calendar": "Google Calendar",
  "google-drive": "Google Drive",
  microsoft: "Microsoft",
  salesforce: "Salesforce",
};

export function connectorServiceLabel(service: string): string {
  return CONNECTOR_LABELS[service] ?? providerLabel(service);
}

export type ConnectorEventTrigger = Extract<RoutineItem["trigger"], { type: "connector_event" }>;

export function connectorEventTriggerFromDraft(input: {
  service: ConnectorEventTrigger["service"];
  sender: string;
  subject: string;
  query: string;
  calendarId: string;
}): ConnectorEventTrigger | null {
  const sender = input.sender.trim();
  const subject = input.subject.trim();
  const query = input.query.trim();
  const calendarId = input.calendarId.trim();
  if (input.service === "google-calendar") {
    if (!subject) return null;
    return {
      type: "connector_event",
      service: input.service,
      subject,
      ...(calendarId ? { calendarId } : {}),
    };
  }
  if (!sender && !subject && !query) return null;
  return {
    type: "connector_event",
    service: input.service,
    ...(sender ? { sender } : {}),
    ...(subject ? { subject } : {}),
    ...(query ? { query } : {}),
  };
}

export function cronFieldOk(field: string, min: number, max: number): boolean {
  return field.split(",").every((part) => {
    const [base, step] = part.split("/");
    if (step !== undefined && (!/^\d+$/.test(step) || Number(step) < 1)) return false;
    if (!base || base === "*") return true;
    const pieces = base.split("-");
    return (
      (pieces.length === 1 || pieces.length === 2) &&
      pieces.every((n) => /^\d+$/.test(n) && Number(n) >= min && Number(n) <= max)
    );
  });
}

export function gatewayHost(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return "Set a gateway";
  }
}

export function screenErrorMessage(raw: string): string {
  const message = raw.trim();
  if (!message) return "The remote display is unavailable right now.";
  const lower = message.toLowerCase();
  if (lower.includes("econnrefused") || lower.includes("fetch failed"))
    return "Can't reach the gateway. Make sure the local DeadLetterBot stack is running.";
  if (lower.includes("timed out") || lower.includes("timeout"))
    return "Timed out while waiting for the agent screen. The VM may still be starting.";
  if (lower.includes("unauthorized") || lower.includes("401"))
    return "Your session expired. Sign in again, then reopen the agent screen.";
  if (lower.includes("not found") || lower.includes("404"))
    return "This bot's VM screen isn't available yet. Try again in a moment.";
  if (lower.includes("closed") || lower.includes("disconnect"))
    return "The VM screen connection closed. Retry to reconnect.";
  return message;
}

export function isAccountEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function cronPreview(expression: string): string {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return "Use five fields: minute hour day month weekday.";
  const [minute, hour, day, month, weekday] = fields;
  if (
    !minute ||
    !hour ||
    !day ||
    !month ||
    !weekday ||
    !cronFieldOk(minute, 0, 59) ||
    !cronFieldOk(hour, 0, 23) ||
    !cronFieldOk(day, 1, 31) ||
    !cronFieldOk(month, 1, 12) ||
    !cronFieldOk(weekday, 0, 7)
  )
    return "That expression is not a five-field cron schedule.";
  if (
    minute === "0" &&
    hour &&
    /^\d+$/.test(hour) &&
    day === "*" &&
    month === "*" &&
    weekday === "*"
  )
    return `Daily at ${hour.padStart(2, "0")}:00.`;
  return "Five-field cron schedule.";
}

export const CONNECTOR_CARDS = [
  { id: "gmail", label: "Gmail", oauth: "gmail" },
  { id: "google-calendar", label: "Google Calendar", oauth: "google-calendar" },
  { id: "google-drive", label: "Google Drive", oauth: "google-drive" },
  { id: "onedrive", label: "OneDrive", oauth: "microsoft" },
  { id: "outlook-mail", label: "Outlook Mail", oauth: "microsoft" },
  { id: "outlook-calendar", label: "Outlook Calendar", oauth: "microsoft" },
  { id: "teams", label: "Teams", oauth: "microsoft" },
  { id: "sharepoint", label: "SharePoint", oauth: "microsoft" },
  { id: "salesforce", label: "Salesforce", oauth: "salesforce" },
] as const;
export interface ConnectorItem {
  service: string;
  scopes: string[];
  expiresAt: string | null;
  connectedAt: string;
}
export interface McpServerItem {
  id: string;
  name: string;
  url: string;
  cachedTools: Array<{ name: string }>;
  lastHealth: string;
  lastError: string | null;
  lastCheckedAt: string | null;
}
export type WebhookEventName = "turn.settled" | "routine.completed" | "approval.required";
export interface WebhookSubscriptionItem {
  id: string;
  url: string;
  events: WebhookEventName[];
  createdAt: string;
}
export interface WebhookDeliveryItem {
  id: string;
  subscriptionId: string;
  event: WebhookEventName;
  status: string;
  attemptCount: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
}
export interface SubagentItem {
  id: string;
  parentBotId: string;
  taskDescription: string;
  allowedTools: string[];
  status: "queued" | "running" | "completed" | "error" | "cancelled" | "stalled";
  result: string | null;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number } | null;
  stallCount: number;
  lastProgressAt: string | null;
  stallEvents: Array<{ at: string; reason: string }>;
  steeringEvents: Array<{ at: string; message: string }>;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}
export interface ChatItem {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  runId?: string;
  agentId?: string;
  toolName?: string;
  approval?: { actionId: string; permissionLevel: number };
  /** Base64 JPEG from the computer action, already size-capped by the runner. */
  thumbnail?: string;
  modality?: "text" | "screenshot";
  endTurn?: boolean;
  createdAt?: string;
  nonce?: string;
  durationMs?: number;
  file?: {
    name: string;
    path: string;
    sizeBytes: number;
    mimeType: string;
    attachmentId: string;
  };
}

export type ConversationCacheEntry = { items: ChatItem[]; scrollTop: number };
export interface ConfirmationDialogState {
  title: string;
  description: string;
  confirmLabel: string;
  destructive: boolean;
}
export type PendingAttachment = ComposerChip;

export interface Frame {
  type: string;
  agentId?: string;
  runId?: string;
  reason?: string;
  delta?: string;
  content?: string;
  endTurn?: boolean;
  toolName?: string;
  params?: unknown;
  result?: unknown;
  actionId?: string;
  actionDescription?: string;
  permissionLevel?: number;
  code?: string;
  message?: string;
  step?: number;
  stepBudget?: number;
  label?: string;
  plan?: string;
  checklist?: Array<{ title: string; state: string }>;
  thumbnail?: string;
  modality?: string;
  timings?: unknown;
  applied?: string;
  transcript?: string;
}
