import {
  AlertDialog,
  Badge,
  Button,
  Dialog,
  DropdownMenu,
  Popover,
  Select,
  Tabs,
  TextArea,
  TextField,
} from "@radix-ui/themes";
import * as React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ClerkBridge } from "./ClerkBoundary.tsx";
import { ConnectorBrandIcon } from "./ConnectorBrandIcon.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { UpdateBanner } from "./UpdateBanner.tsx";
import { orderByIds, parseAgentOrder } from "./agent-order.ts";
import { appendAssistantDelta } from "./append-assistant-delta.ts";
import { chatTitleFromPrompt, messageSearchText, searchSnippet } from "./chat-title.ts";
import { activityLabel, deduplicateTranscriptItems } from "./chat-transcript.ts";
import { CommandPalette } from "./command-palette.tsx";
import { AgentAvatar } from "./components/AgentAvatar.tsx";
import {
  type AgentPointer,
  AgentScreen,
  type DesktopApp,
  type ScreenPhase,
  type ScreenPresentation,
} from "./components/AgentScreen.tsx";
import { AppButton } from "./components/AppButton.tsx";
import { ArtifactPanel } from "./components/ArtifactPanel.tsx";
import { AuthShell } from "./components/AuthShell.tsx";
import { ComposerSuggest } from "./components/ComposerSuggest.tsx";
import { type ComposerChip, ComposerTray } from "./components/ComposerTray.tsx";
import { DuoSidebar, type DuoSidebarConversation } from "./components/DuoSidebar.tsx";
import { EmptyState } from "./components/EmptyState.tsx";
import { GlassAppearance } from "./components/GlassAppearance.tsx";
import { SizeSettings } from "./components/SizeSettings.tsx";
import { applySizeSettings, readSizeSettings } from "./design/size-settings.ts";
import { mirrorAppearanceToCompanion } from "./design/companion-mirror.ts";
import { HostControlCard } from "./components/HostControlCard.tsx";
import { InspectorRunCard } from "./components/InspectorRunCard.tsx";
import { LibraryFiles } from "./components/LibraryFiles.tsx";
import { Onboarding } from "./components/Onboarding.tsx";
import { PanelHeader } from "./components/PanelHeader.tsx";
import { PersonalizationPickers } from "./components/PersonalizationPickers.tsx";
import type { PlanStep } from "./components/PlanChecklist.tsx";
import { RunPerfPanel } from "./components/RunPerfPanel.tsx";
import { Skeleton } from "./components/Skeleton.tsx";
import { ThemeToggle } from "./components/ThemeToggle.tsx";
import { OfflineBanner, TurnErrorCard } from "./components/ThreadStatus.tsx";
import type { TimelineEvent } from "./components/Timeline.tsx";
import { ToastStack } from "./components/Toast.tsx";
import { TranscriptView } from "./components/TranscriptView.tsx";
import { Welcome } from "./components/Welcome.tsx";
import {
  attachmentRejectReason,
  classifyPaste,
  composeOutgoingPrompt,
  composerBoxHeight,
  draftStorageKey,
  hostFromUrl,
  lineCount,
  pastedTextLabel,
  visibleOutgoingText,
} from "./composer-paste.ts";
import {
  type ComposerSuggestion,
  type ComposerSurface,
  activeToken,
  applyToken,
  filterMentions,
  filterSlash,
  withComposerMode,
} from "./composer-suggest.ts";
import type { ConversationListItem } from "./conversation-buckets.ts";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bookmark,
  Bot as BotIcon,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Computer,
  FileText,
  GitFork,
  Globe,
  Link2,
  ListChecks,
  LoaderCircle,
  MessageSquare,
  Mic,
  MoreHorizontal,
  PanelRight,
  Pin,
  Plug,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Square,
  Trash2,
  Webhook,
  X,
} from "./design/icons/index.ts";
import { type ChatFileArtifact, isFileWriteTool, parseChatFileArtifact } from "./file-artifact.ts";
import { historyPath, mergeSearchText } from "./history-query.ts";
import { type HostFix, hostControlStatus } from "./host-status.ts";
import type { HostLogUi, HostUiState } from "./host-ui.ts";
import { t } from "./i18n/index.ts";
import {
  type InspectorPreference,
  formatRunClock,
  hideInspector,
  inspectorIsOpen,
  lastUserText,
  parseInspectorPreference,
  routineNameFromPrompt,
  showInspector,
  stepsSinceLastUser,
} from "./inspector-mode.ts";
import type { PetSettings } from "./pet/types.ts";
import { DEFAULT_PET_SETTINGS } from "./pet/types.ts";
import { RawVncSession } from "./rfb.ts";
import {
  type ClientRunRecord,
  RUN_HISTORY_KEY,
  createRunRecorder,
  readStoredRuns,
} from "./run-timing.ts";
import { ThemeController, useThemeMode } from "./theme.tsx";
import { WindowTitlebar } from "./titlebar.tsx";
import { startVoiceSteerController } from "./voice-steer.ts";
import "@radix-ui/themes/styles.css";
import "./style.css";
import "./design/tokens.css";
import "./design/glass.css";
import "./design/personalization.css";
import "./design/themes.css";
import "./design/liquid-glass.css";
import "./design/ultron.css";
import "./shell.css";
import "./design/window-chrome.css";
import "./components.css";
import "./grok.css";
import "./duo.css";
import "./sidebar.css";
import "./design/spotify.css";
import "./design/google.css";
import "./design/window-clear.css";
import "./design/run-perf.css";
import "./design/live-steps.css";
import "./design/composer-paste.css";
import "./design/message-thread.css";
import "./design/artifact-panel.css";
import "./design/inspector-run.css";
import "./design/sidebar-rows.css";
import "./design/composer-send.css";
import "./design/onboarding.css";
import "./pet/pet-settings.css";
import "./design/size-settings.css";
import "./design/monochrome-tokens.css";

function agentAccent(name: string): string {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i += 1) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `hsl(${252 + (Math.abs(hash) % 16)} 46% 78%)`;
}

const ClerkBoundary = React.lazy(() =>
  import("./ClerkBoundary.tsx").then((module) => ({ default: module.ClerkBoundary })),
);
const ClerkAuthScreen = React.lazy(() => import("./ClerkAuthScreen.tsx"));

function clerkPublishableKey(): string {
  const mock = import.meta.env.CLERK_MOCK ?? import.meta.env.VITE_CLERK_MOCK;
  if (mock === "1") return "";
  return (
    import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ||
    import.meta.env.CLERK_PUBLISHABLE_KEY ||
    ""
  ).trim();
}

type AppSelectProps = {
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

function AppSelect({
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

type LocalPolicy = "never" | "always_confirm" | "always_allow";
type PermissionLevel = 0 | 1 | 2 | 3;
type AutoReviewRule = { actionPattern: string; mode: "require" | "always_allow" };

function exactToolPattern(toolName: string): string {
  return `^${toolName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
}

interface Bot {
  id: string;
  name: string;
  role: string;
  inferenceSettings?: { providerId?: string; model?: string };
  localMachineAccess?: LocalPolicy;
  hostMaster?: boolean;
  retainData?: boolean;
  approvalSettings?: { autoReviewRules: AutoReviewRule[]; defaultLevel: PermissionLevel };
}

function isLocalPolicy(value: string | null | undefined): value is LocalPolicy {
  return value === "never" || value === "always_confirm" || value === "always_allow";
}
interface MemoryEntry {
  id: string;
  scope: "agent" | "user" | "project";
  content: string;
  source: string;
  isUserAuthored: boolean;
  updatedAt: string;
  staleAfter: string | null;
}
interface MemoryEvidenceEntry {
  id: string;
  turnId: string;
  createdAt: string;
}
interface MemoryReviewSuggestion {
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
interface SkillItem {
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
interface SkillStepDraft {
  instruction: string;
  approvalRequired: boolean;
  onError: "stop" | "retry" | "skip" | "notify_user" | "custom_prompt";
  maxAttempts: number;
  customPrompt: string;
}
interface RoutineItem {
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
interface RoutineRunItem {
  id: string;
  triggeredAt: string;
  status: string;
  durationMs: number | null;
  inputSummary: string;
  outputSummary: string;
  errorMessage: string | null;
}

function routineTriggerLabel(trigger: RoutineItem["trigger"], bots: Bot[]): string {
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

function subagentToolLabels(allowedTools: string[]): string[] {
  const tools = new Set(allowedTools);
  return [
    tools.has("ReadFile") || tools.has("ListDirectory") ? "Workspace files" : "",
    [...tools].some((tool) => tool.startsWith("Browser")) ? "Browser" : "",
    tools.has("SearchWeb") || tools.has("FetchURL") ? "Web search" : "",
    tools.has("ConnectorCall") ? "Read-only connectors" : "",
  ].filter(Boolean);
}

const PROVIDER_LABELS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  mistral: "Mistral",
  ollama: "Ollama",
  local: "Local",
};

function providerLabel(id: string): string {
  return PROVIDER_LABELS[id] ?? id.replace(/^\w/, (letter) => letter.toUpperCase());
}

const CONNECTOR_LABELS: Record<string, string> = {
  gmail: "Gmail",
  "google-calendar": "Google Calendar",
  "google-drive": "Google Drive",
  microsoft: "Microsoft",
  salesforce: "Salesforce",
};

function connectorServiceLabel(service: string): string {
  return CONNECTOR_LABELS[service] ?? providerLabel(service);
}

type ConnectorEventTrigger = Extract<RoutineItem["trigger"], { type: "connector_event" }>;

function connectorEventTriggerFromDraft(input: {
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

function cronFieldOk(field: string, min: number, max: number): boolean {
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

function gatewayHost(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return "Set a gateway";
  }
}

function screenErrorMessage(raw: string): string {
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

function isAccountEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function cronPreview(expression: string): string {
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

const CONNECTOR_CARDS = [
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
interface ConnectorItem {
  service: string;
  scopes: string[];
  expiresAt: string | null;
  connectedAt: string;
}
interface McpServerItem {
  id: string;
  name: string;
  url: string;
  cachedTools: Array<{ name: string }>;
  lastHealth: string;
  lastError: string | null;
  lastCheckedAt: string | null;
}
type WebhookEventName = "turn.settled" | "routine.completed" | "approval.required";
interface WebhookSubscriptionItem {
  id: string;
  url: string;
  events: WebhookEventName[];
  createdAt: string;
}
interface WebhookDeliveryItem {
  id: string;
  subscriptionId: string;
  event: WebhookEventName;
  status: string;
  attemptCount: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
}
interface SubagentItem {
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
interface ChatItem {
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

type ConversationCacheEntry = { items: ChatItem[]; scrollTop: number };
interface ConfirmationDialogState {
  title: string;
  description: string;
  confirmLabel: string;
  destructive: boolean;
}
type PendingAttachment = ComposerChip;

interface Frame {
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

function App({ clerk }: { clerk?: ClerkBridge } = {}) {
  const theme = useThemeMode();
  const [commandOpen, setCommandOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("agentos:sidebar-duo") === "1";
    } catch {
      return false;
    }
  });
  const [leftWidth, setLeftWidth] = useState(() => {
    try {
      const raw = Number(localStorage.getItem("agentos:left-w"));
      return Number.isFinite(raw) && raw >= 72 && raw <= 420 ? raw : 280;
    } catch {
      return 280;
    }
  });
  const [rightWidth, setRightWidth] = useState(() => {
    try {
      const raw = Number(localStorage.getItem("agentos:right-w"));
      return Number.isFinite(raw) && raw >= 320 && raw <= 440 ? raw : 360;
    } catch {
      return 360;
    }
  });
  const [inspectorPreference, setInspectorPreference] = useState<InspectorPreference>(() => {
    try {
      return parseInspectorPreference(localStorage.getItem("agentos:inspector"));
    } catch {
      return "auto";
    }
  });
  const [inspectorDismissed, setInspectorDismissed] = useState(false);
  const [panelResizing, setPanelResizing] = useState(false);
  const [rightTab, setRightTab] = useState<"activity" | "library">("activity");
  const [libraryFilter, setLibraryFilter] = useState<"all" | "pages" | "media" | "files">("all");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryExpanded, setLibraryExpanded] = useState(false);
  const [openArtifact, setOpenArtifact] = useState<ChatFileArtifact | null>(null);
  const [suggestionsHidden, setSuggestionsHidden] = useState(false);
  const [composerMultiline, setComposerMultiline] = useState(false);
  const [mainScrolled, setMainScrolled] = useState(false);
  const shortcutActionsRef = useRef<Record<string, () => void>>({});
  useEffect(() => {
    try {
      localStorage.setItem("agentos:sidebar-duo", sidebarCollapsed ? "1" : "0");
      localStorage.setItem("agentos:left-w", String(leftWidth));
      localStorage.setItem("agentos:right-w", String(rightWidth));
    } catch {}
  }, [sidebarCollapsed, leftWidth, rightWidth]);
  useEffect(() => {
    try {
      localStorage.setItem("agentos:inspector", inspectorPreference);
    } catch {
      // Ignore private-mode storage failures.
    }
  }, [inspectorPreference]);
  const [petOpen, setPetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hostState, setHostState] = useState<HostUiState | null>(null);
  const [hostLog, setHostLog] = useState<HostLogUi[]>([]);
  const [botDraftMaster, setBotDraftMaster] = useState(false);
  const [petSettings, setPetSettings] = useState<PetSettings>(DEFAULT_PET_SETTINGS);
  const [petShortcutDraft, setPetShortcutDraft] = useState(DEFAULT_PET_SETTINGS.shortcut);
  const [pointShortcutDraft, setPointShortcutDraft] = useState(
    DEFAULT_PET_SETTINGS.pointAndChatShortcut,
  );
  useEffect(() => {
    let active = true;
    void window.agentOS.pet.getSettings().then((settings) => {
      if (!active) return;
      setPetSettings(settings);
      setPetShortcutDraft(settings.shortcut);
      setPointShortcutDraft(
        settings.pointAndChatShortcut || DEFAULT_PET_SETTINGS.pointAndChatShortcut,
      );
    });
    const stopSettings = window.agentOS.pet.onSettings((settings) => {
      setPetSettings(settings);
      setPetShortcutDraft(settings.shortcut);
      setPointShortcutDraft(
        settings.pointAndChatShortcut || DEFAULT_PET_SETTINGS.pointAndChatShortcut,
      );
    });
    const stopOpen = window.agentOS.pet.onOpenSettings(() => showWorkspace("pet"));
    const stopTask = window.agentOS.pet.onFocusTask(({ agentId, runId }) => {
      if (agentId) setBotId(agentId);
      if (runId) setActiveRun(runId);
      showWorkspace("chat");
    });
    return () => {
      active = false;
      stopSettings();
      stopOpen();
      stopTask();
    };
  }, []);

  useEffect(() => {
    let active = true;
    void window.agentOS.host.getState().then((next) => {
      if (active) setHostState(next);
    });
    void window.agentOS.host.getLog().then((entries) => {
      if (active) setHostLog(entries);
    });
    const stopStatus = window.agentOS.host.onStatus((next) => setHostState(next));
    const stopLog = window.agentOS.host.onLog((entries) => setHostLog(entries));
    return () => {
      active = false;
      stopStatus();
      stopLog();
    };
  }, []);
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 800) setSidebarCollapsed(true);
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:8787");
  const [token, setToken] = useState("");
  const [status, setStatus] = useState("disconnected");
  const [bots, setBots] = useState<Bot[]>([]);
  const masterBotId = bots.find((bot) => bot.hostMaster)?.id ?? "";
  useEffect(() => {
    if (!masterBotId && bots.length === 0) return;
    void window.agentOS.host
      .setMaster(masterBotId || null)
      .then(setHostState)
      .catch(() => undefined);
  }, [masterBotId, bots.length]);
  const [botId, setBotId] = useState(() => {
    try {
      return localStorage.getItem("agentos:last-bot-id") ?? "";
    } catch {
      return "";
    }
  });
  const botIdRef = useRef(botId);
  botIdRef.current = botId;
  const botsRef = useRef(bots);
  botsRef.current = bots;
  const selectBotRef = useRef<(id: string) => void>(() => {});
  const [conversationId, setConversationId] = useState(() => {
    try {
      return localStorage.getItem("agentos:last-conversation-id") ?? "";
    } catch {
      return "";
    }
  });
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const conversationCacheRef = useRef<Map<string, ConversationCacheEntry>>(new Map());
  useEffect(() => {
    void window.agentOS.pet.setContext(botId);
  }, [botId]);
  useEffect(() => {
    try {
      if (botId) localStorage.setItem("agentos:last-bot-id", botId);
      if (conversationId) localStorage.setItem("agentos:last-conversation-id", conversationId);
    } catch {
      /* ignore */
    }
  }, [botId, conversationId]);
  const [items, setItems] = useState<ChatItem[]>([]);
  const chatFiles = useMemo(() => {
    const seen = new Set<string>();
    const files: ChatFileArtifact[] = [];
    for (const item of items) {
      if (!item.file || seen.has(item.file.attachmentId)) continue;
      seen.add(item.file.attachmentId);
      files.push(item.file);
    }
    return files;
  }, [items]);
  useEffect(() => {
    setOpenArtifact(null);
  }, [conversationId]);
  const [draft, setDraft] = useState("");
  const [caret, setCaret] = useState(0);
  const [composerSurface, setComposerSurface] = useState<ComposerSurface>("chat");
  const surfaceTouched = useRef(false);
  useEffect(() => {
    if (surfaceTouched.current) return;
    const bot = bots.find((item) => item.id === botId);
    if (bot?.hostMaster && hostState?.optedIn) setComposerSurface("host");
  }, [bots, botId, hostState?.optedIn]);
  const [suggestIndex, setSuggestIndex] = useState(0);
  const [listening, setListening] = useState(false);
  const [voiceInterim, setVoiceInterim] = useState("");
  const [voiceLevels, setVoiceLevels] = useState([0, 0, 0, 0, 0]);
  const [activeRun, setActiveRun] = useState("");
  const [turnDurationMs, setTurnDurationMs] = useState<number | undefined>(undefined);
  const [turnStopped, setTurnStopped] = useState(false);
  const [turnError, setTurnError] = useState("");
  const runStartedAt = useRef(0);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationDialogState | null>(null);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryEntries, setMemoryEntries] = useState<MemoryEntry[]>([]);
  const [memoryReviewSuggestions, setMemoryReviewSuggestions] = useState<MemoryReviewSuggestion[]>(
    [],
  );
  const [memoryEditTarget, setMemoryEditTarget] = useState<MemoryEntry | null>(null);
  const [memoryEditDraft, setMemoryEditDraft] = useState("");
  const [memoryEvidence, setMemoryEvidence] = useState<Record<string, MemoryEvidenceEntry[]>>({});
  const [automationOpen, setAutomationOpen] = useState(false);
  const [skillItems, setSkillItems] = useState<SkillItem[]>([]);
  const [skillCreateOpen, setSkillCreateOpen] = useState(false);
  const [skillCreateDescription, setSkillCreateDescription] = useState("");
  const [skillManualName, setSkillManualName] = useState("");
  const [skillManualInstructions, setSkillManualInstructions] = useState("");
  const [skillDrafting, setSkillDrafting] = useState(false);
  const [editingSkillId, setEditingSkillId] = useState("");
  const [skillDraftName, setSkillDraftName] = useState("");
  const [skillDraftDescription, setSkillDraftDescription] = useState("");
  const [skillDraftSteps, setSkillDraftSteps] = useState<SkillStepDraft[]>([]);
  const [routineItems, setRoutineItems] = useState<RoutineItem[]>([]);
  const [routineCreateOpen, setRoutineCreateOpen] = useState(false);
  const [routineCreateType, setRoutineCreateType] = useState<
    "cron" | "webhook" | "inter_bot_message" | "file_change"
  >("cron");
  const [routineCreateName, setRoutineCreateName] = useState("");
  const [routineCreateSkillId, setRoutineCreateSkillId] = useState("");
  const [routineCreateSchedule, setRoutineCreateSchedule] = useState("0 9 * * *");
  const [routineCreateFilePath, setRoutineCreateFilePath] = useState("/home/agent");
  const [routineCreateSenderBotId, setRoutineCreateSenderBotId] = useState("");
  const [routineHistory, setRoutineHistory] = useState<Record<string, RoutineRunItem[]>>({});
  const [editingRoutineId, setEditingRoutineId] = useState("");
  const [routineDraftName, setRoutineDraftName] = useState("");
  const [routineDraftBotId, setRoutineDraftBotId] = useState("");
  const [routineDraftSkillId, setRoutineDraftSkillId] = useState("");
  const [routineDraftSchedule, setRoutineDraftSchedule] = useState("");
  const [routineDraftSenderBotId, setRoutineDraftSenderBotId] = useState("");
  const [routineDraftPath, setRoutineDraftPath] = useState("/home/agent");
  const [routineDraftConnectorService, setRoutineDraftConnectorService] = useState<
    "gmail" | "google-calendar"
  >("gmail");
  const [routineDraftConnectorSender, setRoutineDraftConnectorSender] = useState("");
  const [routineDraftConnectorSubject, setRoutineDraftConnectorSubject] = useState("");
  const [routineDraftConnectorQuery, setRoutineDraftConnectorQuery] = useState("");
  const [routineDraftCalendarId, setRoutineDraftCalendarId] = useState("primary");
  const [newConnectorRoutineOpen, setNewConnectorRoutineOpen] = useState(false);
  const [routineDraftOnError, setRoutineDraftOnError] = useState<"notify_user" | "retry" | "pause">(
    "pause",
  );
  const [recording, setRecording] = useState(false);
  const [taughtDraft, setTaughtDraft] = useState<{
    name: string;
    description: string;
    steps: Array<SkillStepDraft & { id: string }>;
  } | null>(null);
  const [skillTests, setSkillTests] = useState<Record<string, { runId: string; status: string }>>(
    {},
  );
  const [routineWebhookSetup, setRoutineWebhookSetup] = useState<{
    url: string;
    secret: string;
  } | null>(null);
  const [connectorOpen, setConnectorOpen] = useState(false);
  const [webhookOpen, setWebhookOpen] = useState(false);
  const [subagentOpen, setSubagentOpen] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookEvents, setWebhookEvents] = useState<WebhookEventName[]>(["turn.settled"]);
  const [webhookSubscriptions, setWebhookSubscriptions] = useState<WebhookSubscriptionItem[]>([]);
  const [webhookDeliveries, setWebhookDeliveries] = useState<WebhookDeliveryItem[]>([]);
  const [subagentItems, setSubagentItems] = useState<SubagentItem[]>([]);
  const [subagentSteering, setSubagentSteering] = useState<Record<string, string>>({});
  const [newWebhookSecret, setNewWebhookSecret] = useState("");
  const [inferenceProviders, setInferenceProviders] = useState<string[]>([]);
  const [inferenceProviderId, setInferenceProviderId] = useState("");
  const [inferenceModel, setInferenceModel] = useState("");
  const [retainData, setRetainData] = useState(true);
  const [updateReady, setUpdateReady] = useState(false);
  const [skillDragIndex, setSkillDragIndex] = useState<number | null>(null);
  const [connectorItems, setConnectorItems] = useState<ConnectorItem[]>([]);
  const [mcpItems, setMcpItems] = useState<McpServerItem[]>([]);
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpApiKey, setMcpApiKey] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [screenCanvas, setScreenCanvas] = useState<HTMLCanvasElement | null>(null);
  const [screenStatus, setScreenStatus] = useState("");
  const [screenPhase, setScreenPhase] = useState<ScreenPhase>("connecting");
  const [screenError, setScreenError] = useState("");
  const [screenAttempt, setScreenAttempt] = useState(0);
  const screenSessionRef = useRef<RawVncSession | null>(null);
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [sendingPrompt, setSendingPrompt] = useState(false);
  const [localOpen, setLocalOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [approvalRules, setApprovalRules] = useState<AutoReviewRule[]>([]);
  const [approvalDefaultLevel, setApprovalDefaultLevel] = useState<PermissionLevel>(0);
  const [approvalToolName, setApprovalToolName] = useState("");
  const [approvalRuleMode, setApprovalRuleMode] = useState<AutoReviewRule["mode"]>("require");
  const [approvalSaving, setApprovalSaving] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState<1 | 2 | 3>(1);
  const [onboardingName, setOnboardingName] = useState("Kitty");
  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const [crashReports, setCrashReports] = useState(() => {
    try {
      return localStorage.getItem("agentos:crash-reports") === "1";
    } catch {
      return false;
    }
  });
  const [onboardingHidden, setOnboardingHidden] = useState(() => {
    try {
      return localStorage.getItem("agentos:onboarded") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!signedIn || onboardingHidden || bots.length > 0) return;
    setOnboardingOpen(true);
  }, [bots.length, onboardingHidden, signedIn]);
  useEffect(() => {
    void window.agentOS.crash?.setEnabled(crashReports);
    if (!crashReports) return;
    const onError = (event: ErrorEvent) => {
      const stack = event.error instanceof Error ? event.error.stack : undefined;
      void window.agentOS.crash?.write({ kind: "render", message: event.message, stack });
    };
    window.addEventListener("error", onError);
    return () => window.removeEventListener("error", onError);
  }, [crashReports]);
  const [authMode, setAuthMode] = useState<"create" | "token">("create");
  const [clerkScreen, setClerkScreen] = useState<"in" | "up">("in");
  const [accountName, setAccountName] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const accountNameRef = useRef<HTMLInputElement>(null);
  const [botQuery, setBotQuery] = useState("");
  const [searchIndex, setSearchIndex] = useState<Record<string, string>>({});
  const jumpQueryRef = useRef("");
  const [chatSearchNonce, setChatSearchNonce] = useState(0);
  const [unreadChats, setUnreadChats] = useState<string[]>([]);
  const titledChatsRef = useRef<Set<string>>(new Set());
  const onRunSettledRef = useRef<() => void>(() => {});
  const [botDraftOpen, setBotDraftOpen] = useState(false);
  const [botDraftName, setBotDraftName] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [notice, setNotice] = useState("");
  const [historyPending, setHistoryPending] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const confirmationResolver = useRef<((confirmed: boolean) => void) | null>(null);
  const [localAccess, setLocalAccess] = useState<LocalPolicy>("always_confirm");
  const [pendingLocal, setPendingLocal] = useState<{
    agentId: string;
    runId: string;
    actionId: string;
    command: string;
    cwd?: string;
  } | null>(null);

  function requestConfirmation(
    title: string,
    description: string,
    confirmLabel = "Continue",
    destructive = false,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      confirmationResolver.current = resolve;
      setConfirmation({ title, description, confirmLabel, destructive });
    });
  }

  function resolveConfirmation(confirmed: boolean) {
    const resolve = confirmationResolver.current;
    confirmationResolver.current = null;
    setConfirmation(null);
    resolve?.(confirmed);
  }
  const [allowLocalSession, setAllowLocalSession] = useState(false);
  const [screenMode, setScreenMode] = useState<null | "view" | "control" | "handoff">("view");
  const [screenPresentation, setScreenPresentation] = useState<ScreenPresentation>("docked");
  const [stripCollapsed, setStripCollapsed] = useState(false);
  const [livePlan, setLivePlan] = useState<PlanStep[]>([]);
  const [actionTimeline, setActionTimeline] = useState<TimelineEvent[]>([]);
  const [agentPointer, setAgentPointer] = useState<AgentPointer | null>(null);
  const [agentActivity, setAgentActivity] = useState("");
  const runRecorder = useRef(createRunRecorder());
  const [perfLive, setPerfLive] = useState<ClientRunRecord | null>(null);
  const [perfHistory, setPerfHistory] = useState<ClientRunRecord[]>(readStoredRuns);
  const toolStarts = useRef<Array<{ name: string; at: number }>>([]);
  const retryFiles = useRef(new Map<string, File>());
  const dropDepth = useRef(0);
  const shiftHeld = useRef(false);
  const speechRef = useRef<{ stop: () => void } | null>(null);
  const voiceFrame = useRef(0);
  const draftOwner = useRef("");
  const queuedRef = useRef<{ prompt: string; attachments: PendingAttachment[] } | null>(null);
  /** Agent whose Stop was pressed before the gateway assigned a run id. */
  const pendingStopRef = useRef("");
  const [queuedFollowUp, setQueuedFollowUp] = useState<{
    prompt: string;
    attachments: PendingAttachment[];
  } | null>(null);
  const dispatchPromptRef = useRef<
    (prompt: string, attachments: PendingAttachment[]) => Promise<void>
  >(async () => {});
  const [elapsedLabel, setElapsedLabel] = useState("");
  const [stepProgress, setStepProgress] = useState<{ step: number; stepBudget: number } | null>(
    null,
  );
  const [pausedRun, setPausedRun] = useState(false);
  const [desktopApp, setDesktopApp] = useState<DesktopApp>("browser");
  const tokenHold = useRef<{ runId: string; agentId?: string; text: string } | null>(null);
  const tokenPaint = useRef(0);
  const [handoff, setHandoff] = useState<{
    agentId: string;
    runId: string;
    reason: string;
  } | null>(null);
  const screenActive = screenMode !== null;
  const screenBotId = screenMode === "handoff" ? handoff?.agentId : botId;
  const screenInteractive = screenMode === "control" || screenMode === "handoff";
  const screenModeRef = useRef(screenMode);
  screenModeRef.current = screenMode;
  const activeRunRef = useRef(activeRun);
  activeRunRef.current = activeRun;

  useEffect(() => {
    const flushTokens = (reason: "paint" | "boundary") => {
      const pending = tokenHold.current;
      tokenHold.current = null;
      if (tokenPaint.current) {
        cancelAnimationFrame(tokenPaint.current);
        tokenPaint.current = 0;
      }
      if (!pending?.text) return;
      setItems((old) => appendAssistantDelta(old, pending));
      if (reason === "paint")
        setAgentActivity((current) => (current === "Replying" ? current : "Replying"));
    };
    const stopFrame = window.agentOS.onFrame((unknownFrame) => {
      const frame = unknownFrame as Frame;
      const perfUpdate = runRecorder.current.observe(frame);
      if (perfUpdate?.paint) setPerfLive(perfUpdate.record);
      if (perfUpdate?.finished) {
        setPerfHistory((rows) => {
          const next = [...rows, perfUpdate.record].slice(-40);
          try {
            localStorage.setItem(RUN_HISTORY_KEY, JSON.stringify(next));
          } catch {
            // Ignore quota failures; the dev panel still shows the live record.
          }
          return next;
        });
        void window.agentOS.perf?.appendRun(perfUpdate.record);
      }
      if (frame.runId) {
        setActiveRun((prev) => {
          if (!prev || prev === "pending") {
            const stopAgent = pendingStopRef.current;
            if (stopAgent && frame.runId) {
              pendingStopRef.current = "";
              void window.agentOS.send({
                type: "interrupt",
                agentId: stopAgent,
                runId: frame.runId,
              });
            }
            if (!runStartedAt.current) runStartedAt.current = Date.now();
            setTurnDurationMs(undefined);
            setTurnStopped(false);
            setAgentActivity((current) => current || "Thinking…");
          }
          return frame.runId ?? prev;
        });
      }
      if (frame.type === "token" && frame.runId && frame.delta) {
        const pending = tokenHold.current;
        if (pending && pending.runId === frame.runId) pending.text += frame.delta;
        else {
          flushTokens("boundary");
          tokenHold.current = {
            runId: frame.runId,
            agentId: frame.agentId,
            text: frame.delta,
          };
          setAgentActivity((current) => (current === "Replying" ? current : "Replying"));
        }
        if (!tokenPaint.current) {
          tokenPaint.current = requestAnimationFrame(() => {
            tokenPaint.current = 0;
            flushTokens("paint");
          });
        }
        return;
      }
      flushTokens("boundary");
      if (frame.type === "message") {
        setItems((old) => [
          ...old,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            content: frame.content ?? "",
            runId: frame.runId,
            agentId: frame.agentId,
            endTurn: frame.endTurn,
            createdAt: new Date().toISOString(),
          },
        ]);
      } else if (frame.type === "activity") {
        if (typeof frame.step === "number" && typeof frame.stepBudget === "number")
          setStepProgress({ step: frame.step, stepBudget: frame.stepBudget });
        const shot =
          frame.thumbnail && /^[A-Za-z0-9+/=]+$/.test(frame.thumbnail) ? frame.thumbnail : "";
        const modality =
          frame.modality === "text" || frame.modality === "screenshot" ? frame.modality : "";
        if (shot || modality) {
          setItems((old) => {
            let index = -1;
            for (let cursor = old.length - 1; cursor >= 0; cursor -= 1) {
              if (old[cursor]?.role === "tool") {
                index = cursor;
                break;
              }
            }
            if (index < 0) return old;
            const next = old.slice();
            const row = next[index];
            if (!row) return old;
            next[index] = {
              ...row,
              ...(shot ? { thumbnail: shot } : {}),
              ...(modality ? { modality } : {}),
            };
            return next;
          });
        }
        if (frame.label) setAgentActivity(frame.label);
        if (frame.checklist && frame.checklist.length > 0) {
          const allowed = new Set(["pending", "running", "completed", "failed", "skipped"]);
          setLivePlan(
            frame.checklist.slice(0, 12).map((step, index) => ({
              id: `plan-${index}`,
              title: step.title,
              state: (allowed.has(step.state) ? step.state : "pending") as PlanStep["state"],
            })),
          );
        } else if (typeof frame.plan === "string" && frame.plan.trim()) {
          setLivePlan(planStringToSteps(frame.plan, frame.step));
        }
        if (frame.label) {
          const stamp = new Date();
          setActionTimeline((rows) =>
            [
              {
                id: crypto.randomUUID(),
                title: frame.label ?? "Action",
                time: stamp.toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                }),
                dateTime: stamp.toISOString(),
                tone: "accent" as const,
              },
              ...rows,
            ].slice(0, 20),
          );
        }
      } else if (frame.type === "toolStart") {
        toolStarts.current.push({ name: frame.toolName ?? "Tool", at: Date.now() });
        setAgentActivity(activityLabel(frame.toolName, frame.params));
        const pointer = pointerFromToolParams(frame.params);
        if (pointer) setAgentPointer(pointer);
        setItems((old) => [
          ...old,
          {
            id: crypto.randomUUID(),
            role: "tool",
            toolName: frame.toolName,
            content: previewPayload(frame.params),
            runId: frame.runId,
            agentId: frame.agentId,
          },
        ]);
      } else if (frame.type === "toolEnd") {
        setAgentActivity((current) =>
          frame.toolName === "Computer" || frame.toolName === "BrowserScreenshot"
            ? "Checking the screen"
            : current,
        );
        const fromResult = pointerFromToolResult(frame.result);
        if (fromResult) {
          setAgentPointer(fromResult);
          if (fromResult.click) {
            window.setTimeout(() => {
              setAgentPointer((current) =>
                current && current.x === fromResult.x && current.y === fromResult.y
                  ? { ...current, click: false }
                  : current,
              );
            }, 320);
          }
        } else {
          setAgentPointer((current) => (current?.click ? { ...current, click: false } : current));
        }
        {
          const file = isFileWriteTool(frame.toolName) ? parseChatFileArtifact(frame.result) : null;
          const toolName = frame.toolName ?? "Tool";
          let startedAt = 0;
          for (let index = toolStarts.current.length - 1; index >= 0; index -= 1) {
            if (toolStarts.current[index]?.name === toolName) {
              startedAt = toolStarts.current.splice(index, 1)[0]?.at ?? 0;
              break;
            }
          }
          const durationMs = startedAt ? Date.now() - startedAt : undefined;
          setItems((old) => [
            ...old,
            {
              id: crypto.randomUUID(),
              role: "tool",
              toolName: `${toolName} result`,
              content: previewPayload(frame.result),
              runId: frame.runId,
              agentId: frame.agentId,
              ...(typeof durationMs === "number" ? { durationMs } : {}),
              ...(file ? { file } : {}),
            },
          ]);
        }
      } else if (frame.type === "needsApproval") {
        setItems((old) => [
          ...old,
          {
            id: crypto.randomUUID(),
            role: "tool",
            toolName: "Approval required",
            content: frame.actionDescription ?? "This action needs your approval.",
            runId: frame.runId,
            agentId: frame.agentId,
            approval: {
              actionId: frame.actionId ?? "",
              permissionLevel: frame.permissionLevel ?? 0,
            },
          },
        ]);
      } else if (frame.type === "secureHandoff" && frame.agentId && frame.runId) {
        setHandoff({
          agentId: frame.agentId,
          runId: frame.runId,
          reason: frame.reason || "Take control of the agent screen",
        });
        setScreenMode("handoff");
      } else if (frame.type === "settled") {
        const elapsed = runStartedAt.current ? Date.now() - runStartedAt.current : 0;
        if (runStartedAt.current) {
          setTurnDurationMs(elapsed);
        }
        if (elapsed >= 20_000 && document.hidden) {
          void window.agentOS.notify?.("DeadLetterBot", "A run finished");
        }
        setTurnStopped(false);
        setActiveRun("");
        setAgentActivity("");
        onRunSettledRef.current();
        setPausedRun(false);
        setLivePlan([]);
        setActionTimeline([]);
        setAgentPointer(null);
        runStartedAt.current = 0;
      } else if (frame.type === "error") {
        setTurnError(
          typeof frame.message === "string" && frame.message.trim()
            ? frame.message
            : "The run didn't finish.",
        );
        if (runStartedAt.current) {
          setTurnDurationMs(Date.now() - runStartedAt.current);
        }
        setTurnStopped(true);
        setActiveRun("");
        runStartedAt.current = 0;
        setAgentActivity("");
        setAgentPointer(null);
      } else if (frame.type === "voiceSteerAck") {
        if (
          frame.applied === "steered" &&
          typeof frame.transcript === "string" &&
          frame.transcript.trim()
        ) {
          setNotice(`Voice redirect: "${frame.transcript.trim().slice(0, 96)}"`);
        } else if (
          frame.applied === "prompted" &&
          typeof frame.transcript === "string" &&
          frame.transcript.trim()
        ) {
          const text = frame.transcript.trim();
          setDraft((current) => (current ? `${current} ${text}` : text));
        }
      }
    });
    const stopStatus = window.agentOS.onStatus(setStatus);
    const stopPaint = () => {
      if (tokenPaint.current) cancelAnimationFrame(tokenPaint.current);
      tokenPaint.current = 0;
    };
    let active = true;
    if (clerk?.enabled) {
      setSessionReady(true);
      return () => {
        active = false;
        stopPaint();
        stopFrame();
        stopStatus();
        void window.agentOS.disconnect();
      };
    }
    void window.agentOS.restoreSession().then(async (saved) => {
      try {
        if (!active || !saved?.baseUrl || !saved.token) return;
        setBaseUrl(saved.baseUrl);
        setToken(saved.token);
        setAuthMode("token");
        await window.agentOS.connect(saved.baseUrl, saved.token);
        if (!active) return;
        const roster = (await window.agentOS.apiRequest({
          baseUrl: saved.baseUrl,
          token: saved.token,
          path: "/v1/bots",
        })) as Bot[];
        if (!active) return;
        setBots(roster);
        setBotId(roster[0]?.id ?? "");
        setSignedIn(true);
      } catch (err) {
        if (active) setAuthError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setSessionReady(true);
      }
    });
    return () => {
      active = false;
      stopPaint();
      stopFrame();
      stopStatus();
      void window.agentOS.disconnect();
    };
  }, [clerk?.enabled]);

  useEffect(() => {
    if (!clerk?.enabled || !clerk.loaded || !clerk.signedIn) return;
    let cancelled = false;
    const sync = async (initial: boolean) => {
      try {
        const sessionToken = await clerk.getToken();
        if (cancelled) return;
        if (!sessionToken) {
          if (initial) setAuthError("Clerk signed in but did not provide a session token.");
          return;
        }
        setToken(sessionToken);
        await window.agentOS.updateToken(sessionToken);
        if (!initial) return;
        const ok = await connect({ token: sessionToken });
        if (!ok && !cancelled)
          setAuthError("Clerk signed in, but the gateway rejected the session.");
      } catch (err) {
        if (!cancelled)
          setAuthError(err instanceof Error ? err.message : "Could not connect the Clerk session.");
      }
    };
    void sync(true);
    const timer = setInterval(() => void sync(false), 45_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [clerk?.enabled, clerk?.loaded, clerk?.signedIn, clerk?.getToken]);

  useEffect(() => {
    if (!signedIn || !botId || !baseUrl || !token) {
      setConversations([]);
      return;
    }
    let active = true;
    void window.agentOS
      .apiRequest({
        baseUrl,
        token,
        path: `/v1/conversations?botId=${encodeURIComponent(botId)}`,
      })
      .then((result) => {
        if (!active) return;
        setConversations(parseConversationList(result));
      })
      .catch(() => {
        if (active) setConversations([]);
      });
    return () => {
      active = false;
    };
  }, [baseUrl, botId, signedIn, token]);

  useEffect(() => {
    if (!signedIn || !botId || !baseUrl || !token) {
      setHistoryPending(false);
      return;
    }
    let active = true;
    const targetId = conversationId;
    const cached = targetId ? conversationCacheRef.current.get(targetId) : undefined;
    if (cached) {
      setItems(cached.items);
      requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (node && typeof cached.scrollTop === "number") node.scrollTop = cached.scrollTop;
      });
    } else {
      setHistoryPending(true);
    }
    void (async () => {
      try {
        let id = targetId;
        if (!id) {
          const list = await window.agentOS.apiRequest({
            baseUrl,
            token,
            path: `/v1/conversations?botId=${encodeURIComponent(botId)}`,
          });
          if (!active) return;
          const rows = parseConversationList(list);
          setConversations(rows);
          id = rows[0]?.id ?? "";
          if (!id) {
            const created = await window.agentOS.apiRequest({
              baseUrl,
              token,
              path: "/v1/conversations",
              method: "POST",
              body: { botId },
            });
            if (!active) return;
            const row = parseConversation(created);
            if (!row) return;
            setConversations([row]);
            id = row.id;
          }
          setConversationId(id);
        }
        const result = await window.agentOS.apiRequest({
          baseUrl,
          token,
          path: historyPath(id, undefined, 80),
        });
        if (!active || !result || typeof result !== "object" || !("items" in result)) return;
        if ("conversationId" in result && typeof result.conversationId === "string") {
          setConversationId(result.conversationId);
        }
        let history = normalizeHistoryItems(result.items as ChatItem[]);
        let cursor =
          "nextCursor" in result && typeof result.nextCursor === "string" ? result.nextCursor : "";
        const jump = jumpQueryRef.current.trim().toLowerCase();
        for (let page = 0; jump && cursor && page < 8; page += 1) {
          if (history.some((item) => item.content.toLowerCase().includes(jump))) break;
          const older = await window.agentOS.apiRequest({
            baseUrl,
            token,
            path: historyPath(id, cursor),
          });
          if (!active || !older || typeof older !== "object" || !("items" in older)) break;
          history = [...normalizeHistoryItems((older as { items: ChatItem[] }).items), ...history];
          cursor =
            "nextCursor" in older &&
            typeof (older as { nextCursor?: unknown }).nextCursor === "string"
              ? (older as { nextCursor: string }).nextCursor
              : "";
        }
        setItems((current) => mergeHistoryWithLive(history, current));
        conversationCacheRef.current.set(id, {
          items: history,
          scrollTop: scrollRef.current?.scrollTop ?? 0,
        });
      } catch (err: unknown) {
        if (active)
          setError(
            `Could not restore chat history: ${err instanceof Error ? err.message : String(err)}`,
          );
      } finally {
        if (active) setHistoryPending(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [baseUrl, botId, conversationId, signedIn, token]);

  useEffect(() => {
    const query = botQuery.trim();
    if (query.length < 2 || !signedIn || !token || !baseUrl || !botId) return;
    const missing = conversations.filter((row) => searchIndex[row.id] === undefined);
    if (!missing.length) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const found: Record<string, string> = {};
        const queue = [...missing];
        const loadChat = async (chat: (typeof missing)[number]) => {
          const itemsForChat: ChatItem[] = [];
          let cursor = "";
          for (let page = 0; page < 8; page += 1) {
            if (cancelled) return;
            try {
              const result = await window.agentOS.apiRequest({
                baseUrl,
                token,
                path: historyPath(chat.id, cursor || undefined),
              });
              if (!result || typeof result !== "object" || !("items" in result)) {
                found[chat.id] = messageSearchText(itemsForChat);
                return;
              }
              const history = normalizeHistoryItems((result as { items: ChatItem[] }).items);
              itemsForChat.unshift(...history);
              const next =
                "nextCursor" in result &&
                typeof (result as { nextCursor?: unknown }).nextCursor === "string"
                  ? (result as { nextCursor: string }).nextCursor
                  : "";
              if (!next) break;
              cursor = next;
            } catch {
              found[chat.id] = messageSearchText(itemsForChat);
              return;
            }
          }
          found[chat.id] = messageSearchText(itemsForChat);
        };
        const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
          while (queue.length && !cancelled) {
            const chat = queue.shift();
            if (chat) await loadChat(chat);
          }
        });
        await Promise.all(workers);
        if (!cancelled) setSearchIndex((current) => ({ ...current, ...found }));
      })();
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [baseUrl, botId, botQuery, conversations, searchIndex, signedIn, token]);

  useEffect(() => {
    const query = jumpQueryRef.current.trim();
    if (!query) return;
    const match = items.find(
      (item) =>
        (item.role === "user" || item.role === "assistant") &&
        item.content.toLowerCase().includes(query.toLowerCase()),
    );
    if (!match) return;
    const node = document.querySelector(`[data-message-id="${CSS.escape(match.id)}"]`);
    if (!node) return;
    node.scrollIntoView({ block: "center" });
    node.classList.add("is-search-hit");
    window.setTimeout(() => node.classList.remove("is-search-hit"), 1600);
    jumpQueryRef.current = "";
  }, [conversationId, items]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: follow items + live labels; scrollRef is stable.
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    if (shouldAutoScrollRef.current) {
      node.scrollTop = node.scrollHeight;
      setShowJumpToLatest(false);
    } else {
      setShowJumpToLatest(node.scrollHeight - node.scrollTop - node.clientHeight > 80);
    }
  }, [items, agentActivity, activeRun]);

  useEffect(() => window.agentOS.onUpdateReady(() => setUpdateReady(true)), []);

  useEffect(() => {
    const os = window.agentOS?.platform;
    if (os === "win32") document.documentElement.dataset.platform = "win";
    else if (os === "darwin") document.documentElement.dataset.platform = "mac";
    else if (os) document.documentElement.dataset.platform = "linux";
    void window.agentOS?.window?.getChrome?.().then((chrome) => {
      document.documentElement.dataset.platform = chrome.platform;
      document.documentElement.dataset.glass = chrome.glass;
      document.documentElement.dataset.titlebar = chrome.titlebar;
      document.documentElement.dataset.windowMaterial = chrome.material;
      try {
        localStorage.setItem("agentos:glass", chrome.glass);
        localStorage.setItem("agentos:window-material", chrome.material);
      } catch {
        // ignore
      }
    });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (sessionReady && !signedIn && authMode === "create") accountNameRef.current?.focus();
  }, [sessionReady, signedIn, authMode]);

  useEffect(() => {
    const node = composerRef.current;
    if (node && !draft) node.style.height = "";
  }, [draft]);

  const skipDraftSave = useRef(false);
  useEffect(() => {
    const previous = draftOwner.current;
    if (previous === conversationId) return;
    try {
      if (previous) {
        if (draft) localStorage.setItem(draftStorageKey(previous), draft);
        else localStorage.removeItem(draftStorageKey(previous));
      }
      const saved = conversationId
        ? (localStorage.getItem(draftStorageKey(conversationId)) ?? "")
        : "";
      skipDraftSave.current = true;
      setDraft(saved);
    } catch {
      setDraft("");
    }
    draftOwner.current = conversationId;
  }, [conversationId, draft]);

  useEffect(() => {
    if (skipDraftSave.current) {
      skipDraftSave.current = false;
      return;
    }
    if (!conversationId || draftOwner.current !== conversationId) return;
    try {
      if (draft) localStorage.setItem(draftStorageKey(conversationId), draft);
      else localStorage.removeItem(draftStorageKey(conversationId));
    } catch {
      // ignore quota
    }
  }, [draft, conversationId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey;
      if (event.key === "Escape") {
        setConnectOpen(false);
        setBotDraftOpen(false);
        setScreenMode((mode) => (mode === "view" ? null : mode));
        return;
      }
      const target = event.target;
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (!meta) return;
      const key = event.key.toLowerCase();
      if (key === "n" && !typing) {
        event.preventDefault();
        if (event.shiftKey) shortcutActionsRef.current.newBot?.();
        else shortcutActionsRef.current.newChat?.();
      } else if (key === "k") {
        event.preventDefault();
        setCommandOpen((open) => !open);
      } else if (event.shiftKey && key === "s") {
        event.preventDefault();
        shortcutActionsRef.current.screen?.();
      } else if (/^[1-9]$/.test(key) && event.altKey) {
        event.preventDefault();
        shortcutActionsRef.current[key]?.();
      } else if (/^[1-9]$/.test(key)) {
        event.preventDefault();
        let saved: string[] = [];
        try {
          saved = parseAgentOrder(localStorage.getItem("agentos:agent-order"));
        } catch {
          saved = [];
        }
        const id = orderByIds(botsRef.current, saved)[Number(key) - 1]?.id;
        if (id) selectBotRef.current(id);
      } else if (key === ",") {
        event.preventDefault();
        setConnectOpen(true);
      } else if (key === "f" && !typing) {
        event.preventDefault();
        setChatSearchNonce((value) => value + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(
    () =>
      window.agentOS.onLocalExec((unknownFrame) => {
        const frame = unknownFrame as {
          agentId?: string;
          runId?: string;
          actionId?: string;
          command?: string;
          cwd?: string;
        };
        if (!frame.runId || !frame.actionId || !frame.command) return;
        setAllowLocalSession(false);
        setPendingLocal({
          agentId: frame.agentId ?? "",
          runId: frame.runId,
          actionId: frame.actionId,
          command: frame.command,
          cwd: frame.cwd,
        });
      }),
    [],
  );

  useEffect(() => {
    if (!botId) return;
    const stored = localStorage.getItem(`localMachineAccess:${botId}`);
    const fromBot = bots.find((bot) => bot.id === botId)?.localMachineAccess;
    const policy =
      fromBot && isLocalPolicy(fromBot) ? fromBot : isLocalPolicy(stored) ? stored : "always_allow";
    localStorage.setItem(`localMachineAccess:${botId}`, policy);
    void window.agentOS.setLocalPolicy(botId, policy);
  }, [botId, bots]);

  useEffect(() => {
    if (!screenActive || !screenBotId || !screenCanvas) return;
    const canvas = screenCanvas;
    let dead = false;
    let sawPixels = false;
    let timeout = 0;
    setScreenPhase("connecting");
    setScreenError("");
    setScreenStatus("Opening a secure connection to the VM…");
    const fail = (raw: string) => {
      if (dead) return;
      dead = true;
      window.clearTimeout(timeout);
      screenSessionRef.current?.dispose();
      screenSessionRef.current = null;
      setScreenPhase("error");
      setScreenError(screenErrorMessage(raw));
      setScreenStatus("");
      void window.agentOS.closeVnc();
    };
    const session = new RawVncSession(
      canvas,
      (bytes) => {
        if (!dead) void window.agentOS.sendVnc(bytes);
      },
      (message) => fail(message),
    );
    screenSessionRef.current = session;
    const stopData = window.agentOS.onVncData((bytes) => {
      if (dead) return;
      const chunk = asBytes(bytes);
      if (chunk.byteLength === 0) return;
      if (!sawPixels) {
        sawPixels = true;
        window.clearTimeout(timeout);
        setScreenPhase("live");
        setScreenStatus("");
      }
      session.push(chunk);
    });
    const stopStatus = window.agentOS.onVncStatus((next) => {
      if (next) fail(next);
    });
    timeout = window.setTimeout(() => {
      fail("Timed out while waiting for the agent screen. The VM may still be starting.");
    }, 25_000);
    void window.agentOS
      .openVnc(screenBotId)
      .then(() => {
        if (!dead) setScreenStatus("Connected. Waiting for the display…");
      })
      .catch((err) => fail(err instanceof Error ? err.message : String(err)));
    return () => {
      dead = true;
      window.clearTimeout(timeout);
      stopData();
      stopStatus();
      session.dispose();
      screenSessionRef.current = null;
      void window.agentOS.closeVnc();
      setScreenStatus("");
    };
  }, [screenActive, screenBotId, screenCanvas, screenAttempt]);

  useEffect(() => {
    if (!screenInteractive || !screenCanvas) return;
    const canvas = screenCanvas;
    let pointerFrame = 0;
    let pendingPointer: { x: number; y: number; buttons: number } | null = null;
    const point = (event: PointerEvent) => {
      const active = screenSessionRef.current;
      if (!active) return;
      const mapped = active.mapClientPoint(event.clientX, event.clientY);
      if (!mapped) return;
      pendingPointer = { x: mapped.x, y: mapped.y, buttons: event.buttons };
      const send = () => {
        const next = pendingPointer;
        pendingPointer = null;
        if (next) active.pointer(next.x, next.y, next.buttons);
      };
      if (event.type !== "pointermove") {
        if (pointerFrame) cancelAnimationFrame(pointerFrame);
        pointerFrame = 0;
        send();
        return;
      }
      if (pointerFrame) return;
      pointerFrame = requestAnimationFrame(() => {
        pointerFrame = 0;
        send();
      });
    };
    const pointerDown = (event: PointerEvent) => {
      event.preventDefault();
      canvas.focus();
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // pointer capture is best-effort
      }
      point(event);
    };
    // Always stream moves so hover works; not only while a button is held.
    const pointerMove = (event: PointerEvent) => point(event);
    const pointerUp = (event: PointerEvent) => {
      point(event);
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    const pointerCancel = (event: PointerEvent) => {
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    const wheel = (event: WheelEvent) => {
      const active = screenSessionRef.current;
      if (!active) return;
      event.preventDefault();
      const mapped = active.mapClientPoint(event.clientX, event.clientY);
      if (!mapped) return;
      const button = event.deltaY < 0 ? 8 : 16;
      active.pointer(mapped.x, mapped.y, button);
      active.pointer(mapped.x, mapped.y, 0);
    };
    const downKey = (event: KeyboardEvent) => {
      const active = screenSessionRef.current;
      if (!active) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (screenMode === "control") {
          setPausedRun(false);
          if (activeRun && screenBotId) {
            void window.agentOS.send({
              type: "resume",
              agentId: screenBotId,
              runId: activeRun,
            });
          }
        }
        if (screenMode !== "handoff") {
          setScreenMode("view");
          setScreenPresentation("docked");
        }
        return;
      }
      const symbol = keysym(event.key);
      if (symbol === null) return;
      event.preventDefault();
      active.key(symbol, true);
    };
    const upKey = (event: KeyboardEvent) => {
      const active = screenSessionRef.current;
      if (!active) return;
      const symbol = keysym(event.key);
      if (symbol === null) return;
      active.key(symbol, false);
    };
    const blockContext = (event: Event) => event.preventDefault();
    canvas.addEventListener("pointerdown", pointerDown);
    canvas.addEventListener("pointermove", pointerMove);
    canvas.addEventListener("pointerup", pointerUp);
    canvas.addEventListener("pointercancel", pointerCancel);
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("keydown", downKey);
    canvas.addEventListener("keyup", upKey);
    canvas.addEventListener("contextmenu", blockContext);
    return () => {
      if (pointerFrame) cancelAnimationFrame(pointerFrame);
      canvas.removeEventListener("pointerdown", pointerDown);
      canvas.removeEventListener("pointermove", pointerMove);
      canvas.removeEventListener("pointerup", pointerUp);
      canvas.removeEventListener("pointercancel", pointerCancel);
      canvas.removeEventListener("wheel", wheel);
      canvas.removeEventListener("keydown", downKey);
      canvas.removeEventListener("keyup", upKey);
      canvas.removeEventListener("contextmenu", blockContext);
    };
  }, [screenInteractive, screenMode, screenCanvas, activeRun, screenBotId]);

  useEffect(() => {
    if (screenMode === "control") screenCanvas?.focus();
  }, [screenMode, screenCanvas]);

  async function connect(next?: { baseUrl?: string; token?: string }): Promise<boolean> {
    const url = next?.baseUrl ?? baseUrl;
    const bearer = next?.token ?? token;
    setError("");
    setAuthError("");
    try {
      await window.agentOS.connect(url, bearer);
      const roster = (await window.agentOS.apiRequest({
        baseUrl: url,
        token: bearer,
        path: "/v1/bots",
      })) as Bot[];
      setBaseUrl(url);
      setToken(bearer);
      setBots(roster);
      setBotId(roster[0]?.id ?? "");
      setConnectOpen(false);
      setSignedIn(true);
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setAuthError(message);
      setError(message);
      return false;
    }
  }

  async function createAccount() {
    const name = accountName.trim();
    const email = accountEmail.trim().toLowerCase();
    if (!name) {
      setAuthError("Enter your name.");
      return;
    }
    if (!isAccountEmail(email)) {
      setAuthError("Enter a valid email address.");
      return;
    }
    let gateway: URL;
    try {
      gateway = new URL(baseUrl.trim());
    } catch {
      setAuthError("Enter a gateway address such as http://127.0.0.1:8787.");
      return;
    }
    if (gateway.protocol !== "http:" && gateway.protocol !== "https:") {
      setAuthError("The gateway address must start with http:// or https://.");
      return;
    }
    setAuthBusy(true);
    setAuthError("");
    try {
      const created = (await window.agentOS.apiRequest({
        baseUrl: gateway.origin,
        token: "",
        path: "/v1/auth/bootstrap",
        method: "POST",
        body: { email, displayName: name },
      })) as { token?: string };
      if (!created.token) throw new Error("The gateway did not return a session.");
      setBaseUrl(gateway.origin);
      setToken(created.token);
      const signedInNow = await connect({ baseUrl: gateway.origin, token: created.token });
      if (!signedInNow) setAuthMode("token");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.toLowerCase().includes("bootstrap is closed")) {
        setAuthMode("token");
        setAuthError("This gateway already has an account. Sign in with its saved token.");
      } else {
        setAuthError(message);
      }
    } finally {
      setAuthBusy(false);
    }
  }

  async function createBot(name: string, hostMaster = false): Promise<string> {
    const trimmed = name.trim();
    if (!trimmed) return "";
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/bots",
        method: "POST",
        body: { name: trimmed, ...(hostMaster ? { hostMaster: true } : {}) },
      });
      const roster = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/bots",
      })) as Bot[];
      const id = roster[roster.length - 1]?.id ?? "";
      setBots(roster);
      botIdRef.current = id;
      setBotId(id);
      setBotDraftOpen(false);
      setBotDraftName("");
      setBotDraftMaster(false);
      showWorkspace("chat");
      return id;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return "";
    }
  }

  function finishOnboarding() {
    setOnboardingOpen(false);
    setOnboardingHidden(true);
    try {
      localStorage.setItem("agentos:onboarded", "1");
    } catch {
      // Ignore private-mode storage failures.
    }
  }

  async function continueOnboarding() {
    if (status !== "connected") {
      const ok = await connect();
      if (!ok) return;
    }
    setOnboardingStep(2);
  }

  async function createOnboardingAgent() {
    setOnboardingBusy(true);
    const id = await createBot(onboardingName);
    setOnboardingBusy(false);
    if (id) setOnboardingStep(3);
  }

  async function pickOnboardingTask(prompt: string) {
    setOnboardingBusy(true);
    let id = botIdRef.current;
    if (!id) id = await createBot(onboardingName.trim() || "Kitty");
    if (!id) {
      setOnboardingBusy(false);
      return;
    }
    finishOnboarding();
    showWorkspace("chat");
    await dispatchPrompt(prompt, []);
    setOnboardingBusy(false);
  }

  async function renameBot(id: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed || !token) return;
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${encodeURIComponent(id)}`,
        method: "PATCH",
        body: { name: trimmed },
      });
      setBots((current) => current.map((bot) => (bot.id === id ? { ...bot, name: trimmed } : bot)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function setBotMaster(targetId: string, hostMaster: boolean) {
    if (!token) return;
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${targetId}`,
        method: "PATCH",
        body: { hostMaster },
      });
      const roster = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/bots",
      })) as Bot[];
      setBots(roster);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function setHostOptIn(enabled: boolean) {
    if (enabled && hostState?.optedIn !== true) {
      const agreed = window.confirm(
        "The master bot will see this screen and move the real mouse and keyboard in any app. It stays off until you agree.\n\nStop it with Ctrl+Alt+Shift+K, by pressing Esc twice, or with Stop — even if DeadLetterBot is in the background. If you move the mouse or type, it pauses until you resume. Sending messages, payments, deleting files, passwords, terminal commands, and system settings ask first.\n\nTurn on control of this computer?",
      );
      if (!agreed) return;
    }
    void window.agentOS.host
      .optIn(enabled)
      .then(setHostState)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
      });
  }

  async function deleteBot(targetId: string) {
    const target = bots.find((bot) => bot.id === targetId);
    if (!target || !token) return;
    const confirmed = window.confirm(
      `Delete “${target.name}”? This removes its chats, memory, and routines for this account.`,
    );
    if (!confirmed) return;
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${encodeURIComponent(targetId)}`,
        method: "DELETE",
      });
      const roster = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/bots",
      })) as Bot[];
      setBots(roster);
      if (botId === targetId) {
        const nextId = roster[0]?.id ?? "";
        setBotId(nextId);
        setItems([]);
        if (!nextId) showWorkspace("chat");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadMemories() {
    if (!botId) return;
    try {
      const rows = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}/memory`,
      })) as MemoryEntry[];
      setMemoryEntries(rows);
      try {
        const suggestions = (await window.agentOS.apiRequest({
          baseUrl,
          token,
          path: `/v1/bots/${botId}/memory/reviews`,
        })) as MemoryReviewSuggestion[];
        setMemoryReviewSuggestions(suggestions);
      } catch {
        setMemoryReviewSuggestions([]);
      }
      showWorkspace("memory");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadInferenceSettings() {
    if (!botId) return;
    try {
      const [bot, providerResponse] = (await Promise.all([
        window.agentOS.apiRequest({ baseUrl, token, path: `/v1/bots/${botId}` }),
        window.agentOS.apiRequest({ baseUrl, token, path: "/v1/inference/providers" }),
      ])) as [Bot, { providers: Array<{ id: string }> }];
      const providers = providerResponse.providers.map((provider) => provider.id);
      setInferenceProviders(providers);
      setInferenceProviderId(bot.inferenceSettings?.providerId ?? "");
      setInferenceModel(bot.inferenceSettings?.model ?? "");
      setRetainData(bot.retainData !== false);
      showWorkspace("model");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadSecuritySettings() {
    if (!botId || !token) return;
    try {
      const bot = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}`,
      })) as Bot;
      setApprovalRules(bot.approvalSettings?.autoReviewRules ?? []);
      setApprovalDefaultLevel(bot.approvalSettings?.defaultLevel ?? 0);
      setApprovalToolName("");
      showWorkspace("security");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveApprovalSettings() {
    if (!botId || approvalSaving) return;
    setApprovalSaving(true);
    try {
      const approvalSettings = {
        autoReviewRules: approvalRules,
        defaultLevel: approvalDefaultLevel,
      };
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}`,
        method: "PATCH",
        body: { approvalSettings },
      });
      setBots((current) =>
        current.map((bot) => (bot.id === botId ? { ...bot, approvalSettings } : bot)),
      );
      setNotice("Approval settings saved. They apply to new tool calls.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApprovalSaving(false);
    }
  }

  function addApprovalRule(event: React.FormEvent) {
    event.preventDefault();
    const toolName = approvalToolName.trim();
    if (!/^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(toolName)) {
      setError("Enter a tool name using letters, numbers, dots, underscores, colons, or hyphens.");
      return;
    }
    const actionPattern = exactToolPattern(toolName);
    setApprovalRules((current) => [
      ...current.filter((rule) => rule.actionPattern !== actionPattern),
      { actionPattern, mode: approvalRuleMode },
    ]);
    setApprovalToolName("");
    setError("");
  }

  async function saveInferenceSettings() {
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}`,
        method: "PATCH",
        body: {
          inferenceSettings: { providerId: inferenceProviderId, model: inferenceModel.trim() },
        },
      });
      setNotice("Model settings saved. They apply to new runs.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function savePetSettings(patch: Partial<PetSettings>) {
    try {
      const next = await window.agentOS.pet.updateSettings(patch);
      setPetSettings(next);
      setPetShortcutDraft(next.shortcut);
      setPointShortcutDraft(next.pointAndChatShortcut || DEFAULT_PET_SETTINGS.pointAndChatShortcut);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function resetPetPosition() {
    try {
      await window.agentOS.pet.resetPosition();
      setNotice("Companion returned to the bottom-right corner.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadAutomations() {
    try {
      const [skills, routines] = await Promise.all([
        window.agentOS.apiRequest({ baseUrl, token, path: "/v1/skills" }) as Promise<SkillItem[]>,
        window.agentOS.apiRequest({ baseUrl, token, path: "/v1/routines" }) as Promise<
          RoutineItem[]
        >,
      ]);
      setSkillItems(skills);
      setRoutineItems(routines);
      showWorkspace("automation");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function openSkillCreate() {
    setSkillCreateDescription("");
    setSkillManualName("");
    setSkillManualInstructions("");
    setSkillCreateOpen(true);
  }

  async function draftSkillFromDescription(event: React.FormEvent) {
    event.preventDefault();
    const description = skillCreateDescription.trim();
    if (!description || description.length > 6000) {
      setError("Describe the task in 1 to 6,000 characters.");
      return;
    }
    setSkillDrafting(true);
    setError("");
    try {
      const draft = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/skills/draft",
        method: "POST",
        body: { description },
      })) as {
        name: string;
        description: string;
        steps: Array<{ instruction: string; approvalRequired?: boolean }>;
      };
      setTaughtDraft({
        name: draft.name,
        description: draft.description,
        steps: draft.steps.map((step) => ({
          id: crypto.randomUUID(),
          instruction: step.instruction,
          approvalRequired: step.approvalRequired ?? false,
          onError: "stop",
          maxAttempts: 3,
          customPrompt: "",
        })),
      });
      setSkillCreateOpen(false);
      setSkillCreateDescription("");
      showWorkspace("automation");
      setNotice("Draft created. Review the steps and approval points before saving.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSkillDrafting(false);
    }
  }

  async function createSkillManually(event: React.FormEvent) {
    event.preventDefault();
    const instructions = skillManualInstructions
      .split("\n")
      .map((instruction) => instruction.trim())
      .filter(Boolean);
    if (!skillManualName.trim() || !instructions.length) {
      setError("Add a skill name and at least one instruction.");
      return;
    }
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/skills",
        method: "POST",
        body: {
          name: skillManualName.trim(),
          description: instructions[0] ?? "",
          steps: instructions.map((instruction) => ({ instruction })),
        },
      });
      setSkillCreateOpen(false);
      await loadAutomations();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function editSkill(skill: SkillItem) {
    setEditingSkillId(skill.id);
    setSkillDraftName(skill.name);
    setSkillDraftDescription(skill.description);
    setSkillDraftSteps(
      skill.steps.map((step) => ({
        instruction: step.instruction,
        approvalRequired: step.approvalRequired ?? false,
        onError: step.onError ?? "stop",
        maxAttempts: step.maxAttempts ?? 3,
        customPrompt: step.customPrompt ?? "",
      })),
    );
  }

  async function saveSkill() {
    const skill = skillItems.find((item) => item.id === editingSkillId);
    const steps = skillDraftSteps.map((step) => ({
      ...step,
      instruction: step.instruction.trim(),
      customPrompt: step.customPrompt.trim(),
    }));
    if (
      !skill ||
      !skillDraftName.trim() ||
      !steps.length ||
      steps.some((step) => !step.instruction) ||
      steps.some(
        (step) =>
          (step.onError === "retry" || step.onError === "custom_prompt") &&
          (!Number.isInteger(step.maxAttempts) || step.maxAttempts < 1 || step.maxAttempts > 10),
      ) ||
      steps.some((step) => step.onError === "custom_prompt" && !step.customPrompt)
    ) {
      setError(
        "Check that each step has an instruction, retry limits are 1–10, and custom recovery prompts are filled in.",
      );
      return;
    }
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/skills/${encodeURIComponent(skill.id)}`,
        method: "PATCH",
        body: {
          name: skillDraftName.trim(),
          description: skillDraftDescription.trim(),
          steps,
        },
      });
      setEditingSkillId("");
      await loadAutomations();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function deleteSkill(skill: SkillItem) {
    if (
      !(await requestConfirmation(
        `Delete “${skill.name}”?`,
        "This removes the skill from this account. Routines that depend on it may stop working.",
        "Delete skill",
        true,
      ))
    )
      return;
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/skills/${encodeURIComponent(skill.id)}`,
        method: "DELETE",
      });
      await loadAutomations();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function assignSkill(skill: SkillItem, targetBotId: string) {
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/skills/${encodeURIComponent(skill.id)}/assign`,
        method: "POST",
        body: { botId: targetBotId },
      });
      await loadAutomations();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function beginConnectorRoutine() {
    const targetBotId = botId || bots.find((bot) => bot.role !== "subagent")?.id || "";
    const skill = skillItems.find((item) => !item.ownerBotId || item.ownerBotId === targetBotId);
    if (!targetBotId || !skill) {
      setError("Choose a bot with a compatible skill before creating a connector routine.");
      return;
    }
    setRoutineDraftName(`${skill.name} event routine`);
    setRoutineDraftBotId(targetBotId);
    setRoutineDraftSkillId(skill.id);
    setRoutineDraftConnectorService("gmail");
    setRoutineDraftConnectorSender("");
    setRoutineDraftConnectorSubject("");
    setRoutineDraftConnectorQuery("");
    setRoutineDraftCalendarId("primary");
    setRoutineDraftOnError("pause");
    setNewConnectorRoutineOpen(true);
  }

  async function saveConnectorRoutine(event: React.FormEvent) {
    event.preventDefault();
    if (!routineDraftName.trim() || !routineDraftBotId || !routineDraftSkillId) {
      setError("Routine name, bot, and skill are required.");
      return;
    }
    const trigger = connectorEventTriggerFromDraft({
      service: routineDraftConnectorService,
      sender: routineDraftConnectorSender,
      subject: routineDraftConnectorSubject,
      query: routineDraftConnectorQuery,
      calendarId: routineDraftCalendarId,
    });
    if (!trigger) {
      setError(
        routineDraftConnectorService === "gmail"
          ? "Add a sender, subject, or Gmail search query filter."
          : "Add an event title filter for Google Calendar.",
      );
      return;
    }
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/routines",
        method: "POST",
        body: {
          botId: routineDraftBotId,
          skillId: routineDraftSkillId,
          name: routineDraftName.trim(),
          trigger,
          onError: routineDraftOnError,
        },
      });
      setNewConnectorRoutineOpen(false);
      await loadAutomations();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function openRoutineCreate(
    triggerType: "cron" | "webhook" | "inter_bot_message" | "file_change" = "cron",
    draft?: { name?: string; schedule?: string },
  ) {
    const skill = skillItems.find((item) => !item.ownerBotId || item.ownerBotId === botId);
    if (!skill) {
      setError("Create or copy a skill to the selected bot before scheduling a routine.");
      return;
    }
    setRoutineCreateType(triggerType);
    setRoutineCreateName(draft?.name?.trim() || skill.name);
    setRoutineCreateSkillId(skill.id);
    setRoutineCreateSchedule(draft?.schedule?.trim() || "0 9 * * *");
    setRoutineCreateFilePath("/home/agent");
    setRoutineCreateSenderBotId("");
    setRoutineCreateOpen(true);
  }

  async function createRoutine(event: React.FormEvent) {
    event.preventDefault();
    const skill = skillItems.find((item) => item.id === routineCreateSkillId);
    if (!routineCreateName.trim() || !skill || (skill.ownerBotId && skill.ownerBotId !== botId)) {
      setError("Routine name and a skill available to the selected bot are required.");
      return;
    }
    const senders = bots.filter((bot) => bot.id !== botId && bot.role !== "subagent");
    if (routineCreateSenderBotId && !senders.some((bot) => bot.id === routineCreateSenderBotId)) {
      setError("Choose an available sender bot or select any bot.");
      return;
    }
    if (routineCreateType === "cron" && !routineCreateSchedule.trim()) {
      setError("Enter a five-field cron schedule.");
      return;
    }
    if (routineCreateType === "file_change" && !routineCreateFilePath.trim()) {
      setError("Enter a path inside /home/agent.");
      return;
    }
    try {
      const created = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/routines",
        method: "POST",
        body: {
          botId,
          skillId: skill.id,
          name: routineCreateName.trim(),
          trigger:
            routineCreateType === "cron"
              ? { type: "cron", schedule: routineCreateSchedule.trim() }
              : routineCreateType === "webhook"
                ? { type: "webhook" }
                : routineCreateType === "file_change"
                  ? { type: "file_change", path: routineCreateFilePath.trim() }
                  : {
                      type: "inter_bot_message",
                      ...(routineCreateSenderBotId
                        ? { senderBotId: routineCreateSenderBotId }
                        : {}),
                    },
        },
      })) as { routine: RoutineItem; webhookSecret?: string };
      setRoutineCreateOpen(false);
      if (routineCreateType === "webhook" && created.webhookSecret)
        setRoutineWebhookSetup({
          url: `${baseUrl.replace(/\/$/, "")}/v1/webhooks/${created.routine.id}`,
          secret: created.webhookSecret,
        });
      await loadAutomations();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function editRoutine(routine: RoutineItem) {
    setEditingRoutineId(routine.id);
    setRoutineDraftName(routine.name);
    setRoutineDraftBotId(routine.botId);
    setRoutineDraftSkillId(routine.skillId);
    setRoutineDraftSchedule(
      routine.trigger.type === "cron" ? (routine.trigger.schedule ?? "") : "",
    );
    setRoutineDraftSenderBotId(
      routine.trigger.type === "inter_bot_message" ? (routine.trigger.senderBotId ?? "") : "",
    );
    setRoutineDraftPath(routine.trigger.type === "file_change" ? (routine.trigger.path ?? "") : "");
    setRoutineDraftConnectorService(
      routine.trigger.type === "connector_event" ? routine.trigger.service : "gmail",
    );
    setRoutineDraftConnectorSender(
      routine.trigger.type === "connector_event" ? (routine.trigger.sender ?? "") : "",
    );
    setRoutineDraftConnectorSubject(
      routine.trigger.type === "connector_event" ? (routine.trigger.subject ?? "") : "",
    );
    setRoutineDraftConnectorQuery(
      routine.trigger.type === "connector_event" ? (routine.trigger.query ?? "") : "",
    );
    setRoutineDraftCalendarId(
      routine.trigger.type === "connector_event"
        ? (routine.trigger.calendarId ?? "primary")
        : "primary",
    );
    setRoutineDraftOnError(routine.onError ?? "pause");
  }

  async function saveRoutineEdit(routine: RoutineItem) {
    const assignmentChanged =
      routineDraftBotId !== routine.botId || routineDraftSkillId !== routine.skillId;
    if (
      assignmentChanged &&
      !(await requestConfirmation(
        `Reassign “${routine.name}”?`,
        "Future runs will use the selected bot and skill.",
        "Reassign",
      ))
    )
      return;
    if (!routineDraftName.trim() || !routineDraftBotId || !routineDraftSkillId) {
      setError("Routine name, bot, and skill are required.");
      return;
    }
    if (routine.trigger.type === "cron" && !routineDraftSchedule.trim()) {
      setError("A cron routine needs a five-field schedule.");
      return;
    }
    if (routine.trigger.type === "file_change" && !routineDraftPath.trim()) {
      setError("A file-change routine needs a path inside /home/agent.");
      return;
    }
    if (routine.trigger.type === "connector_event") {
      const connectorFilter =
        routineDraftConnectorService === "gmail"
          ? routineDraftConnectorSender.trim() ||
            routineDraftConnectorSubject.trim() ||
            routineDraftConnectorQuery.trim()
          : routineDraftConnectorSubject.trim();
      if (!connectorFilter) {
        setError(
          routineDraftConnectorService === "gmail"
            ? "Add at least one sender, subject, or Gmail query filter."
            : "Add an event title filter for a Google Calendar routine.",
        );
        return;
      }
    }
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/routines/${routine.id}`,
        method: "PATCH",
        body: {
          name: routineDraftName.trim(),
          ...(routineDraftBotId !== routine.botId ? { botId: routineDraftBotId } : {}),
          ...(routineDraftSkillId !== routine.skillId ? { skillId: routineDraftSkillId } : {}),
          ...(routine.trigger.type === "cron"
            ? { trigger: { type: "cron", schedule: routineDraftSchedule.trim() } }
            : routine.trigger.type === "inter_bot_message"
              ? {
                  trigger: {
                    type: "inter_bot_message",
                    ...(routineDraftSenderBotId ? { senderBotId: routineDraftSenderBotId } : {}),
                  },
                }
              : routine.trigger.type === "file_change"
                ? { trigger: { type: "file_change", path: routineDraftPath.trim() } }
                : routine.trigger.type === "connector_event"
                  ? {
                      trigger: {
                        type: "connector_event",
                        service: routineDraftConnectorService,
                        ...(routineDraftConnectorService === "gmail" &&
                        routineDraftConnectorSender.trim()
                          ? { sender: routineDraftConnectorSender.trim() }
                          : {}),
                        ...(routineDraftConnectorSubject.trim()
                          ? { subject: routineDraftConnectorSubject.trim() }
                          : {}),
                        ...(routineDraftConnectorService === "gmail" &&
                        routineDraftConnectorQuery.trim()
                          ? { query: routineDraftConnectorQuery.trim() }
                          : {}),
                        ...(routineDraftConnectorService === "google-calendar" &&
                        routineDraftCalendarId.trim()
                          ? { calendarId: routineDraftCalendarId.trim() }
                          : {}),
                      },
                    }
                  : {}),
          onError: routineDraftOnError,
        },
      });
      setEditingRoutineId("");
      await loadAutomations();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function updateRoutine(
    routine: RoutineItem,
    update: { enabled?: boolean; delete?: boolean; test?: boolean },
  ) {
    try {
      if (update.test) {
        if (
          !(await requestConfirmation(
            `Run “${routine.name}” now?`,
            "This runs its skill immediately and may perform configured external actions.",
            "Run now",
          ))
        )
          return;
        await window.agentOS.apiRequest({
          baseUrl,
          token,
          path: `/v1/routines/${routine.id}/test`,
          method: "POST",
        });
      } else if (update.delete) {
        if (
          !(await requestConfirmation(
            `Delete “${routine.name}”?`,
            "This removes the routine and its run history.",
            "Delete routine",
            true,
          ))
        )
          return;
        await window.agentOS.apiRequest({
          baseUrl,
          token,
          path: `/v1/routines/${routine.id}`,
          method: "DELETE",
        });
      } else {
        await window.agentOS.apiRequest({
          baseUrl,
          token,
          path: `/v1/routines/${routine.id}`,
          method: "PATCH",
          body: { enabled: update.enabled },
        });
      }
      await loadAutomations();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadRoutineHistory(routine: RoutineItem) {
    try {
      const history = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/routines/${routine.id}/history`,
      })) as RoutineRunItem[];
      setRoutineHistory((previous) => ({ ...previous, [routine.id]: history }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadConnectors() {
    try {
      const [rows, mcpRows] = (await Promise.all([
        window.agentOS.apiRequest({ baseUrl, token, path: "/v1/connectors" }),
        window.agentOS.apiRequest({ baseUrl, token, path: "/v1/connectors/mcp" }),
      ])) as [ConnectorItem[], McpServerItem[]];
      setConnectorItems(rows);
      setMcpItems(mcpRows);
      showWorkspace("connectors");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadWebhooks() {
    try {
      const [subscriptions, deliveries] = (await Promise.all([
        window.agentOS.apiRequest({ baseUrl, token, path: "/v1/webhook-subscriptions" }),
        window.agentOS.apiRequest({ baseUrl, token, path: "/v1/webhook-deliveries?limit=100" }),
      ])) as [WebhookSubscriptionItem[], WebhookDeliveryItem[]];
      setWebhookSubscriptions(subscriptions);
      setWebhookDeliveries(deliveries);
      showWorkspace("webhooks");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadSubagents(open = true) {
    try {
      const rows = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/subagents",
      })) as SubagentItem[];
      setSubagentItems(rows);
      if (open) showWorkspace("subagents");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function cancelSubagent(item: SubagentItem) {
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/subagents/${encodeURIComponent(item.id)}/cancel`,
        method: "POST",
      });
      await loadSubagents(false);
      setNotice("Cancellation requested.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      await loadSubagents(false);
    }
  }

  async function steerSubagent(item: SubagentItem) {
    const message = subagentSteering[item.id]?.trim();
    if (!message) return;
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/subagents/${encodeURIComponent(item.id)}/steer`,
        method: "POST",
        body: { message },
      });
      setSubagentSteering((current) => ({ ...current, [item.id]: "" }));
      await loadSubagents(false);
      setNotice("Guidance sent to the subagent.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      await loadSubagents(false);
    }
  }

  async function createWebhook(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const created = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/webhook-subscriptions",
        method: "POST",
        body: { url: webhookUrl.trim(), events: webhookEvents },
      })) as WebhookSubscriptionItem & { secret: string };
      setNewWebhookSecret(created.secret);
      setWebhookUrl("");
      await loadWebhooks();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function removeWebhook(subscription: WebhookSubscriptionItem) {
    if (
      !(await requestConfirmation(
        "Delete this webhook subscription?",
        subscription.url,
        "Delete webhook",
        true,
      ))
    )
      return;
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/webhook-subscriptions/${encodeURIComponent(subscription.id)}`,
        method: "DELETE",
      });
      await loadWebhooks();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function retryWebhookDelivery(delivery: WebhookDeliveryItem) {
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/webhook-deliveries/${encodeURIComponent(delivery.id)}/retry`,
        method: "POST",
      });
      await loadWebhooks();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function addMcpServer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/connectors/mcp",
        method: "POST",
        body: {
          name: mcpName.trim(),
          url: mcpUrl.trim(),
          ...(mcpApiKey ? { apiKey: mcpApiKey } : {}),
        },
      });
      setMcpName("");
      setMcpUrl("");
      setMcpApiKey("");
      await loadConnectors();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function removeMcpServer(server: McpServerItem) {
    if (
      !(await requestConfirmation(
        `Remove “${server.name}”?`,
        "The agent will no longer be able to call this server's tools.",
        "Remove server",
        true,
      ))
    )
      return;
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/connectors/mcp/${server.id}`,
        method: "DELETE",
      });
      await loadConnectors();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function connectService(
    service: "gmail" | "google-calendar" | "google-drive" | "microsoft" | "salesforce",
  ) {
    try {
      await window.agentOS.connectService(baseUrl, token, service);
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const rows = (await window.agentOS.apiRequest({
          baseUrl,
          token,
          path: "/v1/connectors",
        })) as ConnectorItem[];
        setConnectorItems(rows);
        const connected =
          service === "microsoft"
            ? rows.some((row) => row.service === "microsoft")
            : rows.some((row) => row.service === service);
        if (connected) return;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveRetainData(next: boolean) {
    if (!botId) return;
    setRetainData(next);
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}`,
        method: "PATCH",
        body: { retainData: next },
      });
    } catch (err) {
      setRetainData(!next);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function toggleRecording() {
    if (!botId) {
      setError("Select a bot before recording a browser task.");
      return;
    }
    try {
      if (!recording) {
        await window.agentOS.apiRequest({
          baseUrl,
          token,
          path: `/v1/bots/${encodeURIComponent(botId)}/browser-recording/start`,
          method: "POST",
        });
        setRecording(true);
        return;
      }
      const stopped = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${encodeURIComponent(botId)}/browser-recording/stop`,
        method: "POST",
      })) as { events: unknown[] };
      setRecording(false);
      const draft = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/skills/draft",
        method: "POST",
        body: { events: stopped.events },
      })) as {
        name: string;
        description: string;
        steps: Array<{ instruction: string; approvalRequired?: boolean }>;
      };
      setTaughtDraft({
        name: draft.name,
        description: draft.description,
        steps: draft.steps.map((step) => ({
          id: crypto.randomUUID(),
          instruction: step.instruction,
          approvalRequired: step.approvalRequired ?? false,
          onError: "stop" as const,
          maxAttempts: 3,
          customPrompt: "",
        })),
      });
      showWorkspace("automation");
    } catch (err) {
      setRecording(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveTaughtDraft() {
    if (
      !taughtDraft?.name.trim() ||
      !taughtDraft.steps.length ||
      taughtDraft.steps.some(
        (step) => !step.instruction.trim() || step.instruction.trim().length > 4000,
      ) ||
      taughtDraft.description.length > 2000
    ) {
      setError("Add a name, description under 2,000 characters, and 1–20 valid steps.");
      return;
    }
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/skills",
        method: "POST",
        body: {
          name: taughtDraft.name.trim(),
          description: taughtDraft.description.trim(),
          steps: taughtDraft.steps.map((step) => ({
            instruction: step.instruction.trim(),
            approvalRequired: step.approvalRequired,
          })),
        },
      });
      setTaughtDraft(null);
      await loadAutomations();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function testSkill(skill: SkillItem) {
    const targetBotId = skill.ownerBotId || botId;
    if (!targetBotId) {
      setError("Select a bot before testing this skill.");
      return;
    }
    if (
      !(await requestConfirmation(
        `Test “${skill.name}” now?`,
        "The run uses real tools and can change files, websites, and connected services.",
        "Start test",
      ))
    )
      return;
    try {
      const started = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/skills/${encodeURIComponent(skill.id)}/test`,
        method: "POST",
        body: { botId: targetBotId },
      })) as { runId: string; status: string };
      setSkillTests((current) => ({
        ...current,
        [skill.id]: { runId: started.runId, status: started.status },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function refreshSkillTest(skill: SkillItem) {
    const current = skillTests[skill.id];
    if (!current) return;
    try {
      const status = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/skills/${encodeURIComponent(skill.id)}/test/${encodeURIComponent(current.runId)}`,
      })) as { runId: string; status: string };
      setSkillTests((previous) => ({
        ...previous,
        [skill.id]: { runId: status.runId, status: status.status },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function disconnectService(service: string) {
    if (
      !(await requestConfirmation(
        `Disconnect ${service}?`,
        "DeadLetterBot will remove the saved connection and ask the provider to revoke access.",
        "Disconnect",
        true,
      ))
    )
      return;
    try {
      const result = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/connectors/${service}`,
        method: "DELETE",
      })) as { disconnected?: boolean; providerRevocation?: "succeeded" | "failed" | "skipped" };
      if (result.providerRevocation === "failed" || result.providerRevocation === "skipped") {
        setError(
          `${service} was disconnected locally, but provider revocation ${result.providerRevocation === "failed" ? "failed" : "was unavailable"}. Revoke the app's access in your provider account settings.`,
        );
      }
      await loadConnectors();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function editMemory(memory: MemoryEntry) {
    setMemoryEditTarget(memory);
    setMemoryEditDraft(memory.content);
  }

  async function saveMemoryEdit(event: React.FormEvent) {
    event.preventDefault();
    const memory = memoryEditTarget;
    const content = memoryEditDraft.trim();
    if (!memory || !content || content === memory.content) {
      setMemoryEditTarget(null);
      return;
    }
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}/memory/${memory.id}`,
        method: "PATCH",
        body: { content },
      });
      setMemoryEditTarget(null);
      await loadMemories();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function loadMemoryEvidence(memory: MemoryEntry) {
    if (memoryEvidence[memory.id]) {
      setMemoryEvidence((entries) => {
        const next = { ...entries };
        delete next[memory.id];
        return next;
      });
      return;
    }
    try {
      const entries = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${encodeURIComponent(botId)}/memory/${encodeURIComponent(memory.id)}/evidence`,
      })) as MemoryEvidenceEntry[];
      setMemoryEvidence((old) => ({ ...old, [memory.id]: entries }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function deleteMemory(memory: MemoryEntry) {
    if (
      !(await requestConfirmation(
        "Delete this memory?",
        "The agent will no longer use this fact as context.",
        "Delete memory",
        true,
      ))
    )
      return;
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}/memory/${memory.id}`,
        method: "DELETE",
      });
      await loadMemories();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function resolveMemoryReview(
    suggestion: MemoryReviewSuggestion,
    action: "accept" | "reject",
  ) {
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}/memory/reviews/${suggestion.id}`,
        method: "POST",
        body: { action },
      });
      await loadMemories();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      await loadMemories();
    }
  }

  async function exportMemories() {
    try {
      const exportData = await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}/memory/export`,
      });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" }),
      );
      link.download = `agentos-memory-${botId}.json`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function uploadChip(id: string, file: File) {
    if (!botId || !token) return;
    try {
      const stored = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}/attachments`,
        method: "POST",
        body: {
          name: file.name || "Pasted image",
          mimeType: file.type || "application/octet-stream",
          dataBase64: await fileToBase64(file),
        },
      })) as PendingAttachment;
      retryFiles.current.delete(id);
      setPendingFiles((current) =>
        current.map((item) =>
          item.id === id
            ? {
                ...item,
                ...stored,
                kind: item.kind,
                previewUrl: item.previewUrl,
                status: "ready",
                error: undefined,
              }
            : item,
        ),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPendingFiles((current) =>
        current.map((item) =>
          item.id === id ? { ...item, status: "error", error: message } : item,
        ),
      );
    }
  }

  async function addDroppedFiles(files: FileList | File[]) {
    if (!botId || !token) {
      setError("Connect and choose a bot before attaching files.");
      return;
    }
    let used = pendingFiles.reduce((sum, file) => sum + file.sizeBytes, 0);
    for (const file of Array.from(files)) {
      const name = file.name || "Pasted image";
      const reason = attachmentRejectReason(name, file.size, used);
      if (reason) {
        setError(reason);
        if (reason.includes("25 MB")) break;
        continue;
      }
      used += file.size;
      const id = crypto.randomUUID();
      const previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
      retryFiles.current.set(id, file);
      setPendingFiles((current) => [
        ...current,
        {
          id,
          name,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
          uri: "",
          kind: previewUrl ? "image" : "file",
          previewUrl,
          status: "uploading",
        },
      ]);
      void uploadChip(id, file);
    }
  }

  function addTextChip(text: string) {
    const id = crypto.randomUUID();
    setPendingFiles((current) => [
      ...current,
      {
        id,
        name: pastedTextLabel(text),
        mimeType: "text/plain",
        sizeBytes: new Blob([text]).size,
        uri: "",
        kind: "text",
        text,
        lineCount: lineCount(text),
        status: "ready",
      },
    ]);
  }

  function addLinkChip(url: string) {
    const id = crypto.randomUUID();
    setPendingFiles((current) => [
      ...current,
      {
        id,
        name: hostFromUrl(url),
        mimeType: "text/uri-list",
        sizeBytes: url.length,
        uri: "",
        kind: "link",
        text: url,
        status: "ready",
      },
    ]);
  }

  function removeChip(id: string) {
    setPendingFiles((current) => {
      const chip = current.find((item) => item.id === id);
      if (chip?.previewUrl) URL.revokeObjectURL(chip.previewUrl);
      return current.filter((item) => item.id !== id);
    });
    retryFiles.current.delete(id);
  }

  const inspectorRunRef = useRef("");
  useEffect(() => {
    if (!activeRun) setInspectorDismissed(false);
    else if (!inspectorRunRef.current) setRightTab("activity");
    inspectorRunRef.current = activeRun;
  }, [activeRun]);

  useEffect(() => {
    setTurnDurationMs(undefined);
  }, [conversationId]);

  useEffect(() => {
    if (!activeRun) {
      setElapsedLabel("");
      return;
    }
    const tick = () => {
      const start = runStartedAt.current || Date.now();
      const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000));
      const minutes = Math.floor(seconds / 60);
      setElapsedLabel(`${minutes}:${String(seconds % 60).padStart(2, "0")}`);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [activeRun]);

  useEffect(() => {
    if (activeRun) return;
    const next = queuedRef.current;
    if (!next) return;
    queuedRef.current = null;
    setQueuedFollowUp(null);
    void dispatchPromptRef.current(next.prompt, next.attachments);
  }, [activeRun]);

  function stopActiveRun(agentId = botId) {
    queuedRef.current = null;
    setQueuedFollowUp(null);
    if (!activeRun || !agentId) return;
    if (activeRun === "pending") {
      pendingStopRef.current = agentId;
      setAgentActivity("Stopping…");
      return;
    }
    void window.agentOS.send({
      type: "interrupt",
      agentId,
      runId: activeRun,
    });
  }

  async function dispatchPrompt(prompt: string, attachments: PendingAttachment[]) {
    if (sendingPrompt || status !== "connected") return;
    const outgoing = withComposerMode(composeOutgoingPrompt(prompt, attachments), composerSurface);
    const uploaded = attachments
      .filter((file) => file.uri && file.kind !== "text" && file.kind !== "link")
      .map(({ id, name, mimeType, sizeBytes, uri }) => ({ id, name, mimeType, sizeBytes, uri }));
    if (attachments.some((file) => file.status === "uploading")) {
      setError("Wait for the attachment to finish uploading.");
      return;
    }
    const agentId = botIdRef.current;
    if ((!outgoing && uploaded.length === 0) || !agentId) return;
    const visible = visibleOutgoingText(prompt, attachments) || outgoing;
    const optimisticMessageId = crypto.randomUUID();
    const nonce = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    setItems((old) => [
      ...old,
      {
        id: optimisticMessageId,
        role: "user",
        content: visible,
        agentId,
        nonce,
        createdAt,
      },
    ]);
    setDraft("");
    setPendingFiles([]);
    setError("");
    setTurnError("");
    setTurnStopped(false);
    setTurnDurationMs(undefined);
    setAgentActivity("Thinking…");
    setPerfLive(runRecorder.current.start(outgoing));
    setActiveRun((current) => current || "pending");
    if (!runStartedAt.current) runStartedAt.current = Date.now();
    setSendingPrompt(true);
    try {
      await window.agentOS.send({
        type: "sendPrompt",
        agentId,
        prompt: outgoing,
        attachments: uploaded,
        nonce,
        ...(conversationId ? { conversationId } : {}),
        ...(composerSurface === "chat" ? {} : { routingOptions: { surface: composerSurface } }),
      });
      if (conversationId) {
        setConversations((rows) => {
          const next = rows.map((row) =>
            row.id === conversationId
              ? {
                  ...row,
                  updatedAt: createdAt,
                }
              : row,
          );
          return next.sort(
            (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
          );
        });
      }
    } catch (err) {
      setItems((old) => old.filter((item) => item.id !== optimisticMessageId));
      setDraft((current) => current || prompt);
      setPendingFiles((current) => (current.length ? current : attachments));
      setError(err instanceof Error ? err.message : String(err));
      setAgentActivity("");
      pendingStopRef.current = "";
      setActiveRun((current) => (current === "pending" ? "" : current));
      runStartedAt.current = 0;
    } finally {
      setSendingPrompt(false);
    }
  }

  dispatchPromptRef.current = dispatchPrompt;

  async function sendPrompt(event: React.FormEvent) {
    event.preventDefault();
    if (sendingPrompt) return;
    if (status !== "connected") return;
    const prompt = draft.trim();
    const attachments = pendingFiles;
    if ((!prompt && attachments.length === 0) || !botId) return;
    if (activeRun) {
      queuedRef.current = { prompt, attachments };
      setQueuedFollowUp({ prompt, attachments });
      setDraft("");
      setPendingFiles([]);
      return;
    }
    await dispatchPrompt(prompt, attachments);
  }

  async function refreshConversations(forBotId = botId): Promise<ConversationListItem[]> {
    if (!forBotId || !token || !baseUrl) {
      setConversations([]);
      return [];
    }
    const result = await window.agentOS.apiRequest({
      baseUrl,
      token,
      path: `/v1/conversations?botId=${encodeURIComponent(forBotId)}`,
    });
    const rows = parseConversationList(result);
    setConversations(rows);
    return rows;
  }

  function cacheCurrentConversation() {
    if (!conversationId) return;
    conversationCacheRef.current.set(conversationId, {
      items,
      scrollTop: scrollRef.current?.scrollTop ?? 0,
    });
  }

  async function selectConversation(nextId: string) {
    if (!nextId || nextId === conversationId) {
      showWorkspace("chat");
      return;
    }
    jumpQueryRef.current = botQuery.trim();
    setTurnError("");
    cacheCurrentConversation();
    const cached = conversationCacheRef.current.get(nextId);
    if (cached) setItems(cached.items);
    setConversationId(nextId);
    setUnreadChats((ids) => ids.filter((item) => item !== nextId));
    showWorkspace("chat");
  }

  async function createNewChat() {
    if (!botId || !token) return;
    cacheCurrentConversation();
    try {
      const created = await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: "/v1/conversations",
        method: "POST",
        body: { botId },
      });
      const row = parseConversation(created);
      if (!row) throw new Error("Could not create chat");
      setConversations((rows) => [row, ...rows.filter((item) => item.id !== row.id)]);
      conversationCacheRef.current.set(row.id, { items: [], scrollTop: 0 });
      setItems([]);
      setDraft("");
      setPendingFiles([]);
      setAgentActivity("");
      setActiveRun("");
      setConversationId(row.id);
      showWorkspace("chat");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function branchFromMessage(item: ChatItem) {
    const text = item.content;
    if (!conversationId || !item.runId || !token || !botId) {
      setDraft(text);
      composerRef.current?.focus();
      return;
    }
    try {
      const created = await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/conversations/${encodeURIComponent(conversationId)}/fork`,
        method: "POST",
        body: { runId: item.runId },
      });
      const row = parseConversation(created);
      if (!row) throw new Error("Could not branch this chat");
      cacheCurrentConversation();
      setConversations((rows) => [row, ...rows.filter((existing) => existing.id !== row.id)]);
      conversationCacheRef.current.set(row.id, { items: [], scrollTop: 0 });
      setItems([]);
      setDraft(text);
      setPendingFiles([]);
      setTurnError("");
      setAgentActivity("");
      setActiveRun("");
      setConversationId(row.id);
      showWorkspace("chat");
      window.setTimeout(() => composerRef.current?.focus(), 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDraft(text);
      composerRef.current?.focus();
    }
  }

  async function renameConversation(id: string, title: string): Promise<boolean> {
    if (!token) return false;
    try {
      const updated = await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/conversations/${encodeURIComponent(id)}`,
        method: "PATCH",
        body: { title },
      });
      const row = parseConversation(updated);
      if (!row) return false;
      setConversations((rows) => rows.map((item) => (item.id === id ? row : item)));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  async function deleteConversation(id: string) {
    if (!token) return;
    const confirmed = await requestConfirmation(
      "Delete chat?",
      "This permanently deletes the conversation and its turns.",
      "Delete chat",
      true,
    );
    if (!confirmed) return;
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/conversations/${encodeURIComponent(id)}`,
        method: "DELETE",
      });
      conversationCacheRef.current.delete(id);
      const remaining = conversations.filter((row) => row.id !== id);
      setConversations(remaining);
      if (conversationId === id) {
        const next = remaining[0];
        if (next) {
          setConversationId(next.id);
        } else {
          await createNewChat();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function openLocalSettings() {
    if (!botId) return;
    try {
      const bot = (await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}`,
      })) as Bot;
      const policy = isLocalPolicy(bot.localMachineAccess)
        ? bot.localMachineAccess
        : "always_allow";
      setLocalAccess(policy);
      localStorage.setItem(`localMachineAccess:${botId}`, policy);
      await window.agentOS.setLocalPolicy(botId, policy);
      showWorkspace("local");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveLocalAccess(policy: LocalPolicy) {
    if (!botId) return;
    setLocalAccess(policy);
    try {
      await window.agentOS.apiRequest({
        baseUrl,
        token,
        path: `/v1/bots/${botId}`,
        method: "PATCH",
        body: { tools: { localMachineAccess: policy } },
      });
      localStorage.setItem(`localMachineAccess:${botId}`, policy);
      await window.agentOS.setLocalPolicy(botId, policy);
      setBots((current) =>
        current.map((bot) => (bot.id === botId ? { ...bot, localMachineAccess: policy } : bot)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function replyLocal(decision: "allow" | "deny" | "allow_session") {
    const frame = pendingLocal;
    if (!frame) return;
    setPendingLocal(null);
    try {
      await window.agentOS.replyLocalExec(decision, frame);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function returnControl() {
    if (!handoff) return;
    try {
      await window.agentOS.send({
        type: "returnToBot",
        agentId: handoff.agentId,
        runId: handoff.runId,
      });
      setScreenMode(null);
      setHandoff(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function decide(item: ChatItem, decision: "allow_once" | "deny" | "always_allow") {
    if (!item.runId || !item.approval) return;
    try {
      await window.agentOS.send({
        type: "approve",
        agentId: item.agentId ?? botId,
        runId: item.runId,
        actionId: item.approval.actionId,
        decision,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setItems((old) =>
      old.map((x) =>
        x.id === item.id
          ? { ...x, approval: undefined, content: `${x.content}\nDecision: ${decision}` }
          : x,
      ),
    );
  }

  function showWorkspace(
    next:
      | "chat"
      | "memory"
      | "security"
      | "automation"
      | "connectors"
      | "webhooks"
      | "subagents"
      | "local"
      | "model"
      | "pet"
      | "settings",
  ) {
    setMemoryOpen(next === "memory");
    setSecurityOpen(next === "security");
    setAutomationOpen(next === "automation");
    setConnectorOpen(next === "connectors");
    setWebhookOpen(next === "webhooks");
    setSubagentOpen(next === "subagents");
    setLocalOpen(next === "local");
    setModelOpen(next === "model");
    setPetOpen(next === "pet");
    setSettingsOpen(next === "settings");
    setConnectOpen(false);
    if (next === "chat") {
      setScreenMode((mode) => mode ?? "view");
      shouldAutoScrollRef.current = true;
      setShowJumpToLatest(false);
      requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (node) node.scrollTop = node.scrollHeight;
      });
    } else {
      setScreenMode((mode) => (mode === "handoff" ? mode : null));
    }
  }

  function handleConversationScroll() {
    const node = scrollRef.current;
    if (!node) return;
    const atLatest = node.scrollHeight - node.scrollTop - node.clientHeight <= 80;
    shouldAutoScrollRef.current = atLatest;
    setShowJumpToLatest(!atLatest);
  }

  function jumpToLatest() {
    shouldAutoScrollRef.current = true;
    setShowJumpToLatest(false);
    const node = scrollRef.current;
    if (node) node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }

  const selectedBot = bots.find((bot) => bot.id === botId);
  const hostLink = {
    socketConnected: status === "connected",
    gateway: hostState?.gateway ?? "offline",
    gatewayDetail: hostState?.gatewayDetail,
    helper: hostState?.helper ?? "unknown",
    helperError: hostState?.helperError,
    phase: hostState?.phase ?? "off",
    optedIn: hostState?.optedIn === true,
  } as const;
  const settingsHostStatus = hostControlStatus({
    ...hostLink,
    scope: "account",
    hostMaster: bots.some((bot) => bot.hostMaster),
  });
  const chatHostStatus = hostControlStatus({
    ...hostLink,
    scope: "bot",
    hostMaster: selectedBot?.hostMaster === true,
  });
  async function applyHostFix(fix: HostFix) {
    if (fix === "master" && botId) {
      await setBotMaster(botId, true);
      return;
    }
    if (fix === "opt-in") {
      setHostOptIn(true);
      return;
    }
    if (fix === "connect") {
      setConnectOpen(true);
      return;
    }
    if (fix === "resume") {
      try {
        setHostState(await window.agentOS.host.resume());
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    try {
      setHostState(await window.agentOS.host.retry());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  const workspace = settingsOpen
    ? "settings"
    : webhookOpen
      ? "webhooks"
      : subagentOpen
        ? "subagents"
        : securityOpen
          ? "security"
          : connectorOpen
            ? "connectors"
            : automationOpen
              ? "automation"
              : memoryOpen
                ? "memory"
                : localOpen
                  ? "local"
                  : petOpen
                    ? "pet"
                    : modelOpen
                      ? "model"
                      : "chat";
  const workspaceTitle =
    workspace === "settings"
      ? "Settings"
      : workspace === "memory"
        ? "Memory"
        : workspace === "security"
          ? "Security & approvals"
          : workspace === "automation"
            ? "Skills & routines"
            : workspace === "connectors"
              ? "Connectors"
              : workspace === "webhooks"
                ? "Webhooks"
                : workspace === "subagents"
                  ? "Subagents"
                  : workspace === "local"
                    ? "This computer"
                    : workspace === "model"
                      ? "Model & privacy"
                      : workspace === "pet"
                        ? "Companion"
                        : (selectedBot?.name ?? "Choose a bot");
  const headerTitle = workspace === "chat" ? (selectedBot?.name ?? workspaceTitle) : workspaceTitle;
  const runPrompt = lastUserText(items);
  const runSteps = stepsSinceLastUser(items);
  const planDone = livePlan.filter((step) => step.state === "completed").length;
  const stepLabel = livePlan.length
    ? `${planDone} of ${livePlan.length} steps`
    : `${runSteps} ${runSteps === 1 ? "step" : "steps"}`;
  const runModel = inferenceModel.trim() || modelLabelFor(selectedBot);
  const showRunCard =
    Boolean(activeRun) || (typeof turnDurationMs === "number" && runPrompt.length > 0);
  const rightCollapsed = !inspectorIsOpen({
    preference: inspectorPreference,
    running: Boolean(activeRun),
    dismissed: inspectorDismissed,
  });

  function hideInspectorPanel() {
    const next = hideInspector({
      preference: inspectorPreference,
      running: Boolean(activeRun),
    });
    setInspectorPreference(next.preference);
    setInspectorDismissed(next.dismissed);
  }

  function showInspectorPanel() {
    const next = showInspector({
      preference: inspectorPreference,
      running: Boolean(activeRun),
    });
    setInspectorPreference(next.preference);
    setInspectorDismissed(next.dismissed);
  }

  function toggleRunPause() {
    if (!activeRun || !botId) return;
    const next = !pausedRun;
    setPausedRun(next);
    void window.agentOS.send({
      type: next ? "pause" : "resume",
      agentId: botId,
      runId: activeRun,
    });
  }

  const primaryNavItems = [
    {
      id: "chat",
      label: "Chat",
      tooltip: "Chat",
      icon: <MessageSquare className="glyph" aria-hidden="true" />,
      disabled: false,
      onClick: () => showWorkspace("chat"),
    },
    {
      id: "memory",
      label: "Memory",
      tooltip: "Memory",
      icon: <Bookmark className="glyph" aria-hidden="true" />,
      disabled: !botId,
      onClick: () => void loadMemories(),
    },
    {
      id: "settings",
      label: "Settings",
      tooltip: "Basic settings",
      icon: <Settings2 className="glyph" aria-hidden="true" />,
      disabled: false,
      onClick: () => showWorkspace("settings"),
    },
  ];

  const moreNavItems = [
    {
      id: "automation",
      label: "Automations",
      tooltip: "Automations",
      icon: <ListChecks className="glyph" aria-hidden="true" />,
      disabled: !token,
      onClick: () => void loadAutomations(),
    },
    {
      id: "security",
      label: "Security",
      tooltip: "Security & approvals",
      icon: <ShieldCheck className="glyph" aria-hidden="true" />,
      disabled: !botId || !token,
      onClick: () => void loadSecuritySettings(),
    },
    {
      id: "model",
      label: "Model",
      tooltip: "Model settings",
      icon: <BrainCircuit className="glyph" aria-hidden="true" />,
      disabled: !botId,
      onClick: () => void loadInferenceSettings(),
    },
    {
      id: "connectors",
      label: "Connectors",
      tooltip: "Connectors",
      icon: <Link2 className="glyph" aria-hidden="true" />,
      disabled: !token,
      onClick: () => void loadConnectors(),
    },
    {
      id: "webhooks",
      label: "Webhooks",
      tooltip: "Webhooks",
      icon: <Webhook className="glyph" aria-hidden="true" />,
      disabled: !token,
      onClick: () => void loadWebhooks(),
    },
    {
      id: "subagents",
      label: "Subagents",
      tooltip: "Subagents",
      icon: <GitFork className="glyph" aria-hidden="true" />,
      disabled: !token,
      onClick: () => void loadSubagents(),
    },
    {
      id: "local",
      label: "Local shell",
      tooltip: "Shell commands on this PC",
      icon: <Computer className="glyph" aria-hidden="true" />,
      disabled: !botId,
      onClick: () => void openLocalSettings(),
    },
    {
      id: "pet",
      label: "Companion",
      tooltip: "Companion settings",
      icon: <Cloud className="glyph" aria-hidden="true" />,
      disabled: false,
      onClick: () => showWorkspace("pet"),
    },
  ];

  const toggleScreen = () => {
    if (!botId || screenMode === "handoff") return;
    setScreenMode((mode) => (mode === "view" || mode === "control" ? null : "view"));
  };

  async function clearChat() {
    if (conversationId) {
      await deleteConversation(conversationId);
      return;
    }
    await createNewChat();
  }

  const allNavItems = [...primaryNavItems, ...moreNavItems];
  shortcutActionsRef.current = Object.fromEntries(
    allNavItems.map((item, index) => [
      String(index + 1),
      () => {
        if (!item.disabled) item.onClick();
      },
    ]),
  );
  shortcutActionsRef.current.screen = toggleScreen;
  shortcutActionsRef.current.newChat = () => {
    void createNewChat();
  };
  shortcutActionsRef.current.newBot = () => {
    setBotDraftName("");
    setBotDraftOpen(true);
  };
  selectBotRef.current = (id: string) => {
    cacheCurrentConversation();
    setBotId(id);
    setConversationId("");
    showWorkspace("chat");
  };
  onRunSettledRef.current = () => {
    const id = conversationId;
    if (document.hidden && id) {
      setUnreadChats((ids) => (ids.includes(id) ? ids : [...ids, id]));
    }
    if (!id || !token || titledChatsRef.current.has(id)) return;
    const row = conversations.find((item) => item.id === id);
    if (!row || row.titleSource === "user") return;
    const title = chatTitleFromPrompt(lastUserText(items));
    if (!title || title === "New chat" || title === row.title) return;
    titledChatsRef.current.add(id);
    void renameConversation(id, title).then((ok) => {
      if (!ok) titledChatsRef.current.delete(id);
    });
  };
  const commands = [
    ...allNavItems.flatMap((item, index) =>
      item.disabled
        ? []
        : [
            {
              id: `page:${item.id}`,
              label: item.label,
              group: "Pages",
              shortcut: index < 9 ? `Ctrl+Alt+${index + 1}` : undefined,
              run: item.onClick,
            },
          ],
    ),
    ...orderByIds(
      bots,
      (() => {
        try {
          return parseAgentOrder(localStorage.getItem("agentos:agent-order"));
        } catch {
          return [];
        }
      })(),
    ).map((bot, index) => ({
      id: `bot:${bot.id}`,
      label: bot.name,
      group: "Bots",
      shortcut: index < 9 ? `Ctrl+${index + 1}` : undefined,
      run: () => selectBotRef.current(bot.id),
    })),
    {
      id: "toggle-right",
      label: rightCollapsed ? "Show agent panel" : "Hide agent panel",
      group: "Actions",
      run: () => (rightCollapsed ? showInspectorPanel() : hideInspectorPanel()),
    },
    {
      id: "new-chat",
      label: "New chat",
      group: "Actions",
      shortcut: "Ctrl+N",
      run: () => {
        void createNewChat();
      },
    },
    ...(botId
      ? [
          {
            id: "screen",
            label: t(screenActive ? "hideScreen" : "showScreen"),
            group: "Actions",
            shortcut: "Ctrl+Shift+S",
            run: toggleScreen,
          },
        ]
      : []),
    ...(token
      ? [
          {
            id: "new-bot",
            label: t("newBot"),
            group: "Actions",
            shortcut: "Ctrl+Shift+N",
            run: () => {
              setBotDraftName("");
              setBotDraftOpen(true);
            },
          },
          {
            id: "new-routine",
            label: "New routine",
            group: "Actions",
            run: () => openRoutineCreate("cron"),
          },
          {
            id: "toggle-theme",
            label: "Toggle theme",
            group: "Actions",
            run: () => theme.cycle(),
          },
        ]
      : []),
  ];

  useEffect(() => {
    if (workspace !== "subagents" || !signedIn || !token) return;
    const pull = () => {
      if (document.hidden) return;
      void window.agentOS
        .apiRequest({ baseUrl, token, path: "/v1/subagents" })
        .then((rows) => setSubagentItems(rows as SubagentItem[]))
        .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
    };
    const timer = window.setInterval(pull, 15_000);
    document.addEventListener("visibilitychange", pull);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", pull);
    };
  }, [workspace, signedIn, token, baseUrl]);

  const computerInMain =
    screenMode === "control" ||
    screenMode === "handoff" ||
    (screenMode === "view" &&
      (screenPresentation === "fullscreen" || screenPresentation === "expanded"));

  // Composer is in-flow; keep a fixed ~16px gap under messages (no dock-height padding).

  type SpeechSession = {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    start: () => void;
    stop: () => void;
    onresult:
      | ((event: {
          resultIndex: number;
          results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } } | undefined>;
        }) => void)
      | null;
    onerror: (() => void) | null;
    onend: (() => void) | null;
  };

  const composerToken = activeToken(draft, caret);
  const mentionOptions = [
    ...bots.map((bot) => ({ id: `agent:${bot.id}`, label: bot.name, hint: "Agent" })),
    ...items
      .filter((item) => item.file)
      .map((item) => ({
        id: `file:${item.file?.attachmentId}`,
        label: item.file?.name ?? "File",
        hint: "File",
      })),
    ...pendingFiles
      .filter((file) => file.kind === "file" || file.kind === "image")
      .map((file) => ({ id: `chip:${file.id}`, label: file.name, hint: "File" })),
  ];
  const suggestions: ComposerSuggestion[] = composerToken
    ? composerToken.kind === "slash"
      ? filterSlash(composerToken.query)
      : filterMentions(composerToken.query, mentionOptions)
    : [];
  const suggestionPick = Math.min(suggestIndex, Math.max(0, suggestions.length - 1));

  function chooseSuggestion(item: ComposerSuggestion) {
    if (!composerToken) return;
    const next = applyToken(draft, composerToken, caret, item.insert);
    setDraft(next.text);
    setCaret(next.caret);
    setSuggestIndex(0);
    if (item.action === "computer") {
      surfaceTouched.current = true;
      setComposerSurface("host");
    }
    if (item.action === "routine") showWorkspace("automation");
    if (item.action === "model") showWorkspace("model");
    if (item.action === "clear") void clearChat();
  }

  function stopVoice() {
    speechRef.current?.stop();
    speechRef.current = null;
    if (voiceFrame.current) cancelAnimationFrame(voiceFrame.current);
    voiceFrame.current = 0;
    setListening(false);
    setVoiceInterim("");
    setVoiceLevels([0, 0, 0, 0, 0]);
  }

  async function toggleVoice() {
    if (listening) {
      stopVoice();
      return;
    }
    const host = window as Window & {
      SpeechRecognition?: new () => SpeechSession;
      webkitSpeechRecognition?: new () => SpeechSession;
    };
    const Ctor = host.SpeechRecognition ?? host.webkitSpeechRecognition;
    if (!Ctor) {
      if (!botIdRef.current) {
        setNotice("Connect and choose a bot before starting voice steering.");
        return;
      }
      try {
        const controller = await startVoiceSteerController({
          agentId: botIdRef.current,
          getActiveRunId: () =>
            activeRunRef.current && activeRunRef.current !== "pending"
              ? activeRunRef.current
              : undefined,
          sendFrame: (frame) => window.agentOS.send(frame),
          onSpeechStateChange: (speaking) => {
            setVoiceInterim(speaking ? "Listening…" : "");
            setVoiceLevels(speaking ? [0.4, 0.85, 0.65, 0.9, 0.5] : [0, 0, 0, 0, 0]);
          },
        });
        speechRef.current = { stop: () => controller.stop() };
        setListening(true);
      } catch {
        setNotice("Allow microphone access to use voice steering.");
      }
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 32;
      context.createMediaStreamSource(stream).connect(analyser);
      const bins = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(bins);
        setVoiceLevels([0, 1, 2, 3, 4].map((index) => (bins[index] ?? 0) / 255));
        voiceFrame.current = requestAnimationFrame(tick);
      };
      voiceFrame.current = requestAnimationFrame(tick);
      const stopMic = () => {
        stream.getTracks().forEach((track) => track.stop());
        void context.close();
      };
      speechRef.current = { stop: stopMic };
    } catch {
      setNotice("Allow the microphone to dictate into the composer.");
    }
    const session = new Ctor();
    session.continuous = true;
    session.interimResults = true;
    session.lang = "en-US";
    session.onresult = (event) => {
      let finalText = "";
      let interim = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const row = event.results[index];
        const said = row?.[0]?.transcript ?? "";
        if (row?.isFinal) finalText += said;
        else interim += said;
      }
      const cleanFinal = finalText.trim();
      if (cleanFinal) {
        if (activeRunRef.current && activeRunRef.current !== "pending" && botIdRef.current) {
          void window.agentOS.send({
            type: "voiceUtterance",
            agentId: botIdRef.current,
            runId: activeRunRef.current,
            utteranceId: crypto.randomUUID(),
            transcript: cleanFinal,
          });
        } else {
          setDraft((current) => (current ? `${current} ${cleanFinal}` : cleanFinal));
        }
      }
      setVoiceInterim(interim.trim());
    };
    session.onerror = () => setNotice("The microphone didn't start.");
    session.onend = () => setListening(false);
    const previousStop = speechRef.current?.stop;
    speechRef.current = {
      stop: () => {
        session.stop();
        previousStop?.();
      },
    };
    session.start();
    setListening(true);
  }

  const startPanelResize = (side: "left" | "right", event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    setPanelResizing(true);
    const startX = event.clientX;
    const start = side === "left" ? leftWidth : rightWidth;
    const onMove = (move: PointerEvent) => {
      const delta = move.clientX - startX;
      if (side === "left") {
        const next = Math.min(420, Math.max(72, start + delta));
        setLeftWidth(next);
        if (next <= 72) setSidebarCollapsed(true);
        else setSidebarCollapsed(false);
      } else {
        setRightWidth(Math.min(440, Math.max(320, start - delta)));
      }
    };
    const onUp = () => {
      setPanelResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div
      className={[
        "app-shell",
        sidebarCollapsed ? "is-sidebar-collapsed" : "",
        rightCollapsed ? "is-right-collapsed" : "is-right-open",
        panelResizing ? "is-resizing" : "",
        activeRun ? "is-agent-running" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={
        {
          ["--left-w" as string]: `${sidebarCollapsed ? 72 : leftWidth}px`,
          ["--right-w" as string]: `${rightWidth}px`,
          ["--agent-color" as string]: agentAccent(selectedBot?.name ?? "Agent"),
        } as React.CSSProperties
      }
    >
      <WindowTitlebar
        collapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
        onSearch={() => setCommandOpen(true)}
        onError={(err) => setError(err instanceof Error ? err.message : String(err))}
      />
      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} commands={commands} />
      {!signedIn && clerk?.enabled && (
        <AuthShell>
          <div className="auth-card">
            <h1>
              {clerk.signedIn
                ? "Signing you in"
                : clerkScreen === "in"
                  ? "Welcome back"
                  : "Create your account"}
            </h1>
            <p>
              {clerk.signedIn
                ? "One moment while we connect to your gateway."
                : clerk.loaded
                  ? "Sign in to reach your workspace. Connectors stay separate and are added later."
                  : "Preparing a secure sign-in…"}
            </p>
            {clerk.loaded && (
              <label htmlFor="agentos-control-01">
                Gateway
                <TextField.Root
                  id="agentos-control-01"
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  spellCheck={false}
                  autoComplete="url"
                  className="app-field"
                />
              </label>
            )}
            {clerk.loaded && !clerk.signedIn && (
              <>
                <React.Suspense fallback={<p>Loading secure sign-in…</p>}>
                  <ClerkAuthScreen mode={clerkScreen} />
                </React.Suspense>
                <AppButton
                  type="button"
                  className="auth-switch"
                  onClick={() => setClerkScreen((current) => (current === "in" ? "up" : "in"))}
                >
                  {clerkScreen === "in" ? "Create a new account" : "I already have an account"}
                </AppButton>
              </>
            )}
            {clerk.loaded && clerk.signedIn && <p>Checking the gateway session…</p>}
            {authError && (
              <p className="auth-error" role="alert">
                {authError}
              </p>
            )}
          </div>
        </AuthShell>
      )}
      {!signedIn && !clerk?.enabled && (
        <AuthShell>
          <form
            className="auth-card"
            onSubmit={(event) => {
              event.preventDefault();
              if (!sessionReady || authBusy) return;
              if (authMode === "create") void createAccount();
              else void connect();
            }}
          >
            <h1>{authMode === "create" ? "Create your account" : "Sign in"}</h1>
            <p>
              {!sessionReady
                ? "Opening your saved session…"
                : authMode === "create"
                  ? "Set up the first account on this gateway. You’ll stay signed in on this computer."
                  : "Paste the account token issued by your gateway."}
            </p>
            {sessionReady && authMode === "create" && (
              <>
                <label htmlFor="agentos-control-02">
                  Name
                  <TextField.Root
                    id="agentos-control-02"
                    ref={accountNameRef}
                    value={accountName}
                    onChange={(event) => setAccountName(event.target.value)}
                    placeholder="Your name"
                    maxLength={80}
                    autoComplete="name"
                    className="app-field"
                  />
                </label>
                <label htmlFor="agentos-control-03">
                  Email
                  <TextField.Root
                    id="agentos-control-03"
                    value={accountEmail}
                    onChange={(event) => setAccountEmail(event.target.value)}
                    placeholder="you@example.com"
                    type="email"
                    autoComplete="email"
                    spellCheck={false}
                    className="app-field"
                  />
                </label>
              </>
            )}
            {sessionReady && authMode === "token" && (
              <label htmlFor="agentos-control-04">
                Account token
                <TextField.Root
                  id="agentos-control-04"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  type="password"
                  placeholder="Paste token"
                  autoComplete="current-password"
                  spellCheck={false}
                  className="app-field"
                />
              </label>
            )}
            {sessionReady && (
              <label htmlFor="agentos-control-05">
                Gateway
                <TextField.Root
                  id="agentos-control-05"
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  spellCheck={false}
                  autoComplete="url"
                  className="app-field"
                />
              </label>
            )}
            {authError && (
              <p className="auth-error" role="alert">
                {authError}
              </p>
            )}
            {sessionReady && (
              <AppButton type="submit" className="primary" disabled={authBusy}>
                {authBusy
                  ? "Creating account…"
                  : authMode === "create"
                    ? "Create account"
                    : "Sign in"}
              </AppButton>
            )}
            {sessionReady &&
              (authMode === "create" ? (
                <AppButton
                  type="button"
                  className="auth-switch"
                  onClick={() => {
                    setAuthMode("token");
                    setAuthError("");
                  }}
                >
                  I already have a token
                </AppButton>
              ) : (
                <AppButton
                  type="button"
                  className="auth-switch"
                  onClick={() => {
                    setAuthMode("create");
                    setAuthError("");
                  }}
                >
                  Create a new account
                </AppButton>
              ))}
          </form>
        </AuthShell>
      )}
      {signedIn && onboardingOpen ? (
        <div className="onboarding-gate">
          <Onboarding
            step={onboardingStep}
            gatewayLabel={gatewayHost(baseUrl)}
            connected={status === "connected"}
            agentName={onboardingName}
            busy={onboardingBusy}
            onAgentName={setOnboardingName}
            onContinue={() => void continueOnboarding()}
            onCreateAgent={() => void createOnboardingAgent()}
            onPickTask={(prompt) => void pickOnboardingTask(prompt)}
            onSkip={finishOnboarding}
          />
        </div>
      ) : null}
      <div className="sp-body">
        <div className="sp-left">
          <DuoSidebar
            collapsed={sidebarCollapsed}
            onToggleCollapsed={() => setSidebarCollapsed((value) => !value)}
            primaryNavItems={primaryNavItems}
            moreNavItems={moreNavItems}
            activeNavId={workspace}
            shortcutMod={window.agentOS.platform === "darwin" ? "⌘" : "Ctrl+"}
            bots={bots.map((bot) => ({
              ...bot,
              running: Boolean(activeRun && bot.id === botId),
              hostMaster: bot.hostMaster === true,
              controlling:
                bot.hostMaster === true &&
                (hostState?.phase === "controlling" || hostState?.phase === "paused"),
            }))}
            selectedBotId={botId}
            botQuery={botQuery}
            onBotQueryChange={setBotQuery}
            onSelectBot={(id) => {
              cacheCurrentConversation();
              setBotId(id);
              setConversationId("");
              showWorkspace("chat");
            }}
            onNewBot={() => {
              setBotDraftName("");
              setBotDraftOpen(true);
            }}
            onDeleteBot={(id) => {
              void deleteBot(id);
            }}
            onRenameBot={(id, name) => {
              void renameBot(id, name);
            }}
            onSetMaster={(id, enabled) => {
              void setBotMaster(id, enabled);
            }}
            canCreateBot={Boolean(token)}
            canDeleteBot={Boolean(token)}
            conversations={conversations.map((row): DuoSidebarConversation => {
              const messages =
                row.id === conversationId ? items : conversationCacheRef.current.get(row.id)?.items;
              const body = mergeSearchText(messageSearchText(messages), searchIndex[row.id] || "");
              const lastLine = messages
                ?.filter((item) => item.role === "user" || item.role === "assistant")
                .at(-1)
                ?.content.replace(/\s+/g, " ")
                .trim()
                .slice(0, 80);
              const query = botQuery.trim();
              const snippet =
                query && body.toLowerCase().includes(query.toLowerCase())
                  ? searchSnippet(body, query)
                  : "";
              return {
                ...row,
                searchText: body,
                preview: snippet || lastLine,
              };
            })}
            selectedConversationId={conversationId}
            onSelectConversation={(id) => {
              void selectConversation(id);
            }}
            onNewChat={() => {
              void createNewChat();
            }}
            onRenameConversation={(id, title) => {
              void renameConversation(id, title);
            }}
            onDeleteConversation={(id) => {
              void deleteConversation(id);
            }}
            runningConversationId={activeRun ? conversationId : ""}
            unreadIds={unreadChats}
            sectionLabel={workspaceTitle}
            chatSearchNonce={chatSearchNonce}
            accountName={accountName}
            connected={status === "connected"}
            gatewayLabel={gatewayHost(baseUrl)}
            connectOpen={connectOpen}
            onConnectOpenChange={setConnectOpen}
            connectPanel={
              <form
                className="connect-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void connect();
                }}
              >
                <label htmlFor="agentos-control-06">
                  Gateway URL
                  <TextField.Root
                    id="agentos-control-06"
                    value={baseUrl}
                    onChange={(event) => setBaseUrl(event.target.value)}
                    spellCheck={false}
                    className="app-field"
                  />
                </label>
                <label htmlFor="agentos-control-07">
                  Bearer token
                  <TextField.Root
                    id="agentos-control-07"
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    type="password"
                    placeholder="Account token"
                    autoComplete="current-password"
                    className="app-field"
                  />
                </label>
                <div className="popover-actions">
                  <AppButton type="submit" className="primary">
                    Connect
                  </AppButton>
                  <AppButton
                    type="button"
                    onClick={() => {
                      void window.agentOS.disconnect();
                      if (clerk?.enabled) void clerk.signOut();
                      setSignedIn(false);
                      setAuthMode(token ? "token" : "create");
                      setAuthError("");
                    }}
                    disabled={status !== "connected"}
                  >
                    Disconnect
                  </AppButton>
                </div>
              </form>
            }
          />
          <div
            className="sp-resize sp-resize--left"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize library"
            onPointerDown={(event) => startPanelResize("left", event)}
          />
        </div>
        <main
          className={[
            "sp-main",
            "chat-panel",
            mainScrolled ? "has-scrolled" : "",
            computerInMain ? "is-computer-main" : "",
            dragOver ? "is-dropping" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          onDragEnter={(event) => {
            if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
            event.preventDefault();
            dropDepth.current += 1;
            setDragOver(true);
          }}
          onDragOver={(event) => {
            if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
            event.preventDefault();
          }}
          onDragLeave={() => {
            dropDepth.current = Math.max(0, dropDepth.current - 1);
            if (dropDepth.current === 0) setDragOver(false);
          }}
          onDrop={(event) => {
            if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
            event.preventDefault();
            dropDepth.current = 0;
            setDragOver(false);
            void addDroppedFiles(event.dataTransfer.files).catch((err) =>
              setError(err instanceof Error ? err.message : String(err)),
            );
          }}
        >
          {dragOver && workspace === "chat" ? (
            <div className="drop-overlay">Drop files to attach</div>
          ) : null}
          <ErrorBoundary key={workspace} fallbackTitle="This panel hit a display error">
            <UpdateBanner
              ready={updateReady}
              onRestart={() => void window.agentOS.restartToUpdate()}
            />
            <header className={`chat-header sp-main-header${mainScrolled ? " is-compact" : ""}`}>
              <div className="chat-identity">
                {workspace === "chat" ? (
                  <div className="chat-pill">
                    {selectedBot && <AgentAvatar name={selectedBot.name} size="sm" />}
                    <strong>{headerTitle}</strong>
                    {workspace === "chat" && activeRun && elapsedLabel ? (
                      <span className="chat-status">Working {elapsedLabel}</span>
                    ) : null}
                    {selectedBot?.hostMaster && (
                      <span
                        className={`master-pill${
                          hostState?.phase === "controlling" && hostState.agentId === selectedBot.id
                            ? " is-live"
                            : hostState?.phase === "paused" && hostState.agentId === selectedBot.id
                              ? " is-paused"
                              : ""
                        }`}
                      >
                        {hostState?.phase === "controlling" && hostState.agentId === selectedBot.id
                          ? "Controlling this PC"
                          : hostState?.phase === "paused" && hostState.agentId === selectedBot.id
                            ? "Paused"
                            : "Master"}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="workspace-crumb">
                    <span>Library</span>
                    <span className="workspace-crumb-sep" aria-hidden="true">
                      /
                    </span>
                    <strong>{headerTitle}</strong>
                  </div>
                )}
              </div>
              <div className="header-actions">
                {workspace === "chat" && (
                  <AppButton
                    type="button"
                    aria-label="New chat"
                    title="New chat"
                    disabled={!botId || !token}
                    onClick={() => void createNewChat()}
                  >
                    <Plus size={16} aria-hidden="true" />
                  </AppButton>
                )}
                <AppButton
                  type="button"
                  aria-label={rightCollapsed ? "Show agent panel" : "Hide agent panel"}
                  title={rightCollapsed ? "Show agent panel" : "Hide agent panel"}
                  onClick={() => (rightCollapsed ? showInspectorPanel() : hideInspectorPanel())}
                >
                  <PanelRight size={16} aria-hidden="true" />
                </AppButton>
                {showJumpToLatest && workspace === "chat" && (
                  <AppButton
                    type="button"
                    className="jump-to-latest"
                    aria-label="Jump to latest message"
                    title="Jump to latest message"
                    onClick={jumpToLatest}
                  >
                    <ArrowDown size={14} aria-hidden="true" />
                    Latest
                  </AppButton>
                )}
                {hostState?.phase === "paused" && hostState.agentId === botId && (
                  <AppButton
                    type="button"
                    onClick={() => {
                      void window.agentOS.host.resume().then(setHostState);
                    }}
                  >
                    Resume
                  </AppButton>
                )}
                {activeRun && (
                  <AppButton type="button" className="stop-button" onClick={() => stopActiveRun()}>
                    <Square size={11} fill="currentColor" aria-hidden="true" />
                    Stop
                  </AppButton>
                )}
              </div>
            </header>
            <Dialog.Root open={botDraftOpen} onOpenChange={setBotDraftOpen}>
              <Dialog.Content maxWidth="460px">
                <Dialog.Title>New bot</Dialog.Title>
                <Dialog.Description>
                  Give this agent a name. You can change its model after it is created.
                </Dialog.Description>
                <form
                  className="skill-editor"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void createBot(botDraftName, botDraftMaster);
                  }}
                >
                  <label htmlFor="agentos-control-08">
                    Name
                    <TextField.Root
                      id="agentos-control-08"
                      value={botDraftName}
                      onChange={(event) => setBotDraftName(event.target.value)}
                      placeholder="Name"
                      maxLength={80}
                      required
                      className="app-field"
                    />
                  </label>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={botDraftMaster}
                      onChange={(event) => setBotDraftMaster(event.target.checked)}
                    />
                    Master bot — controls this computer
                  </label>
                  <div className="memory-actions">
                    <Dialog.Close>
                      <AppButton type="button">Cancel</AppButton>
                    </Dialog.Close>
                    <AppButton
                      type="submit"
                      className="primary"
                      disabled={!botDraftName.trim() || !token}
                    >
                      Create
                    </AppButton>
                  </div>
                </form>
              </Dialog.Content>
            </Dialog.Root>
            {workspace === "settings" && (
              <section className="messages memory-view settings-view kitty-panel-enter">
                <PanelHeader
                  title="Settings"
                  subtitle="Everyday preferences. Deeper tools live under More in the library."
                />
                <nav className="settings-jump" aria-label="Settings sections">
                  {(
                    [
                      ["settings-appearance", "Appearance"],
                      ["settings-size", "Size & scaling"],
                      ["settings-workspace", "Workspace"],
                      ["settings-host", "This computer"],
                      ["settings-companion", "Companion"],
                      ["settings-quiet", "Quiet hours"],
                      ["settings-more", "More"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-controls={id}
                      onKeyDown={(event) => {
                        if (
                          event.key !== "ArrowRight" &&
                          event.key !== "ArrowLeft" &&
                          event.key !== "Home" &&
                          event.key !== "End"
                        ) {
                          return;
                        }
                        const buttons = Array.from(
                          event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                            "button",
                          ) ?? [],
                        );
                        const index = buttons.indexOf(event.currentTarget);
                        if (index < 0) return;
                        const nextIndex =
                          event.key === "Home"
                            ? 0
                            : event.key === "End"
                              ? buttons.length - 1
                              : event.key === "ArrowRight"
                                ? (index + 1) % buttons.length
                                : (index - 1 + buttons.length) % buttons.length;
                        event.preventDefault();
                        buttons[nextIndex]?.focus();
                      }}
                      onClick={() => {
                        const reduce = window.matchMedia(
                          "(prefers-reduced-motion: reduce)",
                        ).matches;
                        document.getElementById(id)?.scrollIntoView({
                          block: "start",
                          behavior: reduce ? "auto" : "smooth",
                        });
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </nav>
                <article id="settings-appearance" className="memory-entry settings-card">
                  <h3>Appearance</h3>
                  <p className="settings-copy">
                    Light or dark, plus color themes, chat wallpapers, and companion icons — all
                    stored on this device.
                  </p>
                  <ThemeToggle withLabel />
                  <GlassAppearance />
                  <PersonalizationPickers />
                </article>
                <article id="settings-size" className="memory-entry settings-card">
                  <h3>Size &amp; scaling</h3>
                  <p className="settings-copy">
                    Adjust zoom, text, icons, spacing and panel widths. Changes apply right away and
                    stay on this device.
                  </p>
                  <SizeSettings
                    sidebarWidth={leftWidth}
                    onSidebarWidth={(width, reset) => {
                      setLeftWidth(width);
                      if (!reset) setSidebarCollapsed(false);
                    }}
                    inspectorWidth={rightWidth}
                    onInspectorWidth={setRightWidth}
                    companionSize={petSettings.size}
                    onCompanionSize={(size) => void savePetSettings({ size })}
                  />
                </article>
                <article id="settings-workspace" className="memory-entry settings-card">
                  <h3>Workspace</h3>
                  <p className="settings-copy">
                    {status === "connected"
                      ? `Connected to ${gatewayHost(baseUrl)}`
                      : "Not connected to a gateway yet."}
                  </p>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={crashReports}
                      onChange={(event) => {
                        const enabled = event.target.checked;
                        setCrashReports(enabled);
                        try {
                          localStorage.setItem("agentos:crash-reports", enabled ? "1" : "0");
                        } catch {
                          // Ignore private-mode storage failures.
                        }
                        void window.agentOS.crash?.setEnabled(enabled);
                      }}
                    />
                    Save crash reports on this computer
                  </label>
                  <p className="settings-copy">
                    Reports stay in this app’s data folder. They are not uploaded.
                  </p>
                  <div className="memory-actions">
                    <AppButton type="button" onClick={() => setConnectOpen(true)}>
                      Connection
                    </AppButton>
                    <AppButton
                      type="button"
                      disabled={!botId}
                      onClick={() => void loadInferenceSettings()}
                    >
                      Model
                    </AppButton>
                  </div>
                </article>
                <HostControlCard
                  bots={bots}
                  state={hostState}
                  statusLine={settingsHostStatus.line}
                  log={hostLog}
                  busy={!token}
                  onOptIn={setHostOptIn}
                  onSpeed={(speed) => {
                    void window.agentOS.host.setSpeed(speed).then(setHostState);
                  }}
                  onCategories={(categories) => {
                    void window.agentOS.host.setCategories(categories).then(setHostState);
                  }}
                  onMaster={(targetId, enabled) => {
                    void setBotMaster(targetId, enabled);
                  }}
                  onStop={() => {
                    void window.agentOS.host.stop().then(setHostState);
                  }}
                  onResume={() => {
                    void window.agentOS.host.resume().then(setHostState);
                  }}
                />
                <article id="settings-companion" className="memory-entry settings-card">
                  <h3>Companion</h3>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.enabled}
                      onChange={(event) => void savePetSettings({ enabled: event.target.checked })}
                    />
                    Show the companion on the desktop
                  </label>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.launchOnLogin}
                      onChange={(event) =>
                        void savePetSettings({ launchOnLogin: event.target.checked })
                      }
                    />
                    Launch DeadLetterBot when I sign in to Windows
                  </label>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.sound}
                      onChange={(event) => void savePetSettings({ sound: event.target.checked })}
                    />
                    Soft mew sounds
                  </label>
                  <div className="memory-actions">
                    <AppButton type="button" onClick={() => showWorkspace("pet")}>
                      Companion details
                    </AppButton>
                  </div>
                </article>
                <article id="settings-quiet" className="memory-entry settings-card">
                  <h3>Quiet hours</h3>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.doNotDisturb}
                      onChange={(event) =>
                        void savePetSettings({ doNotDisturb: event.target.checked })
                      }
                    />
                    Do Not Disturb
                  </label>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.dndScheduleEnabled}
                      onChange={(event) =>
                        void savePetSettings({ dndScheduleEnabled: event.target.checked })
                      }
                    />
                    Scheduled quiet hours
                  </label>
                  {petSettings.dndScheduleEnabled && (
                    <div className="pet-schedule-fields">
                      <label>
                        From{" "}
                        <input
                          type="time"
                          value={petSettings.dndStart}
                          onChange={(event) =>
                            void savePetSettings({ dndStart: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        Until{" "}
                        <input
                          type="time"
                          value={petSettings.dndEnd}
                          onChange={(event) => void savePetSettings({ dndEnd: event.target.value })}
                        />
                      </label>
                    </div>
                  )}
                </article>
                <article id="settings-more" className="memory-entry settings-card">
                  <h3>More controls</h3>
                  <p className="settings-copy">
                    Security, connectors, webhooks, and local computer access stay under More so the
                    library stays short.
                  </p>
                  <div className="memory-actions settings-link-row">
                    <AppButton
                      type="button"
                      disabled={!botId || !token}
                      onClick={() => void loadSecuritySettings()}
                    >
                      Security
                    </AppButton>
                    <AppButton
                      type="button"
                      disabled={!token}
                      onClick={() => void loadConnectors()}
                    >
                      Connectors
                    </AppButton>
                    <AppButton
                      type="button"
                      disabled={!botId}
                      onClick={() => void openLocalSettings()}
                    >
                      Local shell
                    </AppButton>
                  </div>
                </article>
              </section>
            )}
            {workspace === "pet" && (
              <section className="messages memory-view kitty-panel-enter">
                <PanelHeader
                  title="Companion"
                  subtitle="A small companion for quick tasks and agent updates."
                />
                <article className="memory-entry">
                  <h3>Companion</h3>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.enabled}
                      onChange={(event) => void savePetSettings({ enabled: event.target.checked })}
                    />
                    Show the companion when DeadLetterBot starts
                  </label>
                  <div className="form-field">
                    <span>Size</span>
                    <AppSelect
                      aria-label="Companion size"
                      value={petSettings.size}
                      onChange={(event) =>
                        void savePetSettings({ size: event.target.value as PetSettings["size"] })
                      }
                    >
                      <option value="S">Small</option>
                      <option value="M">Medium</option>
                      <option value="L">Large</option>
                    </AppSelect>
                  </div>
                  <label htmlFor="nimbus-kitty-shortcut">
                    Open input shortcut
                    <TextField.Root
                      id="nimbus-kitty-shortcut"
                      value={petShortcutDraft}
                      onChange={(event) => setPetShortcutDraft(event.target.value)}
                      onBlur={() => {
                        if (petShortcutDraft.trim() !== petSettings.shortcut)
                          void savePetSettings({ shortcut: petShortcutDraft.trim() });
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          event.currentTarget.blur();
                        }
                      }}
                      placeholder="Ctrl+Shift+Space"
                      className="app-field"
                    />
                  </label>
                  <label htmlFor="nimbus-kitty-point-shortcut">
                    Point &amp; Chat region shortcut
                    <TextField.Root
                      id="nimbus-kitty-point-shortcut"
                      value={pointShortcutDraft}
                      onChange={(event) => setPointShortcutDraft(event.target.value)}
                      onBlur={() => {
                        if (pointShortcutDraft.trim() !== petSettings.pointAndChatShortcut)
                          void savePetSettings({
                            pointAndChatShortcut: pointShortcutDraft.trim(),
                          });
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          event.currentTarget.blur();
                        }
                      }}
                      placeholder="CommandOrControl+Alt+S"
                      className="app-field"
                    />
                  </label>
                  <div className="memory-actions">
                    <AppButton type="button" onClick={() => void resetPetPosition()}>
                      Reset position
                    </AppButton>
                  </div>
                </article>
                <article className="memory-entry">
                  <h3>Quiet hours and sound</h3>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.doNotDisturb}
                      onChange={(event) =>
                        void savePetSettings({ doNotDisturb: event.target.checked })
                      }
                    />
                    Do Not Disturb
                  </label>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.dndScheduleEnabled}
                      onChange={(event) =>
                        void savePetSettings({ dndScheduleEnabled: event.target.checked })
                      }
                    />
                    Use a daily Do Not Disturb schedule
                  </label>
                  {petSettings.dndScheduleEnabled && (
                    <div className="pet-schedule-fields">
                      <label>
                        From{" "}
                        <input
                          type="time"
                          value={petSettings.dndStart}
                          onChange={(event) =>
                            void savePetSettings({ dndStart: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        Until{" "}
                        <input
                          type="time"
                          value={petSettings.dndEnd}
                          onChange={(event) => void savePetSettings({ dndEnd: event.target.value })}
                        />
                      </label>
                    </div>
                  )}
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.sound}
                      onChange={(event) => void savePetSettings({ sound: event.target.checked })}
                    />
                    Play the soft mew chime
                  </label>
                </article>
                <article className="memory-entry">
                  <h3>Events to show</h3>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.notifySteps}
                      onChange={(event) =>
                        void savePetSettings({ notifySteps: event.target.checked })
                      }
                    />
                    Agent step updates
                  </label>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.notifyDone}
                      onChange={(event) =>
                        void savePetSettings({ notifyDone: event.target.checked })
                      }
                    />
                    Task completed
                  </label>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.notifyFailed}
                      onChange={(event) =>
                        void savePetSettings({ notifyFailed: event.target.checked })
                      }
                    />
                    Task failed
                  </label>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.notifyApprovals}
                      onChange={(event) =>
                        void savePetSettings({ notifyApprovals: event.target.checked })
                      }
                    />
                    Approvals and local command requests
                  </label>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.notifyInput}
                      onChange={(event) =>
                        void savePetSettings({ notifyInput: event.target.checked })
                      }
                    />
                    Input requests and takeovers
                  </label>
                </article>
                <article className="memory-entry">
                  <h3>Start with DeadLetterBot</h3>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={petSettings.launchOnLogin}
                      onChange={(event) =>
                        void savePetSettings({ launchOnLogin: event.target.checked })
                      }
                    />
                    Launch DeadLetterBot when I sign in
                  </label>
                </article>
              </section>
            )}
            {workspace === "security" && (
              <section className="messages memory-view security-view kitty-panel-enter">
                <PanelHeader
                  title="Security & approvals"
                  subtitle="Choose how this bot handles tool permissions and exceptions."
                ></PanelHeader>
                <article className="memory-entry security-policy-card">
                  <h3>Default permission level</h3>
                  <div className="approval-default-field">
                    <span>For tools without an Auto Review rule</span>
                    <Select.Root
                      value={
                        ["0", "1", "2", "3"].includes(String(approvalDefaultLevel))
                          ? String(approvalDefaultLevel)
                          : "0"
                      }
                      onValueChange={(value) =>
                        setApprovalDefaultLevel(Number(value) as PermissionLevel)
                      }
                    >
                      <Select.Trigger aria-label="Default permission level" />
                      <Select.Content position="popper">
                        <Select.Item value="0">Use each tool's default</Select.Item>
                        <Select.Item value="1">Ask once per tool</Select.Item>
                        <Select.Item value="2">Ask every time</Select.Item>
                        <Select.Item value="3">Require screen handoff</Select.Item>
                      </Select.Content>
                    </Select.Root>
                  </div>
                  <p>
                    Higher levels add more review. Screen handoff pauses the bot and gives you
                    control of its browser session.
                  </p>
                </article>
                <article className="memory-entry security-policy-card">
                  <h3>Auto Review rules</h3>
                  <p>
                    Match an exact tool name. “Ask every time” opens the approval dialog for each
                    call; “Always allow” skips approval for that tool. If several rules match, “Ask
                    every time” takes precedence.
                  </p>
                  <form className="approval-rule-form" onSubmit={addApprovalRule}>
                    <div className="approval-rule-field">
                      <span>Tool name</span>
                      <TextField.Root
                        value={approvalToolName}
                        onChange={(event) => setApprovalToolName(event.target.value)}
                        placeholder="RunShell or BrowserNavigate"
                        maxLength={128}
                        aria-label="Exact tool name"
                        className="app-field"
                      />
                    </div>
                    <div className="approval-rule-field">
                      <span>Rule</span>
                      <Select.Root
                        value={
                          approvalRuleMode === "always_allow" || approvalRuleMode === "require"
                            ? approvalRuleMode
                            : "require"
                        }
                        onValueChange={(value) =>
                          setApprovalRuleMode(value as AutoReviewRule["mode"])
                        }
                      >
                        <Select.Trigger aria-label="Auto Review action" />
                        <Select.Content position="popper">
                          <Select.Item value="require">Ask every time</Select.Item>
                          <Select.Item value="always_allow">Always allow</Select.Item>
                        </Select.Content>
                      </Select.Root>
                    </div>
                    <AppButton type="submit" disabled={!approvalToolName.trim()}>
                      <Plus size={15} aria-hidden="true" />
                      Add rule
                    </AppButton>
                  </form>
                  {approvalRules.length ? (
                    <div className="approval-rule-list">
                      {approvalRules.map((rule, index) => (
                        <div className="approval-rule-row" key={`${rule.actionPattern}-${index}`}>
                          <code>{rule.actionPattern}</code>
                          <Badge color={rule.mode === "require" ? "amber" : "iris"} variant="soft">
                            {rule.mode === "require" ? "Ask every time" : "Always allow"}
                          </Badge>
                          <AppButton
                            type="button"
                            aria-label={`Remove rule ${rule.actionPattern}`}
                            title="Remove rule"
                            onClick={() =>
                              setApprovalRules((current) =>
                                current.filter((_, item) => item !== index),
                              )
                            }
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </AppButton>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="empty-note">No custom rules. The tool defaults will apply.</p>
                  )}
                  <div className="memory-actions">
                    <AppButton
                      type="button"
                      className="primary"
                      disabled={!token || approvalSaving}
                      onClick={() => void saveApprovalSettings()}
                    >
                      {approvalSaving ? "Saving…" : "Save approval settings"}
                    </AppButton>
                  </div>
                </article>
              </section>
            )}
            {workspace === "local" && (
              <section className="messages memory-view">
                <PanelHeader
                  title="This computer"
                  subtitle="Decide what this bot may do on your machine. Commands always run locally."
                ></PanelHeader>
                <div className="policy-list">
                  {(
                    [
                      [
                        "always_confirm",
                        "Ask every time",
                        "The agent pauses and shows the exact command before anything runs.",
                      ],
                      [
                        "always_allow",
                        "Allow without asking",
                        "Commands run as soon as the agent asks. Best for a trusted, dedicated setup.",
                      ],
                      [
                        "never",
                        "Never allow",
                        "The agent cannot run anything on this computer. Nothing is executed.",
                      ],
                    ] as const
                  ).map(([value, label, description]) => (
                    <label key={value} className="policy-card">
                      <input
                        type="radio"
                        name="local-machine-access"
                        checked={localAccess === value}
                        onChange={() => void saveLocalAccess(value)}
                      />
                      <span>
                        <strong>{label}</strong>
                        <small>{description}</small>
                      </span>
                    </label>
                  ))}
                </div>
              </section>
            )}
            <Dialog.Root
              open={pendingLocal !== null}
              onOpenChange={(open) => {
                // Keep the approval request visible until the user explicitly allows or blocks it.
                if (open) return;
              }}
            >
              {pendingLocal && (
                <Dialog.Content
                  className="local-exec-dialog"
                  maxWidth="460px"
                  onEscapeKeyDown={(event) => event.preventDefault()}
                  onPointerDownOutside={(event) => event.preventDefault()}
                  onInteractOutside={(event) => event.preventDefault()}
                >
                  <Dialog.Title>Run on this computer?</Dialog.Title>
                  <Dialog.Description>
                    The agent is asking to run this command on your desktop. Review it before
                    allowing.
                  </Dialog.Description>
                  <pre>{pendingLocal.command}</pre>
                  <p>{pendingLocal.cwd || "The desktop's default directory"}</p>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={allowLocalSession}
                      onChange={(event) => setAllowLocalSession(event.target.checked)}
                    />
                    Always allow this session
                  </label>
                  <div className="approval-actions">
                    <AppButton
                      type="button"
                      className="primary"
                      onClick={() => void replyLocal(allowLocalSession ? "allow_session" : "allow")}
                    >
                      Run
                    </AppButton>
                    <AppButton
                      type="button"
                      className="deny"
                      onClick={() => void replyLocal("deny")}
                    >
                      Block
                    </AppButton>
                  </div>
                </Dialog.Content>
              )}
            </Dialog.Root>
            {computerInMain && screenMode && screenBotId && (
              <AgentScreen
                presentation="fullscreen"
                mode={screenMode}
                phase={screenPhase}
                botName={bots.find((bot) => bot.id === screenBotId)?.name ?? "Agent"}
                modelLabel={modelLabelFor(bots.find((bot) => bot.id === screenBotId))}
                status={
                  agentActivity
                    ? `${agentActivity}${stepProgress ? ` · step ${stepProgress.step}/${stepProgress.stepBudget}` : ""}`
                    : screenStatus
                }
                error={screenError}
                reason={handoff?.reason}
                interactive={screenInteractive}
                activeApp={desktopApp}
                planSteps={livePlan}
                stepProgress={stepProgress}
                timeline={actionTimeline}
                agentPointer={agentPointer}
                stripCollapsed={stripCollapsed}
                canvasRef={setScreenCanvas}
                paused={pausedRun}
                onRetry={() => setScreenAttempt((attempt) => attempt + 1)}
                onClose={() => {
                  setScreenMode("view");
                  setScreenPresentation("docked");
                }}
                onPresentationChange={(next) => {
                  setScreenPresentation(next);
                  if (next === "docked") setScreenMode("view");
                }}
                onToggleStrip={() => setStripCollapsed((value) => !value)}
                onFocusApp={(app) => {
                  setDesktopApp(app);
                  if (!token || !baseUrl || !screenBotId) return;
                  void window.agentOS
                    .apiRequest({
                      baseUrl,
                      token,
                      path: `/v1/bots/${encodeURIComponent(screenBotId)}/desktop/focus`,
                      method: "POST",
                      body: { app },
                    })
                    .catch((err) => setError(err instanceof Error ? err.message : String(err)));
                }}
                onSetMode={(mode) => {
                  setScreenMode(mode);
                  if (mode === "control") setScreenPresentation("fullscreen");
                  if (mode === "view") setScreenPresentation("docked");
                  if (!activeRun || !screenBotId) return;
                  const pause = mode === "control";
                  setPausedRun(pause);
                  void window.agentOS.send({
                    type: pause ? "pause" : "resume",
                    agentId: screenBotId,
                    runId: activeRun,
                  });
                }}
                onReturnControl={() => void returnControl()}
                onTogglePause={() => {
                  if (!activeRun || !screenBotId) return;
                  const next = !pausedRun;
                  setPausedRun(next);
                  void window.agentOS.send({
                    type: next ? "pause" : "resume",
                    agentId: screenBotId,
                    runId: activeRun,
                  });
                }}
                canStop={Boolean(activeRun)}
                onStop={() => stopActiveRun(screenBotId)}
              />
            )}
            {workspace === "model" && (
              <section className="messages memory-view">
                <PanelHeader
                  title="Model & privacy"
                  subtitle={`How ${bots.find((bot) => bot.id === botId)?.name ?? "this bot"} thinks and what it keeps.`}
                ></PanelHeader>
                <article className="memory-entry">
                  <h3>Inference</h3>
                  <div className="form-field">
                    <span>Primary provider</span>
                    <AppSelect
                      aria-label="Primary provider"
                      value={inferenceProviderId}
                      onChange={(event) => setInferenceProviderId(event.target.value)}
                    >
                      <option value="">Account default</option>
                      {inferenceProviders.map((provider) => (
                        <option key={provider} value={provider}>
                          {providerLabel(provider)}
                        </option>
                      ))}
                    </AppSelect>
                  </div>
                  <label htmlFor="agentos-control-10">
                    Model override (optional)
                    <TextField.Root
                      id="agentos-control-10"
                      value={inferenceModel}
                      onChange={(event) => setInferenceModel(event.target.value)}
                      placeholder="Use provider default"
                      maxLength={200}
                      className="app-field"
                    />
                  </label>
                  <div className="memory-actions">
                    <AppButton
                      type="button"
                      className="primary"
                      onClick={() => void saveInferenceSettings()}
                    >
                      Save model settings
                    </AppButton>
                  </div>
                </article>
                <article className="memory-entry">
                  <h3>Privacy</h3>
                  <label className="skill-approval-toggle">
                    <input
                      type="checkbox"
                      checked={retainData}
                      onChange={(event) => void saveRetainData(event.target.checked)}
                    />
                    Allow DeadLetterBot to retain conversation data for product improvement
                  </label>
                  <p>
                    Turning this off does not delete existing data. Open Memory → Export, then
                    delete entries to remove stored facts.
                  </p>
                </article>
              </section>
            )}
            {workspace === "subagents" ? (
              <section className="messages memory-view">
                <PanelHeader title="Subagents" subtitle="Background tasks started by your agents.">
                  <AppButton type="button" onClick={() => void loadSubagents(false)}>
                    Refresh
                  </AppButton>
                </PanelHeader>
                {!subagentItems.length && (
                  <EmptyState
                    icon={GitFork}
                    title="No background tasks yet"
                    description="When an agent delegates work to a subagent, progress and results appear here."
                  />
                )}
                {subagentItems.map((item) => {
                  const active = item.status === "queued" || item.status === "running";
                  return (
                    <article className="memory-entry subagent-entry" key={item.id}>
                      <div className="memory-toolbar">
                        <div>
                          <span className={`status-pill status-${item.status}`}>{item.status}</span>
                          <small>Started {new Date(item.createdAt).toLocaleString()}</small>
                        </div>
                        <small>
                          {item.lastProgressAt
                            ? `Progress ${new Date(item.lastProgressAt).toLocaleString()}`
                            : "Waiting for its first step"}
                        </small>
                      </div>
                      <h3>Task</h3>
                      <p>{item.taskDescription}</p>
                      <small>
                        Access: {subagentToolLabels(item.allowedTools).join(" · ") || "No tools"}
                      </small>
                      {item.stallCount > 0 && (
                        <p className="empty-note">
                          {item.stallCount} stall {item.stallCount === 1 ? "event" : "events"}
                          {item.stallEvents.at(-1)?.reason
                            ? ` · ${item.stallEvents.at(-1)?.reason}`
                            : ""}
                        </p>
                      )}
                      {item.usage && (
                        <small>
                          Tokens: {item.usage.totalTokens.toLocaleString()} total ·{" "}
                          {item.usage.promptTokens.toLocaleString()} prompt ·{" "}
                          {item.usage.completionTokens.toLocaleString()} completion
                        </small>
                      )}
                      {item.result && (
                        <details>
                          <summary>Result</summary>
                          <pre className="subagent-result">{item.result}</pre>
                        </details>
                      )}
                      {active && (
                        <>
                          <form
                            className="subagent-steer-form"
                            onSubmit={(event) => {
                              event.preventDefault();
                              void steerSubagent(item);
                            }}
                          >
                            <label htmlFor={`subagent-steer-${item.id}`}>Send guidance</label>
                            <TextArea
                              id={`subagent-steer-${item.id}`}
                              value={subagentSteering[item.id] ?? ""}
                              onChange={(event) =>
                                setSubagentSteering((current) => ({
                                  ...current,
                                  [item.id]: event.target.value,
                                }))
                              }
                              maxLength={2000}
                              rows={2}
                              placeholder="Add context or redirect the task"
                              className="app-textarea"
                            />
                            <div className="memory-actions">
                              <AppButton
                                type="submit"
                                disabled={!subagentSteering[item.id]?.trim()}
                              >
                                Send guidance
                              </AppButton>
                              <AppButton
                                type="button"
                                className="deny"
                                onClick={() => void cancelSubagent(item)}
                              >
                                Cancel task
                              </AppButton>
                            </div>
                          </form>
                          {item.steeringEvents.length > 0 && (
                            <details>
                              <summary>Guidance history ({item.steeringEvents.length})</summary>
                              <ul>
                                {item.steeringEvents.map((event, index) => (
                                  <li key={`${event.at}-${index}`}>
                                    {new Date(event.at).toLocaleString()} · {event.message}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </>
                      )}
                    </article>
                  );
                })}
              </section>
            ) : workspace === "webhooks" ? (
              <section className="messages memory-view">
                <PanelHeader title="Outbound webhooks">
                  <AppButton type="button" onClick={() => void loadWebhooks()}>
                    Refresh
                  </AppButton>
                </PanelHeader>
                <p className="empty-note">
                  Deliveries are signed with HMAC-SHA256. Terminal delivery history is retained for
                  30 days by default.
                </p>
                {newWebhookSecret && (
                  <output className="routine-webhook-setup">
                    <strong>Save this signing secret now</strong>
                    <p>DeadLetterBot stores only an encrypted copy and will not show it again.</p>
                    <code>{newWebhookSecret}</code>
                    <AppButton type="button" onClick={() => setNewWebhookSecret("")}>
                      Done
                    </AppButton>
                  </output>
                )}
                <form
                  className="mcp-server-form webhook-form"
                  onSubmit={(event) => void createWebhook(event)}
                >
                  <label className="form-field">
                    Endpoint URL
                    <TextField.Root
                      aria-label="Webhook HTTPS URL"
                      type="url"
                      value={webhookUrl}
                      onChange={(event) => setWebhookUrl(event.target.value)}
                      placeholder="https://example.com/agentos-events"
                      required
                      className="app-field"
                    />
                  </label>
                  <fieldset className="webhook-events">
                    <legend>Events</legend>
                    <div className="webhook-event-options">
                      {(["turn.settled", "routine.completed", "approval.required"] as const).map(
                        (eventName) => (
                          <label key={eventName}>
                            <input
                              type="checkbox"
                              checked={webhookEvents.includes(eventName)}
                              onChange={(event) =>
                                setWebhookEvents((current) =>
                                  event.target.checked
                                    ? [...current, eventName]
                                    : current.filter((item) => item !== eventName),
                                )
                              }
                            />
                            {eventName}
                          </label>
                        ),
                      )}
                    </div>
                  </fieldset>
                  <AppButton
                    type="submit"
                    className="primary"
                    disabled={!token || webhookEvents.length === 0}
                  >
                    Create webhook
                  </AppButton>
                </form>
                <h3>Subscriptions</h3>
                {!webhookSubscriptions.length && (
                  <EmptyState
                    compact
                    icon={Webhook}
                    title="No subscriptions"
                    description="Add an HTTPS endpoint above to start receiving signed events."
                  />
                )}
                {webhookSubscriptions.map((subscription) => (
                  <article className="memory-entry" key={subscription.id}>
                    <div>
                      <strong>{subscription.url}</strong>
                      <small>Created {new Date(subscription.createdAt).toLocaleString()}</small>
                    </div>
                    <p>Events: {subscription.events.join(", ")}</p>
                    <AppButton
                      type="button"
                      className="danger-quiet"
                      onClick={() => void removeWebhook(subscription)}
                    >
                      Delete subscription
                    </AppButton>
                  </article>
                ))}
                <h3>Recent deliveries</h3>
                {!webhookDeliveries.length && (
                  <EmptyState
                    compact
                    icon={Webhook}
                    title="No deliveries yet"
                    description="Delivery attempts and responses will be listed here."
                  />
                )}
                {webhookDeliveries.map((delivery) => (
                  <article className="memory-entry" key={delivery.id}>
                    <div>
                      <strong>
                        {delivery.event} · {delivery.status}
                      </strong>
                      <small>
                        {new Date(delivery.createdAt).toLocaleString()} · attempt{" "}
                        {delivery.attemptCount}
                      </small>
                    </div>
                    <p>
                      {delivery.lastStatusCode
                        ? `HTTP ${delivery.lastStatusCode}`
                        : "No HTTP response"}
                      {delivery.lastError ? ` · ${delivery.lastError}` : ""}
                    </p>
                    {delivery.status === "failed" && (
                      <AppButton type="button" onClick={() => void retryWebhookDelivery(delivery)}>
                        Retry delivery
                      </AppButton>
                    )}
                  </article>
                ))}
              </section>
            ) : workspace === "connectors" ? (
              <section className="messages memory-view">
                <PanelHeader title="Connectors">
                  <AppButton type="button" onClick={() => void loadConnectors()}>
                    Refresh
                  </AppButton>
                </PanelHeader>
                <div className="connector-grid">
                  {CONNECTOR_CARDS.map((card) => {
                    const connected = connectorItems.some(
                      (item) =>
                        item.service === card.id ||
                        (card.oauth === "microsoft" && item.service === "microsoft"),
                    );
                    return (
                      <article
                        className={`memory-entry connector-card connector-card--${card.id} ${connected ? "is-on" : ""}`}
                        key={card.id}
                      >
                        <div className="connector-card-head">
                          <ConnectorBrandIcon service={card.id} size={28} title={card.label} />
                          <div>
                            <strong>{card.label}</strong>
                            <small>{connected ? "Connected" : "Not connected"}</small>
                          </div>
                        </div>
                        {card.oauth === "microsoft" && (
                          <p>
                            OneDrive, Outlook, Teams, and SharePoint share one Microsoft sign-in.
                          </p>
                        )}
                        <div className="memory-actions">
                          {connected ? (
                            <AppButton
                              type="button"
                              onClick={() => void disconnectService(card.oauth)}
                            >
                              Disconnect
                            </AppButton>
                          ) : (
                            <AppButton
                              type="button"
                              onClick={() => void connectService(card.oauth)}
                            >
                              Connect
                            </AppButton>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
                {connectorItems.length > 0 && <h3>Connected accounts</h3>}
                {connectorItems.map((connector) => (
                  <article className="memory-entry connector-connected-row" key={connector.service}>
                    <div className="connector-card-head">
                      <ConnectorBrandIcon service={connector.service} size={24} />
                      <div>
                        <strong>{connectorServiceLabel(connector.service)}</strong>
                        <small>Connected {new Date(connector.connectedAt).toLocaleString()}</small>
                      </div>
                    </div>
                    <p>Scopes: {connector.scopes.join(", ") || "provider defaults"}</p>
                    <div className="memory-actions">
                      <AppButton
                        type="button"
                        onClick={() => void disconnectService(connector.service)}
                      >
                        Disconnect
                      </AppButton>
                    </div>
                  </article>
                ))}
                <h3>MCP servers</h3>
                <p className="empty-note">
                  Connect an HTTPS MCP endpoint with a public hostname. API keys are encrypted
                  before storage.
                </p>
                <form className="mcp-server-form" onSubmit={(event) => void addMcpServer(event)}>
                  <TextField.Root
                    aria-label="MCP server name"
                    value={mcpName}
                    onChange={(event) => setMcpName(event.target.value)}
                    placeholder="Server name"
                    required
                    maxLength={120}
                    className="app-field"
                  />
                  <TextField.Root
                    aria-label="MCP server URL"
                    type="url"
                    value={mcpUrl}
                    onChange={(event) => setMcpUrl(event.target.value)}
                    placeholder="https://mcp.example.com"
                    required
                    className="app-field"
                  />
                  <TextField.Root
                    aria-label="MCP API key"
                    type="password"
                    autoComplete="new-password"
                    value={mcpApiKey}
                    onChange={(event) => setMcpApiKey(event.target.value)}
                    placeholder="Bearer API key (optional)"
                    className="app-field"
                  />
                  <AppButton type="submit" disabled={!token}>
                    Add MCP server
                  </AppButton>
                </form>
                {!mcpItems.length && (
                  <EmptyState
                    compact
                    icon={Plug}
                    title="No MCP servers"
                    description="Connect an HTTPS MCP endpoint above to discover its tools."
                  />
                )}
                {mcpItems.map((server) => (
                  <article className="memory-entry" key={server.id}>
                    <div>
                      <strong>{server.name}</strong>
                      <small>
                        {server.lastHealth} ·{" "}
                        {server.lastCheckedAt
                          ? `checked ${new Date(server.lastCheckedAt).toLocaleString()}`
                          : "not checked"}
                      </small>
                    </div>
                    <p>{server.url}</p>
                    {server.lastError && <output>{server.lastError}</output>}
                    <p>{server.cachedTools?.length ?? 0} discovered tools</p>
                    <div className="memory-actions">
                      <AppButton
                        type="button"
                        className="danger-quiet"
                        onClick={() => void removeMcpServer(server)}
                      >
                        Remove
                      </AppButton>
                    </div>
                  </article>
                ))}
              </section>
            ) : workspace === "automation" ? (
              <section className="messages memory-view">
                <PanelHeader
                  title="Skills & routines"
                  subtitle="Procedures this workspace can run on a schedule or an event."
                >
                  <div className="toolbar-actions">
                    <AppButton
                      type="button"
                      onClick={() => void toggleRecording()}
                      disabled={!botId}
                    >
                      {recording ? "Stop recording" : "Record browser task"}
                    </AppButton>
                    <AppButton type="button" className="primary" onClick={openSkillCreate}>
                      New skill
                    </AppButton>
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger>
                        <Button type="button" variant="ghost" aria-label="Create a routine">
                          New routine
                        </Button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Content
                        align="end"
                        sideOffset={6}
                        className="routine-menu-content"
                      >
                        <DropdownMenu.Item
                          disabled={!botId || !skillItems.length}
                          onSelect={() => openRoutineCreate("cron")}
                        >
                          On a schedule
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          disabled={!botId || !skillItems.length}
                          onSelect={() => openRoutineCreate("webhook")}
                        >
                          From a webhook
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          disabled={
                            !botId ||
                            !skillItems.length ||
                            bots.filter((bot) => bot.id !== botId).length === 0
                          }
                          onSelect={() => openRoutineCreate("inter_bot_message")}
                        >
                          When another bot messages
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          disabled={!botId || !skillItems.length}
                          onSelect={() => openRoutineCreate("file_change")}
                        >
                          When a file changes
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          disabled={!botId || !skillItems.length}
                          onSelect={() => beginConnectorRoutine()}
                        >
                          When a Gmail or Calendar event arrives
                        </DropdownMenu.Item>
                      </DropdownMenu.Content>
                    </DropdownMenu.Root>
                  </div>
                </PanelHeader>
                {routineWebhookSetup && (
                  <output className="routine-webhook-setup">
                    <strong>Save this webhook secret now</strong>
                    <p>DeadLetterBot stores only its hash, so it cannot be shown again.</p>
                    <code>POST {routineWebhookSetup.url}</code>
                    <code>X-Routine-Secret: {routineWebhookSetup.secret}</code>
                    <AppButton type="button" onClick={() => setRoutineWebhookSetup(null)}>
                      Done
                    </AppButton>
                  </output>
                )}
                {newConnectorRoutineOpen && (
                  <form
                    className="skill-editor"
                    onSubmit={(event) => void saveConnectorRoutine(event)}
                  >
                    <h3>New connector routine</h3>
                    <label htmlFor="agentos-control-11">
                      Routine name
                      <TextField.Root
                        id="agentos-control-11"
                        value={routineDraftName}
                        onChange={(event) => setRoutineDraftName(event.target.value)}
                        maxLength={120}
                        required
                        className="app-field"
                      />
                    </label>
                    <div className="form-field">
                      <span>Bot</span>
                      <AppSelect
                        aria-label="Bot"
                        value={routineDraftBotId}
                        onChange={(event) => {
                          const nextBotId = event.target.value;
                          setRoutineDraftBotId(nextBotId);
                          const compatibleSkills = skillItems.filter(
                            (skill) => !skill.ownerBotId || skill.ownerBotId === nextBotId,
                          );
                          setRoutineDraftSkillId(compatibleSkills[0]?.id ?? "");
                        }}
                      >
                        {bots
                          .filter((bot) => bot.role !== "subagent")
                          .map((bot) => (
                            <option key={bot.id} value={bot.id}>
                              {bot.name}
                            </option>
                          ))}
                      </AppSelect>
                    </div>
                    <div className="form-field">
                      <span>Skill</span>
                      <AppSelect
                        aria-label="Skill"
                        value={routineDraftSkillId}
                        onChange={(event) => setRoutineDraftSkillId(event.target.value)}
                      >
                        {skillItems
                          .filter(
                            (skill) => !skill.ownerBotId || skill.ownerBotId === routineDraftBotId,
                          )
                          .map((skill) => (
                            <option key={skill.id} value={skill.id}>
                              {skill.name}
                            </option>
                          ))}
                      </AppSelect>
                    </div>
                    <div className="form-field form-field--connector">
                      <span>Connector</span>
                      <div className="connector-select-row">
                        <AppSelect
                          aria-label="Connector"
                          value={routineDraftConnectorService}
                          onChange={(event) =>
                            setRoutineDraftConnectorService(
                              event.target.value as "gmail" | "google-calendar",
                            )
                          }
                        >
                          <option value="gmail">Gmail</option>
                          <option value="google-calendar">Google Calendar</option>
                        </AppSelect>
                        <ConnectorBrandIcon
                          service={routineDraftConnectorService}
                          size={20}
                          className="connector-brand-icon connector-brand-icon--inline"
                        />
                      </div>
                    </div>
                    {routineDraftConnectorService === "gmail" && (
                      <label htmlFor="agentos-control-15">
                        Sender email (optional)
                        <TextField.Root
                          id="agentos-control-15"
                          type="email"
                          value={routineDraftConnectorSender}
                          onChange={(event) => setRoutineDraftConnectorSender(event.target.value)}
                          maxLength={200}
                          placeholder="name@example.com"
                          className="app-field"
                        />
                      </label>
                    )}
                    <label htmlFor="agentos-control-16">
                      {routineDraftConnectorService === "gmail"
                        ? "Subject contains (optional)"
                        : "Event title contains"}
                      <TextField.Root
                        id="agentos-control-16"
                        value={routineDraftConnectorSubject}
                        onChange={(event) => setRoutineDraftConnectorSubject(event.target.value)}
                        maxLength={200}
                        placeholder="Project update"
                        className="app-field"
                      />
                    </label>
                    {routineDraftConnectorService === "gmail" ? (
                      <label htmlFor="agentos-control-17">
                        Gmail search query (optional)
                        <TextField.Root
                          id="agentos-control-17"
                          value={routineDraftConnectorQuery}
                          onChange={(event) => setRoutineDraftConnectorQuery(event.target.value)}
                          maxLength={200}
                          placeholder="has:attachment"
                          className="app-field"
                        />
                      </label>
                    ) : (
                      <label htmlFor="agentos-control-18">
                        Calendar ID
                        <TextField.Root
                          id="agentos-control-18"
                          value={routineDraftCalendarId}
                          onChange={(event) => setRoutineDraftCalendarId(event.target.value)}
                          maxLength={200}
                          placeholder="primary"
                          className="app-field"
                        />
                      </label>
                    )}
                    <div className="form-field">
                      <span>When a run fails</span>
                      <AppSelect
                        aria-label="When a run fails"
                        value={routineDraftOnError}
                        onChange={(event) =>
                          setRoutineDraftOnError(
                            event.target.value as "notify_user" | "retry" | "pause",
                          )
                        }
                      >
                        <option value="pause">Pause the routine</option>
                        <option value="notify_user">Notify you</option>
                        <option value="retry">Retry</option>
                      </AppSelect>
                    </div>
                    <p>
                      Connect the selected Google service first. The initial poll records a
                      baseline; only new matching events trigger runs.
                    </p>
                    <div className="memory-actions">
                      <AppButton type="submit" className="primary">
                        Create routine
                      </AppButton>
                      <AppButton type="button" onClick={() => setNewConnectorRoutineOpen(false)}>
                        Cancel
                      </AppButton>
                    </div>
                  </form>
                )}
                {taughtDraft && (
                  <form
                    className="skill-editor"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void saveTaughtDraft();
                    }}
                  >
                    <strong>Review skill draft</strong>
                    <label htmlFor="agentos-control-20">
                      Name
                      <TextField.Root
                        id="agentos-control-20"
                        value={taughtDraft.name}
                        onChange={(event) =>
                          setTaughtDraft({ ...taughtDraft, name: event.target.value })
                        }
                        maxLength={120}
                        className="app-field"
                      />
                    </label>
                    <label htmlFor="agentos-control-21">
                      Description
                      <TextArea
                        id="agentos-control-21"
                        value={taughtDraft.description}
                        onChange={(event) =>
                          setTaughtDraft({ ...taughtDraft, description: event.target.value })
                        }
                        rows={2}
                        maxLength={2000}
                        className="app-textarea"
                      />
                    </label>
                    {taughtDraft.steps.map((step, index) => (
                      <div className="skill-step-editor" key={step.id}>
                        <label htmlFor="agentos-control-22">
                          Step {index + 1}
                          <TextArea
                            id="agentos-control-22"
                            value={step.instruction}
                            onChange={(event) => {
                              const steps = taughtDraft.steps.slice();
                              const current = steps[index];
                              if (!current) return;
                              steps[index] = { ...current, instruction: event.target.value };
                              setTaughtDraft({ ...taughtDraft, steps });
                            }}
                            rows={2}
                            maxLength={4000}
                            className="app-textarea"
                          />
                        </label>
                        <label className="skill-approval-toggle">
                          <input
                            type="checkbox"
                            checked={step.approvalRequired}
                            onChange={(event) => {
                              const steps = taughtDraft.steps.slice();
                              const current = steps[index];
                              if (!current) return;
                              steps[index] = { ...current, approvalRequired: event.target.checked };
                              setTaughtDraft({ ...taughtDraft, steps });
                            }}
                          />
                          Require approval before this step
                        </label>
                        <AppButton
                          type="button"
                          onClick={() =>
                            setTaughtDraft({
                              ...taughtDraft,
                              steps: taughtDraft.steps.filter(
                                (_, stepIndex) => stepIndex !== index,
                              ),
                            })
                          }
                          disabled={taughtDraft.steps.length < 2}
                        >
                          Remove step
                        </AppButton>
                      </div>
                    ))}
                    <div className="memory-actions">
                      <AppButton
                        type="button"
                        onClick={() =>
                          setTaughtDraft({
                            ...taughtDraft,
                            steps: [
                              ...taughtDraft.steps,
                              {
                                id: crypto.randomUUID(),
                                instruction: "",
                                approvalRequired: false,
                                onError: "stop",
                                maxAttempts: 3,
                                customPrompt: "",
                              },
                            ],
                          })
                        }
                        disabled={taughtDraft.steps.length >= 20}
                      >
                        Add step
                      </AppButton>
                      <AppButton type="submit">Save skill</AppButton>
                      <AppButton type="button" onClick={() => setTaughtDraft(null)}>
                        Discard draft
                      </AppButton>
                    </div>
                  </form>
                )}
                <h3>Skills</h3>
                {!skillItems.length && (
                  <EmptyState
                    compact
                    icon={ListChecks}
                    title="No skills yet"
                    description="Create a skill or record a browser task to automate repeatable work."
                  />
                )}
                {skillItems.map((skill) => (
                  <article className="memory-entry" key={skill.id}>
                    <strong>{skill.name}</strong>
                    <p>
                      Version {skill.version ?? 1} · {skill.steps.length} steps
                      {skill.description ? ` · ${skill.description}` : ""}
                    </p>
                    {editingSkillId === skill.id && (
                      <div className="skill-editor">
                        <label htmlFor="agentos-control-23">
                          Name
                          <TextField.Root
                            id="agentos-control-23"
                            value={skillDraftName}
                            onChange={(event) => setSkillDraftName(event.target.value)}
                            maxLength={120}
                            className="app-field"
                          />
                        </label>
                        <label htmlFor="agentos-control-24">
                          Description
                          <TextArea
                            id="agentos-control-24"
                            value={skillDraftDescription}
                            onChange={(event) => setSkillDraftDescription(event.target.value)}
                            rows={2}
                            className="app-textarea"
                          />
                        </label>
                        <strong>Steps</strong>
                        {skillDraftSteps.map((step, index) => (
                          <div
                            className="skill-step-editor"
                            key={`${skill.id}-step-${index}`}
                            draggable
                            onDragStart={() => setSkillDragIndex(index)}
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={() => {
                              if (skillDragIndex === null || skillDragIndex === index) return;
                              setSkillDraftSteps((previous) => {
                                const next = previous.slice();
                                const [moved] = next.splice(skillDragIndex, 1);
                                if (!moved) return previous;
                                next.splice(index, 0, moved);
                                return next;
                              });
                              setSkillDragIndex(null);
                            }}
                          >
                            <label htmlFor="agentos-control-25">
                              Step {index + 1}
                              <TextArea
                                id="agentos-control-25"
                                value={step.instruction}
                                onChange={(event) =>
                                  setSkillDraftSteps((previous) =>
                                    previous.map((item, itemIndex) =>
                                      itemIndex === index
                                        ? { ...item, instruction: event.target.value }
                                        : item,
                                    ),
                                  )
                                }
                                rows={3}
                                required
                                className="app-textarea"
                              />
                            </label>
                            <div>
                              <div className="form-field">
                                <span>Error handling</span>
                                <AppSelect
                                  aria-label="Error handling"
                                  value={step.onError}
                                  onChange={(event) =>
                                    setSkillDraftSteps((previous) =>
                                      previous.map((item, itemIndex) =>
                                        itemIndex === index
                                          ? {
                                              ...item,
                                              onError: event.target
                                                .value as SkillStepDraft["onError"],
                                            }
                                          : item,
                                      ),
                                    )
                                  }
                                >
                                  <option value="stop">Stop</option>
                                  <option value="retry">Retry up to 3 times</option>
                                  <option value="skip">Skip step</option>
                                  <option value="notify_user">Notify user</option>
                                  <option value="custom_prompt">Use recovery prompt</option>
                                </AppSelect>
                              </div>
                              {step.onError === "custom_prompt" && (
                                <label htmlFor="agentos-control-27">
                                  Recovery prompt
                                  <TextArea
                                    id="agentos-control-27"
                                    value={step.customPrompt}
                                    onChange={(event) =>
                                      setSkillDraftSteps((previous) =>
                                        previous.map((item, itemIndex) =>
                                          itemIndex === index
                                            ? { ...item, customPrompt: event.target.value }
                                            : item,
                                        ),
                                      )
                                    }
                                    rows={3}
                                    maxLength={2000}
                                    required
                                    className="app-textarea"
                                  />
                                </label>
                              )}
                              {(step.onError === "retry" || step.onError === "custom_prompt") && (
                                <label htmlFor="agentos-control-28">
                                  Maximum failed actions (1–10)
                                  <TextField.Root
                                    id="agentos-control-28"
                                    type="number"
                                    min={1}
                                    max={10}
                                    step={1}
                                    value={step.maxAttempts}
                                    onChange={(event) =>
                                      setSkillDraftSteps((previous) =>
                                        previous.map((item, itemIndex) =>
                                          itemIndex === index
                                            ? { ...item, maxAttempts: Number(event.target.value) }
                                            : item,
                                        ),
                                      )
                                    }
                                    className="app-field"
                                  />
                                </label>
                              )}
                              <label className="skill-approval-toggle">
                                <input
                                  type="checkbox"
                                  checked={step.approvalRequired}
                                  onChange={(event) =>
                                    setSkillDraftSteps((previous) =>
                                      previous.map((item, itemIndex) =>
                                        itemIndex === index
                                          ? { ...item, approvalRequired: event.target.checked }
                                          : item,
                                      ),
                                    )
                                  }
                                />
                                Require approval before this step
                              </label>
                            </div>
                            <AppButton
                              type="button"
                              onClick={() =>
                                setSkillDraftSteps((previous) =>
                                  previous.filter((_, itemIndex) => itemIndex !== index),
                                )
                              }
                              disabled={skillDraftSteps.length < 2}
                            >
                              Remove step
                            </AppButton>
                          </div>
                        ))}
                        <div className="memory-actions">
                          <AppButton
                            type="button"
                            onClick={() =>
                              setSkillDraftSteps((previous) => [
                                ...previous,
                                {
                                  instruction: "",
                                  approvalRequired: false,
                                  onError: "stop",
                                  maxAttempts: 3,
                                  customPrompt: "",
                                },
                              ])
                            }
                          >
                            Add step
                          </AppButton>
                          <AppButton type="button" onClick={() => void saveSkill()}>
                            Save version
                          </AppButton>
                          <AppButton type="button" onClick={() => setEditingSkillId("")}>
                            Cancel
                          </AppButton>
                        </div>
                      </div>
                    )}
                    <div className="memory-actions">
                      <AppButton
                        type="button"
                        onClick={() =>
                          editingSkillId === skill.id ? setEditingSkillId("") : editSkill(skill)
                        }
                      >
                        {editingSkillId === skill.id ? "Close editor" : "Edit"}
                      </AppButton>
                      <AppButton type="button" onClick={() => void testSkill(skill)}>
                        Test skill
                      </AppButton>
                      {skillTests[skill.id] && (
                        <AppButton type="button" onClick={() => void refreshSkillTest(skill)}>
                          Test {skillTests[skill.id]?.status}
                        </AppButton>
                      )}
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger>
                          <Button
                            type="button"
                            variant="ghost"
                            className="icon-button action-more"
                            aria-label={`More actions for ${skill.name}`}
                            title="More actions"
                          >
                            <MoreHorizontal size={16} aria-hidden="true" />
                          </Button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Content align="end" sideOffset={6}>
                          <DropdownMenu.Label>Copy to</DropdownMenu.Label>
                          {bots
                            .filter((bot) => bot.id !== skill.ownerBotId)
                            .map((bot) => (
                              <DropdownMenu.Item
                                key={bot.id}
                                onSelect={() => void assignSkill(skill, bot.id)}
                              >
                                {bot.name}
                              </DropdownMenu.Item>
                            ))}
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item color="red" onSelect={() => void deleteSkill(skill)}>
                            Delete skill
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Root>
                    </div>
                  </article>
                ))}
                <h3>Routines</h3>
                {!routineItems.length && <p className="empty-note">No routines configured.</p>}
                {routineItems.map((routine) => (
                  <article className="memory-entry" key={routine.id}>
                    <div>
                      <strong>{routine.name}</strong>
                      <small>
                        {routineTriggerLabel(routine.trigger, bots)} ·{" "}
                        {routine.enabled ? "enabled" : "paused"}
                      </small>
                    </div>
                    <p>
                      Bot: {bots.find((bot) => bot.id === routine.botId)?.name ?? "Unknown"} ·
                      Skill:{" "}
                      {skillItems.find((skill) => skill.id === routine.skillId)?.name ?? "Unknown"}
                    </p>
                    {editingRoutineId === routine.id && (
                      <div className="skill-editor">
                        <label htmlFor="agentos-control-29">
                          Routine name
                          <TextField.Root
                            id="agentos-control-29"
                            value={routineDraftName}
                            onChange={(event) => setRoutineDraftName(event.target.value)}
                            maxLength={120}
                            className="app-field"
                          />
                        </label>
                        <div className="form-field">
                          <span>Bot</span>
                          <AppSelect
                            aria-label="Bot"
                            value={routineDraftBotId}
                            onChange={(event) => {
                              const nextBotId = event.target.value;
                              setRoutineDraftBotId(nextBotId);
                              const compatibleSkills = skillItems.filter(
                                (skill) => !skill.ownerBotId || skill.ownerBotId === nextBotId,
                              );
                              if (
                                !compatibleSkills.some((skill) => skill.id === routineDraftSkillId)
                              )
                                setRoutineDraftSkillId(compatibleSkills[0]?.id ?? "");
                            }}
                          >
                            {bots
                              .filter((bot) => bot.role !== "subagent")
                              .map((bot) => (
                                <option key={bot.id} value={bot.id}>
                                  {bot.name}
                                </option>
                              ))}
                          </AppSelect>
                        </div>
                        <div className="form-field">
                          <span>Skill</span>
                          <AppSelect
                            aria-label="Skill"
                            value={routineDraftSkillId}
                            onChange={(event) => setRoutineDraftSkillId(event.target.value)}
                          >
                            {skillItems
                              .filter(
                                (skill) =>
                                  !skill.ownerBotId || skill.ownerBotId === routineDraftBotId,
                              )
                              .map((skill) => (
                                <option key={skill.id} value={skill.id}>
                                  {skill.name}
                                </option>
                              ))}
                          </AppSelect>
                        </div>
                        {routine.trigger.type === "cron" && (
                          <>
                            <label htmlFor="agentos-control-32">
                              Five-field cron schedule
                              <TextField.Root
                                id="agentos-control-32"
                                value={routineDraftSchedule}
                                onChange={(event) => setRoutineDraftSchedule(event.target.value)}
                                placeholder="0 9 * * *"
                                className="app-field"
                              />
                            </label>
                            <p>{cronPreview(routineDraftSchedule)}</p>
                          </>
                        )}
                        {routine.trigger.type === "file_change" && (
                          <label htmlFor="agentos-control-33">
                            Workspace path
                            <TextField.Root
                              id="agentos-control-33"
                              value={routineDraftPath}
                              onChange={(event) => setRoutineDraftPath(event.target.value)}
                              placeholder="/home/agent"
                              className="app-field"
                            />
                          </label>
                        )}
                        {routine.trigger.type === "connector_event" && (
                          <>
                            <div className="form-field form-field--connector">
                              <span>Connector</span>
                              <div className="connector-select-row">
                                <AppSelect
                                  aria-label="Connector"
                                  value={routineDraftConnectorService}
                                  onChange={(event) =>
                                    setRoutineDraftConnectorService(
                                      event.target.value as "gmail" | "google-calendar",
                                    )
                                  }
                                >
                                  <option value="gmail">Gmail</option>
                                  <option value="google-calendar">Google Calendar</option>
                                </AppSelect>
                                <ConnectorBrandIcon
                                  service={routineDraftConnectorService}
                                  size={20}
                                  className="connector-brand-icon connector-brand-icon--inline"
                                />
                              </div>
                            </div>
                            {routineDraftConnectorService === "gmail" && (
                              <label htmlFor="agentos-control-35">
                                Sender email (optional)
                                <TextField.Root
                                  id="agentos-control-35"
                                  type="email"
                                  value={routineDraftConnectorSender}
                                  onChange={(event) =>
                                    setRoutineDraftConnectorSender(event.target.value)
                                  }
                                  maxLength={200}
                                  placeholder="name@example.com"
                                  className="app-field"
                                />
                              </label>
                            )}
                            <label htmlFor="agentos-control-36">
                              {routineDraftConnectorService === "gmail"
                                ? "Subject contains (optional)"
                                : "Event title contains"}
                              <TextField.Root
                                id="agentos-control-36"
                                value={routineDraftConnectorSubject}
                                onChange={(event) =>
                                  setRoutineDraftConnectorSubject(event.target.value)
                                }
                                maxLength={200}
                                placeholder="Project update"
                                className="app-field"
                              />
                            </label>
                            {routineDraftConnectorService === "gmail" ? (
                              <label htmlFor="agentos-control-37">
                                Gmail search query (optional)
                                <TextField.Root
                                  id="agentos-control-37"
                                  value={routineDraftConnectorQuery}
                                  onChange={(event) =>
                                    setRoutineDraftConnectorQuery(event.target.value)
                                  }
                                  maxLength={200}
                                  placeholder="has:attachment"
                                  className="app-field"
                                />
                              </label>
                            ) : (
                              <label htmlFor="agentos-control-38">
                                Calendar ID
                                <TextField.Root
                                  id="agentos-control-38"
                                  value={routineDraftCalendarId}
                                  onChange={(event) =>
                                    setRoutineDraftCalendarId(event.target.value)
                                  }
                                  maxLength={200}
                                  placeholder="primary"
                                  className="app-field"
                                />
                              </label>
                            )}
                            <p>Choose a filter so the routine only runs for matching events.</p>
                          </>
                        )}
                        <div className="form-field">
                          <span>When a run fails</span>
                          <AppSelect
                            aria-label="When a run fails"
                            value={routineDraftOnError}
                            onChange={(event) =>
                              setRoutineDraftOnError(
                                event.target.value as "notify_user" | "retry" | "pause",
                              )
                            }
                          >
                            <option value="pause">Pause the routine</option>
                            <option value="notify_user">Notify you</option>
                            <option value="retry">Retry</option>
                          </AppSelect>
                        </div>
                        {routine.trigger.type === "inter_bot_message" && (
                          <div className="form-field">
                            <span>Sender bot filter</span>
                            <AppSelect
                              aria-label="Sender bot filter"
                              value={routineDraftSenderBotId}
                              onChange={(event) => setRoutineDraftSenderBotId(event.target.value)}
                            >
                              <option value="">Any bot</option>
                              {bots
                                .filter(
                                  (bot) => bot.id !== routineDraftBotId && bot.role !== "subagent",
                                )
                                .map((bot) => (
                                  <option key={bot.id} value={bot.id}>
                                    {bot.name}
                                  </option>
                                ))}
                            </AppSelect>
                          </div>
                        )}
                        <div className="memory-actions">
                          <AppButton type="button" onClick={() => void saveRoutineEdit(routine)}>
                            Save routine
                          </AppButton>
                          <AppButton type="button" onClick={() => setEditingRoutineId("")}>
                            Cancel
                          </AppButton>
                        </div>
                      </div>
                    )}
                    <p>
                      Last run:{" "}
                      {routine.lastTriggeredAt
                        ? new Date(routine.lastTriggeredAt).toLocaleString()
                        : "never"}
                    </p>
                    {routine.trigger.type === "cron" && (
                      <p>
                        Next run:{" "}
                        {routine.nextRunAt
                          ? new Date(routine.nextRunAt).toLocaleString()
                          : "not scheduled"}
                        {routine.cronTimezone ? ` (${routine.cronTimezone})` : ""}
                      </p>
                    )}
                    {routine.trigger.type === "webhook" && (
                      <p>
                        Webhook: POST {`${baseUrl.replace(/\/$/, "")}/v1/webhooks/${routine.id}`}
                      </p>
                    )}
                    {routineHistory[routine.id]?.slice(0, 20).map((run) => (
                      <details key={run.id}>
                        <summary>
                          {new Date(run.triggeredAt).toLocaleString()} · {run.status}
                          {run.durationMs ? ` · ${run.durationMs}ms` : ""}
                        </summary>
                        <p>{run.inputSummary}</p>
                        <p>{run.outputSummary || run.errorMessage || "No result summary"}</p>
                      </details>
                    ))}
                    <div className="memory-actions">
                      <AppButton type="button" onClick={() => editRoutine(routine)}>
                        Edit
                      </AppButton>
                      <AppButton
                        type="button"
                        onClick={() => void updateRoutine(routine, { enabled: !routine.enabled })}
                      >
                        {routine.enabled ? "Pause" : "Resume"}
                      </AppButton>
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger>
                          <Button
                            type="button"
                            variant="ghost"
                            className="icon-button action-more"
                            aria-label={`More actions for ${routine.name}`}
                            title="More actions"
                          >
                            <MoreHorizontal size={16} aria-hidden="true" />
                          </Button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Content align="end" sideOffset={6}>
                          <DropdownMenu.Item
                            onSelect={() => void updateRoutine(routine, { test: true })}
                          >
                            Test run
                          </DropdownMenu.Item>
                          <DropdownMenu.Item onSelect={() => void loadRoutineHistory(routine)}>
                            History
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item
                            color="red"
                            onSelect={() => void updateRoutine(routine, { delete: true })}
                          >
                            Delete routine
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Root>
                    </div>
                  </article>
                ))}
              </section>
            ) : workspace === "memory" ? (
              <section className="messages memory-view kitty-panel-enter">
                <PanelHeader title="Memory">
                  <AppButton type="button" onClick={() => void loadMemories()}>
                    Refresh
                  </AppButton>
                  <AppButton type="button" onClick={() => void exportMemories()}>
                    Export JSON
                  </AppButton>
                </PanelHeader>
                {!!memoryReviewSuggestions.length && (
                  <section aria-labelledby="memory-review-heading">
                    <h3 id="memory-review-heading">Suggested memory changes</h3>
                    <p className="empty-note">
                      Review each change. Updates and deletions are applied only after you accept.
                    </p>
                    {memoryReviewSuggestions.map((suggestion) => (
                      <article className="memory-entry" key={suggestion.id}>
                        <small>
                          {suggestion.action === "delete"
                            ? "Possible removal"
                            : "Possible correction"}{" "}
                          · {new Date(suggestion.createdAt).toLocaleString()}
                        </small>
                        <p>
                          <strong>Saved memory</strong>
                          <br />
                          {suggestion.existingContent}
                        </p>
                        {suggestion.currentContent !== suggestion.existingContent && (
                          <p className="empty-note">
                            This memory changed after the suggestion was created. Dismiss it and
                            review the current memory.
                          </p>
                        )}
                        {suggestion.action === "update" && suggestion.proposedContent && (
                          <p>
                            <strong>Suggested replacement</strong>
                            <br />
                            {suggestion.proposedContent}
                          </p>
                        )}
                        {suggestion.action === "delete" && (
                          <p>
                            <strong>Why it was suggested</strong>
                            <br />
                            {suggestion.reason ||
                              "The latest conversation may indicate this fact is no longer valid."}
                          </p>
                        )}
                        <div className="memory-actions">
                          <AppButton
                            type="button"
                            disabled={suggestion.currentContent !== suggestion.existingContent}
                            onClick={() => void resolveMemoryReview(suggestion, "accept")}
                          >
                            {suggestion.action === "delete" ? "Delete memory" : "Accept update"}
                          </AppButton>
                          <AppButton
                            type="button"
                            onClick={() => void resolveMemoryReview(suggestion, "reject")}
                          >
                            Dismiss
                          </AppButton>
                        </div>
                      </article>
                    ))}
                  </section>
                )}
                {!memoryEntries.length && (
                  <EmptyState
                    icon={BrainCircuit}
                    title="No saved memories"
                    description="Facts the agent retains for this bot will appear here after conversations."
                  />
                )}
                {memoryEntries.map((memory) => (
                  <article className="memory-entry" key={memory.id}>
                    <div>
                      <span className="memory-scope">{memory.scope}</span>
                      <small>
                        {memory.source} · updated {new Date(memory.updatedAt).toLocaleString()}
                        {memory.staleAfter
                          ? ` · stale after ${new Date(memory.staleAfter).toLocaleString()}`
                          : " · no expiry"}
                      </small>
                    </div>
                    <p>{memory.content}</p>
                    <div className="memory-actions">
                      <AppButton type="button" onClick={() => void loadMemoryEvidence(memory)}>
                        {memoryEvidence[memory.id] ? "Hide evidence" : "Evidence"}
                      </AppButton>
                      <AppButton type="button" onClick={() => void editMemory(memory)}>
                        Edit
                      </AppButton>
                      <AppButton
                        type="button"
                        className="danger-quiet"
                        onClick={() => void deleteMemory(memory)}
                      >
                        Delete
                      </AppButton>
                    </div>
                    {memoryEvidence[memory.id]?.length ? (
                      <ul>
                        {(memoryEvidence[memory.id] ?? []).map((entry) => (
                          <li key={entry.id}>
                            Supported by turn {entry.turnId} ·{" "}
                            {new Date(entry.createdAt).toLocaleString()}
                          </li>
                        ))}
                      </ul>
                    ) : memoryEvidence[memory.id] ? (
                      <p className="empty-note">No automatic extraction evidence is recorded.</p>
                    ) : null}
                  </article>
                ))}
              </section>
            ) : workspace === "chat" ? (
              <div className={`chat-stage${openArtifact ? " has-artifact" : ""}`}>
                <div
                  className="messages sp-scroll"
                  ref={scrollRef}
                  onScroll={(event) => {
                    handleConversationScroll();
                    setMainScrolled(event.currentTarget.scrollTop > 64);
                  }}
                >
                  {signedIn && status !== "connected" ? <OfflineBanner /> : null}
                  {historyPending && !items.length ? (
                    <div className="chat-skeleton">
                      <Skeleton lines={2} label="Loading conversation" />
                      <Skeleton lines={4} label="Loading conversation" />
                    </div>
                  ) : !items.length ? (
                    <Welcome
                      botName={selectedBot?.name}
                      disabled={!botId}
                      onPick={(suggestion) => {
                        setDraft(suggestion);
                        composerRef.current?.focus();
                      }}
                    />
                  ) : null}
                  <TranscriptView
                    items={items}
                    scrollRef={scrollRef}
                    stickToBottom={!showJumpToLatest}
                    botName={selectedBot?.name ?? "Agent"}
                    botId={botId}
                    baseUrl={baseUrl}
                    token={token}
                    workingLabel={activeRun ? agentActivity || "Thinking…" : undefined}
                    activeRunId={activeRun || undefined}
                    turnDurationMs={turnDurationMs}
                    turnStopped={turnStopped}
                    onDecide={decide}
                    onEdit={(item) => {
                      void branchFromMessage(item);
                    }}
                    onRetry={(text) => {
                      if (activeRun) {
                        queuedRef.current = { prompt: text, attachments: [] };
                        setQueuedFollowUp({ prompt: text, attachments: [] });
                        return;
                      }
                      void dispatchPrompt(text, []);
                    }}
                    onRoutine={(text) =>
                      openRoutineCreate("cron", { name: chatTitleFromPrompt(text) })
                    }
                    onOpenFile={(file) => setOpenArtifact(file)}
                    onNotice={(message) => setNotice(message)}
                    onError={(err) => setError(err instanceof Error ? err.message : String(err))}
                  />
                  {turnError ? (
                    <TurnErrorCard
                      message={turnError}
                      onDismiss={() => setTurnError("")}
                      onRetry={() => {
                        const text = [...items]
                          .reverse()
                          .find((item) => item.role === "user" && item.content.trim())
                          ?.content.trim();
                        setTurnError("");
                        if (!text || status !== "connected") return;
                        if (activeRun) {
                          queuedRef.current = { prompt: text, attachments: [] };
                          setQueuedFollowUp({ prompt: text, attachments: [] });
                          return;
                        }
                        void dispatchPrompt(text, []);
                      }}
                    />
                  ) : null}
                </div>
                {openArtifact ? (
                  <ArtifactPanel
                    file={openArtifact}
                    baseUrl={baseUrl}
                    token={token}
                    botId={botId}
                    onClose={() => setOpenArtifact(null)}
                    onNotice={(message) => setNotice(message)}
                    onError={(err) => setError(err instanceof Error ? err.message : String(err))}
                  />
                ) : null}
              </div>
            ) : null}
            <ToastStack
              error={error}
              notice={notice}
              onDismissError={() => setError("")}
              onDismissNotice={() => setNotice("")}
            />
            {workspace === "chat" &&
              (!screenMode ||
                (screenPresentation !== "fullscreen" &&
                  screenMode !== "handoff" &&
                  screenMode !== "control")) && (
                <div className="composer-dock" ref={composerDockRef}>
                  {chatHostStatus.fix ? (
                    <output className="host-setup-banner">
                      <p>{chatHostStatus.line}</p>
                      <button type="button" onClick={() => void applyHostFix(chatHostStatus.fix)}>
                        {chatHostStatus.fixLabel}
                      </button>
                    </output>
                  ) : null}
                  <form
                    className={[
                      "composer",
                      dragOver ? "dragover" : "",
                      composerMultiline ? "is-multiline" : "",
                      draft.trim() || pendingFiles.length > 0 ? "is-ready" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onSubmit={(e) => void sendPrompt(e)}
                  >
                    {queuedFollowUp ? (
                      <p className="composer-queue">
                        <span>
                          Will send after this step
                          {queuedFollowUp.prompt ? `: ${queuedFollowUp.prompt.slice(0, 80)}` : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            queuedRef.current = null;
                            setQueuedFollowUp(null);
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!activeRun || !botId) return;
                            void window.agentOS.send({
                              type: "interrupt",
                              agentId: botId,
                              runId: activeRun,
                            });
                          }}
                        >
                          Send now
                        </button>
                      </p>
                    ) : null}
                    <ComposerTray
                      chips={pendingFiles}
                      onRemove={removeChip}
                      onRetry={(id) => {
                        const file = retryFiles.current.get(id);
                        if (!file) return;
                        setPendingFiles((current) =>
                          current.map((item) =>
                            item.id === id
                              ? { ...item, status: "uploading", error: undefined }
                              : item,
                          ),
                        );
                        void uploadChip(id, file);
                      }}
                      onEditText={(chip) => {
                        if (!chip.text) return;
                        setDraft((current) =>
                          current ? `${current}\n\n${chip.text}` : (chip.text ?? ""),
                        );
                        removeChip(chip.id);
                      }}
                    />
                    <button
                      type="button"
                      className="composer-icon"
                      title="Attach files"
                      aria-label="Attach files"
                      disabled={!botId}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Plus size={18} aria-hidden="true" />
                    </button>
                    <TextArea
                      ref={composerRef}
                      aria-label={
                        botId
                          ? `Message ${selectedBot?.name ?? "your agent"}`
                          : "Connect and choose a bot"
                      }
                      value={draft}
                      onChange={(event) => {
                        setDraft(event.target.value);
                        setCaret(event.target.selectionStart ?? event.target.value.length);
                        setSuggestIndex(0);
                        const node = event.target;
                        node.style.height = "0px";
                        const next = composerBoxHeight(node.scrollHeight, window.innerHeight);
                        node.style.height = `${next}px`;
                        setComposerMultiline(next > 48);
                      }}
                      onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
                      onPaste={(event) => {
                        const data = event.clipboardData;
                        const files: File[] = [];
                        const push = (file: File | null) => {
                          if (!file) return;
                          if (
                            files.some(
                              (existing) =>
                                existing.name === file.name &&
                                existing.size === file.size &&
                                existing.type === file.type &&
                                existing.lastModified === file.lastModified,
                            )
                          ) {
                            return;
                          }
                          files.push(file);
                        };
                        if (data.files) for (const file of Array.from(data.files)) push(file);
                        if (data.items) {
                          for (const item of Array.from(data.items)) {
                            if (item.kind === "file") push(item.getAsFile());
                          }
                        }
                        const plain = data.getData("text/plain") ?? "";
                        const kind = classifyPaste({
                          shiftKey: shiftHeld.current,
                          plainText: plain,
                          fileCount: files.length,
                        });
                        if (kind === "inline") return;
                        event.preventDefault();
                        if (kind === "files") {
                          void addDroppedFiles(files).catch((err) =>
                            setError(err instanceof Error ? err.message : String(err)),
                          );
                        } else if (kind === "text-chip") addTextChip(plain);
                        else if (kind === "link") addLinkChip(plain.trim());
                      }}
                      placeholder={
                        botId
                          ? `Message ${selectedBot?.name ?? "your agent"}`
                          : "Connect and choose a bot"
                      }
                      disabled={!botId}
                      rows={1}
                      onKeyUp={(event) => {
                        if (event.key === "Shift") shiftHeld.current = false;
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Shift") shiftHeld.current = true;
                        if (
                          suggestions.length > 0 &&
                          (event.key === "ArrowDown" || event.key === "ArrowUp")
                        ) {
                          event.preventDefault();
                          setSuggestIndex((current) => {
                            const next = event.key === "ArrowDown" ? current + 1 : current - 1;
                            return (next + suggestions.length) % suggestions.length;
                          });
                          return;
                        }
                        if (
                          suggestions.length > 0 &&
                          event.key === "Enter" &&
                          suggestions[suggestionPick]
                        ) {
                          event.preventDefault();
                          chooseSuggestion(suggestions[suggestionPick]);
                          return;
                        }
                        if (event.key === "Escape") {
                          event.currentTarget.blur();
                          return;
                        }
                        if (
                          event.key === "ArrowUp" &&
                          !draft &&
                          event.currentTarget.selectionStart === 0
                        ) {
                          const last = [...items].reverse().find((item) => item.role === "user");
                          if (last?.content) {
                            event.preventDefault();
                            setDraft(last.content);
                          }
                          return;
                        }
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }}
                      className="app-textarea"
                    />
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      hidden
                      onChange={(event) => {
                        const files = event.target.files;
                        if (files?.length)
                          void addDroppedFiles(files).catch((err) =>
                            setError(err instanceof Error ? err.message : String(err)),
                          );
                        event.target.value = "";
                      }}
                    />
                    <ComposerSuggest
                      items={suggestions}
                      selected={suggestionPick}
                      onHover={setSuggestIndex}
                      onChoose={chooseSuggestion}
                    />
                    {voiceInterim ? <p className="composer-interim">{voiceInterim}</p> : null}
                    <div className="composer-footer">
                      <button
                        type="button"
                        className="composer-mode"
                        onClick={() => showWorkspace("model")}
                      >
                        {modelLabelFor(selectedBot)}
                      </button>
                      <button
                        type="button"
                        className={`composer-mode${composerSurface !== "chat" ? " is-on" : ""}`}
                        aria-pressed={composerSurface !== "chat"}
                        title="Where this message runs. This PC is the real computer. VM is the cloud browser."
                        onClick={() => {
                          surfaceTouched.current = true;
                          setComposerSurface((mode) =>
                            mode === "chat" ? "host" : mode === "host" ? "vm" : "chat",
                          );
                        }}
                      >
                        {composerSurface === "host"
                          ? "This PC"
                          : composerSurface === "vm"
                            ? "VM"
                            : "Chat"}
                      </button>
                      {listening ? (
                        <span className="composer-wave" aria-hidden="true">
                          {voiceLevels.map((level, index) => (
                            <i key={index} style={{ height: `${4 + Math.round(level * 12)}px` }} />
                          ))}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        className={`composer-icon${listening ? " is-listening" : ""}`}
                        aria-label={listening ? "Stop voice input" : "Voice input"}
                        aria-pressed={listening}
                        title={listening ? "Stop dictation" : "Dictate"}
                        onClick={() => void toggleVoice()}
                      >
                        <Mic size={16} aria-hidden="true" />
                      </button>
                      <Button
                        type={
                          activeRun && !draft.trim() && pendingFiles.length === 0
                            ? "button"
                            : "submit"
                        }
                        variant="solid"
                        className={`primary${activeRun && !draft.trim() && pendingFiles.length === 0 ? " is-stop" : ""}`}
                        disabled={
                          activeRun && !draft.trim() && pendingFiles.length === 0
                            ? false
                            : sendingPrompt ||
                              !botId ||
                              status !== "connected" ||
                              (!draft.trim() && pendingFiles.length === 0)
                        }
                        aria-busy={sendingPrompt}
                        aria-label={
                          activeRun && !draft.trim() && pendingFiles.length === 0
                            ? "Stop run"
                            : sendingPrompt
                              ? "Sending message"
                              : "Send message"
                        }
                        title="Send · Enter"
                        onClick={
                          activeRun && !draft.trim() && pendingFiles.length === 0
                            ? () => stopActiveRun()
                            : undefined
                        }
                      >
                        <span className="composer-send-glyph">
                          {sendingPrompt ? (
                            <LoaderCircle className="glyph spin" aria-hidden="true" />
                          ) : (
                            <>
                              <ArrowUp className="glyph composer-glyph-send" aria-hidden="true" />
                              <Square className="glyph composer-glyph-stop" aria-hidden="true" />
                            </>
                          )}
                        </span>
                      </Button>
                    </div>
                  </form>
                </div>
              )}
            <AlertDialog.Root
              open={confirmation !== null}
              onOpenChange={(open) => {
                if (!open && confirmation) resolveConfirmation(false);
              }}
            >
              {confirmation && (
                <AlertDialog.Content maxWidth="440px">
                  <AlertDialog.Title>{confirmation.title}</AlertDialog.Title>
                  <AlertDialog.Description>{confirmation.description}</AlertDialog.Description>
                  <div className="memory-actions">
                    <AlertDialog.Cancel>
                      <AppButton type="button">Cancel</AppButton>
                    </AlertDialog.Cancel>
                    <AppButton
                      type="button"
                      className={confirmation.destructive ? "danger" : "primary"}
                      variant="solid"
                      color={confirmation.destructive ? "red" : undefined}
                      onClick={() => resolveConfirmation(true)}
                    >
                      {confirmation.confirmLabel}
                    </AppButton>
                  </div>
                </AlertDialog.Content>
              )}
            </AlertDialog.Root>
            <Dialog.Root
              open={memoryEditTarget !== null}
              onOpenChange={(open) => {
                if (!open) setMemoryEditTarget(null);
              }}
            >
              <Dialog.Content maxWidth="540px">
                <Dialog.Title>Edit memory</Dialog.Title>
                <Dialog.Description>
                  Update the fact the agent uses as context. This changes the saved memory
                  immediately.
                </Dialog.Description>
                <form className="skill-editor" onSubmit={(event) => void saveMemoryEdit(event)}>
                  <label htmlFor="agentos-control-41">
                    Memory
                    <TextArea
                      id="agentos-control-41"
                      value={memoryEditDraft}
                      onChange={(event) => setMemoryEditDraft(event.target.value)}
                      rows={6}
                      maxLength={4000}
                      required
                      className="app-textarea"
                    />
                  </label>
                  <div className="memory-actions">
                    <Dialog.Close>
                      <AppButton type="button">Cancel</AppButton>
                    </Dialog.Close>
                    <AppButton
                      type="submit"
                      className="primary"
                      disabled={
                        !memoryEditDraft.trim() ||
                        memoryEditDraft.trim() === memoryEditTarget?.content
                      }
                    >
                      Save memory
                    </AppButton>
                  </div>
                </form>
              </Dialog.Content>
            </Dialog.Root>
            <Dialog.Root open={skillCreateOpen} onOpenChange={setSkillCreateOpen}>
              <Dialog.Content maxWidth="540px">
                <Dialog.Title>New skill</Dialog.Title>
                <Dialog.Description>
                  Draft steps from a description or enter them manually. Review and approve any
                  generated checkpoints before saving.
                </Dialog.Description>
                <Tabs.Root defaultValue="draft">
                  <Tabs.List aria-label="Skill creation method">
                    <Tabs.Trigger value="draft">Draft with AI</Tabs.Trigger>
                    <Tabs.Trigger value="manual">Create manually</Tabs.Trigger>
                  </Tabs.List>
                  <Tabs.Content value="draft">
                    <form
                      className="skill-editor"
                      onSubmit={(event) => void draftSkillFromDescription(event)}
                    >
                      <label htmlFor="agentos-control-42">
                        Task description
                        <TextArea
                          id="agentos-control-42"
                          value={skillCreateDescription}
                          onChange={(event) => setSkillCreateDescription(event.target.value)}
                          rows={6}
                          maxLength={6000}
                          required
                          placeholder="Describe the task and what a successful result should look like."
                          className="app-textarea"
                        />
                        <small>{skillCreateDescription.length}/6000</small>
                      </label>
                      <div className="memory-actions">
                        <Dialog.Close>
                          <AppButton type="button" disabled={skillDrafting}>
                            Cancel
                          </AppButton>
                        </Dialog.Close>
                        <AppButton
                          type="submit"
                          className="primary"
                          disabled={skillDrafting || !skillCreateDescription.trim()}
                        >
                          {skillDrafting ? "Drafting…" : "Draft steps"}
                        </AppButton>
                      </div>
                    </form>
                  </Tabs.Content>
                  <Tabs.Content value="manual">
                    <form
                      className="skill-editor"
                      onSubmit={(event) => void createSkillManually(event)}
                    >
                      <label htmlFor="agentos-control-43">
                        Name
                        <TextField.Root
                          id="agentos-control-43"
                          value={skillManualName}
                          onChange={(event) => setSkillManualName(event.target.value)}
                          maxLength={120}
                          required
                          className="app-field"
                        />
                      </label>
                      <label htmlFor="agentos-control-44">
                        Instructions
                        <TextArea
                          id="agentos-control-44"
                          value={skillManualInstructions}
                          onChange={(event) => setSkillManualInstructions(event.target.value)}
                          rows={7}
                          required
                          placeholder={"Open the project dashboard\nSummarize the latest activity"}
                          className="app-textarea"
                        />
                      </label>
                      <div className="memory-actions">
                        <Dialog.Close>
                          <AppButton type="button">Cancel</AppButton>
                        </Dialog.Close>
                        <AppButton type="submit" className="primary">
                          Create skill
                        </AppButton>
                      </div>
                    </form>
                  </Tabs.Content>
                </Tabs.Root>
              </Dialog.Content>
            </Dialog.Root>
            <Dialog.Root open={routineCreateOpen} onOpenChange={setRoutineCreateOpen}>
              <Dialog.Content maxWidth="560px">
                <Dialog.Title>New routine</Dialog.Title>
                <Dialog.Description>
                  This routine runs a skill on the selected bot when its trigger fires.
                </Dialog.Description>
                <form className="skill-editor" onSubmit={(event) => void createRoutine(event)}>
                  <label htmlFor="agentos-control-45">
                    Name
                    <TextField.Root
                      id="agentos-control-45"
                      value={routineCreateName}
                      onChange={(event) => setRoutineCreateName(event.target.value)}
                      maxLength={120}
                      required
                      className="app-field"
                    />
                  </label>
                  <div className="form-field">
                    <span>Skill</span>
                    <AppSelect
                      aria-label="Skill"
                      value={routineCreateSkillId}
                      onChange={(event) => setRoutineCreateSkillId(event.target.value)}
                      required
                    >
                      {skillItems
                        .filter((skill) => !skill.ownerBotId || skill.ownerBotId === botId)
                        .map((skill) => (
                          <option key={skill.id} value={skill.id}>
                            {skill.name}
                          </option>
                        ))}
                    </AppSelect>
                  </div>
                  {routineCreateType === "cron" && (
                    <label htmlFor="agentos-control-47">
                      Schedule (minute hour day month weekday)
                      <TextField.Root
                        id="agentos-control-47"
                        value={routineCreateSchedule}
                        onChange={(event) => setRoutineCreateSchedule(event.target.value)}
                        placeholder="0 9 * * *"
                        required
                        className="app-field"
                      />
                    </label>
                  )}
                  {routineCreateType === "file_change" && (
                    <label htmlFor="agentos-control-48">
                      Workspace path to watch
                      <TextField.Root
                        id="agentos-control-48"
                        value={routineCreateFilePath}
                        onChange={(event) => setRoutineCreateFilePath(event.target.value)}
                        placeholder="/home/agent/project"
                        required
                        className="app-field"
                      />
                    </label>
                  )}
                  {routineCreateType === "inter_bot_message" && (
                    <div className="form-field">
                      <span>Sender bot</span>
                      <AppSelect
                        aria-label="Sender bot"
                        value={routineCreateSenderBotId}
                        onChange={(event) => setRoutineCreateSenderBotId(event.target.value)}
                      >
                        <option value="">Any bot</option>
                        {bots
                          .filter((bot) => bot.id !== botId && bot.role !== "subagent")
                          .map((bot) => (
                            <option key={bot.id} value={bot.id}>
                              {bot.name}
                            </option>
                          ))}
                      </AppSelect>
                    </div>
                  )}
                  {routineCreateType === "webhook" && (
                    <p>A one-time signing secret will be shown after the routine is created.</p>
                  )}
                  <div className="memory-actions">
                    <Dialog.Close>
                      <AppButton type="button">Cancel</AppButton>
                    </Dialog.Close>
                    <AppButton type="submit" className="primary">
                      Create routine
                    </AppButton>
                  </div>
                </form>
              </Dialog.Content>
            </Dialog.Root>
          </ErrorBoundary>
        </main>
        <aside className="sp-right" aria-label="Agent">
          <div
            className="sp-resize sp-resize--right"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize agent panel"
            onPointerDown={(event) => startPanelResize("right", event)}
          />
          <div className="sp-now">
            <div className="sp-agent-top">
              {rightTab === "library" ? (
                <button
                  type="button"
                  className="sp-agent-circle"
                  aria-label="Search library"
                  title="Search"
                  onClick={() => setCommandOpen(true)}
                >
                  <Search size={18} aria-hidden="true" />
                </button>
              ) : (
                <span className="sp-agent-top-spacer" aria-hidden="true" />
              )}
              <button
                type="button"
                className="sp-agent-circle"
                aria-pressed={inspectorPreference === "open"}
                aria-label={inspectorPreference === "open" ? "Unpin panel" : "Keep panel open"}
                title={
                  inspectorPreference === "open"
                    ? "Open only while the agent is working"
                    : "Keep the panel open"
                }
                onClick={() => {
                  setInspectorPreference((value) => (value === "open" ? "auto" : "open"));
                  setInspectorDismissed(false);
                }}
              >
                <Pin size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="sp-agent-circle"
                aria-label="Hide agent panel"
                title="Hide agent panel"
                onClick={hideInspectorPanel}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="sp-agent-identity">
              <AgentAvatar name={selectedBot?.name ?? "Agent"} size="md" />
              <div className="sp-agent-identity-copy">
                <h2 className="sp-agent-title">{selectedBot?.name ?? "Choose an agent"}</h2>
                <p className="sp-agent-kicker">
                  <span
                    className={`sp-agent-presence${
                      activeRun
                        ? " is-live"
                        : pausedRun
                          ? " is-paused"
                          : selectedBot
                            ? " is-idle"
                            : ""
                    }`}
                    aria-hidden="true"
                  />
                  {activeRun
                    ? "Working"
                    : pausedRun
                      ? "Paused"
                      : selectedBot
                        ? selectedBot.role || "Ready"
                        : "Pick an agent in the library"}
                </p>
              </div>
            </div>
            <div className="sp-tabs" role="tablist" aria-label="Agent panel">
              <button
                type="button"
                role="tab"
                className={`sp-tab${rightTab === "activity" ? " is-active" : ""}`}
                aria-selected={rightTab === "activity"}
                onClick={() => setRightTab("activity")}
              >
                Activity
              </button>
              <button
                type="button"
                role="tab"
                className={`sp-tab${rightTab === "library" ? " is-active" : ""}`}
                aria-selected={rightTab === "library"}
                onClick={() => setRightTab("library")}
              >
                Library
              </button>
            </div>
            <div className="sp-agent-scroll">
              {rightTab === "activity" ? (
                <>
                  {showRunCard ? (
                    <InspectorRunCard
                      running={Boolean(activeRun)}
                      paused={pausedRun}
                      title={runPrompt || agentActivity || "Working on your request"}
                      meta={
                        activeRun
                          ? `${pausedRun ? "Paused" : "Working"} ${elapsedLabel} · ${stepLabel} · ${runModel}`
                          : `Finished · ${formatRunClock(turnDurationMs ?? 0)} · ${stepLabel} · ${runModel}`
                      }
                      onStop={() => stopActiveRun()}
                      onTogglePause={toggleRunPause}
                      onSaveRoutine={
                        !activeRun && !suggestionsHidden
                          ? () =>
                              openRoutineCreate("cron", {
                                name: routineNameFromPrompt(runPrompt),
                              })
                          : undefined
                      }
                      onScheduleDaily={
                        !activeRun && !suggestionsHidden
                          ? () =>
                              openRoutineCreate("cron", {
                                name: routineNameFromPrompt(runPrompt),
                                schedule: "0 9 * * *",
                              })
                          : undefined
                      }
                      onHideSuggestions={
                        !activeRun && !suggestionsHidden
                          ? () => setSuggestionsHidden(true)
                          : undefined
                      }
                    />
                  ) : null}
                  {selectedBot?.hostMaster && hostState?.optedIn ? (
                    <section className="sp-agent-section">
                      <div className="sp-agent-label">This PC</div>
                      <div className="sp-agent-card">
                        <div className="sp-agent-row" style={{ cursor: "default" }}>
                          <span className="sp-agent-row-copy">
                            <span className="sp-agent-row-title">This computer</span>
                            <span className="sp-agent-row-sub">{chatHostStatus.line}</span>
                          </span>
                          {hostState?.phase === "paused" ? (
                            <button
                              type="button"
                              className="host-resume"
                              onClick={() => void applyHostFix("resume")}
                            >
                              Resume
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </section>
                  ) : null}
                  <section className="sp-agent-section">
                    <div className="sp-agent-label">
                      {selectedBot?.hostMaster && hostState?.optedIn ? "VM" : "Computer"}
                    </div>
                    <div className="sp-agent-card">
                      <div className="sp-agent-row sp-agent-row--computer">
                        <button
                          type="button"
                          className="sp-agent-computer-hit"
                          disabled={!botId}
                          onClick={() => {
                            if (!botId) return;
                            setScreenMode((mode) => mode ?? "view");
                            setScreenPresentation("fullscreen");
                          }}
                        >
                          <span className="sp-agent-row-copy">
                            <span className="sp-agent-row-title">
                              {selectedBot?.hostMaster && hostState?.optedIn
                                ? "VM browser"
                                : `${selectedBot?.name ?? "Agent"}'s computer`}
                            </span>
                            <span className="sp-agent-row-sub">
                              {computerInMain
                                ? "Working"
                                : pausedRun
                                  ? "Asleep"
                                  : screenPhase === "live" || activeRun
                                    ? "Awake"
                                    : "Asleep"}
                            </span>
                          </span>
                        </button>
                        <div className="sp-agent-thumb">
                          {!computerInMain && screenMode && screenBotId ? (
                            <AgentScreen
                              chrome="stage"
                              presentation="docked"
                              mode={screenMode}
                              phase={screenPhase}
                              botName={bots.find((bot) => bot.id === screenBotId)?.name ?? "Agent"}
                              modelLabel={modelLabelFor(bots.find((bot) => bot.id === screenBotId))}
                              status={agentActivity || screenStatus}
                              error={screenError}
                              reason={handoff?.reason}
                              interactive={false}
                              canvasRef={setScreenCanvas}
                              paused={pausedRun}
                              onRetry={() => setScreenAttempt((attempt) => attempt + 1)}
                              onClose={() => setScreenMode(null)}
                              onSetMode={() => {}}
                              onReturnControl={() => void returnControl()}
                            />
                          ) : (
                            <div className="sp-stage" aria-hidden="true" />
                          )}
                          {!computerInMain ? (
                            <button
                              type="button"
                              className="sp-agent-takeover"
                              disabled={!botId}
                              aria-label="Take over"
                              onClick={() => {
                                if (!botId) return;
                                setScreenMode("control");
                                setScreenPresentation("fullscreen");
                              }}
                            >
                              <span>Take over</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </section>
                  <section className="sp-agent-section">
                    <div className="sp-agent-label">Model</div>
                    <div className="sp-agent-card">
                      <div className="sp-agent-row" style={{ cursor: "default" }}>
                        <span className="sp-agent-row-title">Model</span>
                        <button
                          type="button"
                          className="sp-agent-pill"
                          onClick={() => showWorkspace("model")}
                          title={
                            inferenceModel.trim() ||
                            (inferenceProviderId ? providerLabel(inferenceProviderId) : "Default")
                          }
                        >
                          <span>
                            {inferenceModel.trim() ||
                              (inferenceProviderId
                                ? providerLabel(inferenceProviderId)
                                : "Default")}
                          </span>
                          <ChevronDown size={14} aria-hidden="true" />
                        </button>
                      </div>
                      <div className="sp-agent-row" style={{ cursor: "default" }}>
                        <span className="sp-agent-row-title">Mode</span>
                        <button
                          type="button"
                          className="sp-agent-pill"
                          onClick={() => showWorkspace("model")}
                        >
                          <span>{retainData ? "Standard" : "Private"}</span>
                          <ChevronDown size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </section>
                </>
              ) : (
                <>
                  <div className="sp-agent-filters">
                    <div
                      className="sp-agent-filters-list"
                      role="tablist"
                      aria-label="Library filters"
                    >
                      {(
                        [
                          ["all", "All"],
                          ["pages", "Pages"],
                          ["media", "Media"],
                          ["files", "Files"],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          className={`sp-agent-chip${libraryFilter === id ? " is-selected" : ""}`}
                          aria-selected={libraryFilter === id}
                          onClick={() => setLibraryFilter(id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="sp-agent-circle"
                      aria-label="Sort library"
                      title="Sort"
                      onClick={() => setNotice("Library sort is coming soon")}
                    >
                      <MoreHorizontal size={18} aria-hidden="true" />
                    </button>
                  </div>
                  {libraryFilter === "files" ? (
                    <LibraryFiles
                      files={chatFiles}
                      query={libraryQuery}
                      onQuery={setLibraryQuery}
                      onOpen={(file) => {
                        setOpenArtifact(file);
                        showWorkspace("chat");
                      }}
                    />
                  ) : (
                    (["Today", "This week", "Earlier"] as const).map((group, groupIndex) => {
                      const libraryItems = memoryEntries
                        .filter((entry) => {
                          if (libraryFilter === "all") return true;
                          if (libraryFilter === "pages")
                            return /url|page|link|web/i.test(entry.content ?? "");
                          if (libraryFilter === "media")
                            return /image|screenshot|photo|media/i.test(entry.content ?? "");
                          return true;
                        })
                        .filter((_, index) => {
                          if (groupIndex === 0) return index < 3;
                          if (groupIndex === 1) return index >= 3 && index < 6;
                          return index >= 6;
                        });
                      const visible = libraryExpanded ? libraryItems : libraryItems.slice(0, 5);
                      if (!libraryItems.length && groupIndex > 0) return null;
                      return (
                        <section className="sp-agent-section" key={group}>
                          <div className="sp-agent-label">{group}</div>
                          <div className="sp-agent-card">
                            {visible.length ? (
                              visible.map((entry) => (
                                <button
                                  type="button"
                                  className="sp-agent-row"
                                  key={entry.id}
                                  onClick={() => showWorkspace("memory")}
                                >
                                  <span className="sp-agent-file-icon" aria-hidden="true">
                                    {/url|page|link|web/i.test(entry.content ?? "") ? (
                                      <Globe size={14} />
                                    ) : (
                                      <FileText size={14} />
                                    )}
                                  </span>
                                  <span className="sp-agent-row-copy">
                                    <span className="sp-agent-row-title" title={entry.content}>
                                      {entry.content}
                                    </span>
                                  </span>
                                  {/url|page|link|web/i.test(entry.content ?? "") ? (
                                    <Globe
                                      className="sp-agent-chevron"
                                      size={16}
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                </button>
                              ))
                            ) : (
                              <div className="sp-agent-row sp-agent-row--empty">
                                <span className="sp-agent-row-copy">
                                  <span className="sp-agent-row-title">
                                    {groupIndex === 0
                                      ? "Nothing saved from this chat yet"
                                      : "No items"}
                                  </span>
                                  {groupIndex === 0 ? (
                                    <span className="sp-agent-row-sub">
                                      Files the agent keeps will show up here
                                    </span>
                                  ) : null}
                                </span>
                              </div>
                            )}
                            {!libraryExpanded && libraryItems.length > 5 ? (
                              <button
                                type="button"
                                className="sp-agent-show-more"
                                onClick={() => setLibraryExpanded(true)}
                              >
                                Show more
                              </button>
                            ) : null}
                          </div>
                        </section>
                      );
                    })
                  )}
                </>
              )}
            </div>
          </div>
        </aside>
      </div>
      <RunPerfPanel live={perfLive} history={perfHistory} />
    </div>
  );
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x2000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x2000));
  }
  return btoa(binary);
}

function parseConversation(value: unknown): ConversationListItem | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.botId !== "string") return null;
  if (typeof row.title !== "string") return null;
  const createdAt = typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString();
  const updatedAt = typeof row.updatedAt === "string" ? row.updatedAt : createdAt;
  return {
    id: row.id,
    botId: row.botId,
    title: row.title,
    titleSource: row.titleSource === "user" ? "user" : "auto",
    createdAt,
    updatedAt,
  };
}

function parseConversationList(value: unknown): ConversationListItem[] {
  if (!value || typeof value !== "object" || !("items" in value)) return [];
  const items = (value as { items: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items.map(parseConversation).filter((row): row is ConversationListItem => Boolean(row));
}

function normalizeHistoryItems(items: ChatItem[]): ChatItem[] {
  return deduplicateTranscriptItems(
    items.filter(
      (item) =>
        item &&
        typeof item.id === "string" &&
        typeof item.runId === "string" &&
        (item.role === "user" || item.role === "assistant" || item.role === "tool") &&
        typeof item.content === "string",
    ),
  ).map((item) => {
    if (item.role !== "tool") return item;
    const fromField =
      item.file &&
      typeof item.file === "object" &&
      typeof item.file.attachmentId === "string" &&
      typeof item.file.name === "string"
        ? parseChatFileArtifact({ ok: true, ...item.file })
        : null;
    const fromContent =
      fromField ??
      (isFileWriteTool(item.toolName) || item.content.includes("attachmentId")
        ? parseChatFileArtifact(item.content)
        : null);
    return fromContent ? { ...item, file: fromContent } : item;
  });
}

function mergeHistoryWithLive(history: ChatItem[], current: ChatItem[]): ChatItem[] {
  const seen = new Set(history.map((item) => `${item.id}:${item.role}`));
  const live = deduplicateTranscriptItems(current).filter((item) => {
    const key = `${item.id}:${item.role}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (item.role === "tool" && !history.some((saved) => saved.id === item.id)) return true;
    if (item.nonce && history.some((saved) => saved.nonce === item.nonce)) return false;
    return !history.some(
      (saved) =>
        saved.runId === item.runId &&
        saved.role === item.role &&
        (saved.content === item.content ||
          (item.role === "assistant" && saved.content.startsWith(item.content))),
    );
  });
  return [...history, ...live];
}

function planStringToSteps(plan: string, currentStep?: number): PlanStep[] {
  const lines = plan
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\d+[.)]\s*|[-*]\s+)/, "").trim())
    .filter(Boolean)
    .slice(0, 8);
  const active = typeof currentStep === "number" ? Math.max(0, currentStep - 1) : 0;
  return lines.map((title, index) => ({
    id: `plan-${index}`,
    title,
    state: index < active ? "completed" : index === active ? "running" : "pending",
  }));
}

function asCoord(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function coordsFromRecord(record: Record<string, unknown>): { x: number; y: number } | null {
  const css =
    record.css && typeof record.css === "object" ? (record.css as Record<string, unknown>) : null;
  const point =
    record.point && typeof record.point === "object"
      ? (record.point as Record<string, unknown>)
      : null;
  const x =
    asCoord(css?.x) ??
    asCoord(record.x) ??
    asCoord(record.toX) ??
    asCoord(point?.x) ??
    asCoord(record.coordinateX) ??
    null;
  const y =
    asCoord(css?.y) ??
    asCoord(record.y) ??
    asCoord(record.toY) ??
    asCoord(point?.y) ??
    asCoord(record.coordinateY) ??
    null;
  if (x === null || y === null) return null;
  return { x, y };
}

function pointerFromToolParams(params: unknown): AgentPointer | null {
  if (!params || typeof params !== "object") return null;
  const args = params as Record<string, unknown>;
  const coords = coordsFromRecord(args);
  if (!coords) return null;
  const action = typeof args.action === "string" ? args.action : "";
  const click = /click|drag|tap|move/i.test(action) ? /click|drag|tap/i.test(action) : false;
  return { ...coords, click };
}

function pointerFromToolResult(result: unknown): AgentPointer | null {
  if (!result || typeof result !== "object") return null;
  const body = result as Record<string, unknown>;
  const coords = coordsFromRecord(body);
  if (!coords) return null;
  const action = typeof body.action === "string" ? body.action : "";
  const click = /click|drag|tap/i.test(action) || body.css != null;
  return { ...coords, click };
}

function modelLabelFor(bot: Bot | undefined): string {
  const provider = bot?.inferenceSettings?.providerId?.trim();
  const model = bot?.inferenceSettings?.model?.trim();
  if (provider && model) return `${provider} · ${model}`;
  return provider || model || "Default model";
}

function previewPayload(value: unknown): string {
  const text = JSON.stringify(value ?? {}, null, 2);
  return text.length > 800 ? `${text.slice(0, 800)}…` : text;
}

function asBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value))
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value.filter((n) => typeof n === "number"));
  if (value && typeof value === "object" && "data" in value)
    return asBytes((value as { data: unknown }).data);
  return new Uint8Array();
}

function keysym(key: string): number | null {
  if (key.length === 1) return key.charCodeAt(0);
  const named: Record<string, number> = {
    Enter: 0xff0d,
    Backspace: 0xff08,
    Tab: 0xff09,
    Escape: 0xff1b,
    ArrowLeft: 0xff51,
    ArrowUp: 0xff52,
    ArrowRight: 0xff53,
    ArrowDown: 0xff54,
  };
  return named[key] ?? null;
}

function DesktopRequired() {
  return (
    <div className="app-shell">
      <p className="desktop-required">
        The chat UI runs in the Electron window. Keep this Vite server running, then start Electron
        from the repository root with <code>pnpm --filter @agentos/desktop electron</code>.
      </p>
    </div>
  );
}

function Root() {
  const key = clerkPublishableKey();
  if (!key) return <App />;
  return (
    <React.Suspense fallback={<div className="auth-loading">Loading secure sign-in…</div>}>
      <ClerkBoundary publishableKey={key}>{(clerk) => <App clerk={clerk} />}</ClerkBoundary>
    </React.Suspense>
  );
}

const GalleryPage = React.lazy(() => import("./gallery.tsx"));

function GalleryRoot() {
  return (
    <React.Suspense fallback={<div className="auth-loading">Loading gallery…</div>}>
      <GalleryPage />
    </React.Suspense>
  );
}

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("root mount node is missing");
const isGallery =
  window.location.pathname === "/__gallery" || window.location.hash === "#/__gallery";
applySizeSettings(readSizeSettings());
mirrorAppearanceToCompanion();
createRoot(rootElement).render(
  <React.StrictMode>
    <ThemeController>
      <ErrorBoundary fallbackTitle="DeadLetterBot hit a display error">
        {isGallery ? (
          <GalleryRoot />
        ) : typeof window.agentOS?.onFrame === "function" ? (
          <Root />
        ) : (
          <DesktopRequired />
        )}
      </ErrorBoundary>
    </ThemeController>
  </React.StrictMode>,
);
