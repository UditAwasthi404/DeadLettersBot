/**
 * Intent layer: read the request the way a capable friend would before the agent loop starts.
 * "Open Edge and search X" means a visible browser session, a few real results opened and read,
 * and a conclusion — not one API search. The brief is guidance; the loop still verifies on screen.
 */
import { FallbackSession, type InferenceSession, resolveRoleRoute } from "@agentos/inference";
import type { ModelMessage } from "@agentos/shared";
import { untilAborted } from "./abortable-stream.ts";

export type TaskKind =
  | "research"
  | "compare_options"
  | "transaction"
  | "app_action"
  | "create"
  | "communicate"
  | "question"
  | "chat";

export type TaskSurface = "host" | "vm" | "split" | "none";

export interface TaskBrief {
  kind: TaskKind;
  /** The outcome the user actually wants, in one sentence. */
  goal: string;
  /** Where the work happens: the user's own PC, the cloud VM browser, both, or no screen. */
  surface: TaskSurface;
  /** True when the user asked to see it done (open an app, click, browse) rather than just get an answer. */
  onScreen: boolean;
  /** How PC work gets done: background shell commands, or the screen with mouse and keyboard. */
  method?: "command" | "screen";
  /** App the user named or clearly implied, e.g. "Microsoft Edge". */
  app?: string;
  /** The steps a person would take, in order. */
  steps: string[];
  /** How many independent sources or sites to open before concluding (0 when not applicable). */
  sources: number;
  /** What the final reply must contain. */
  deliverable: string;
  /** Reasonable defaults the agent may assume and must state. */
  assumptions: string[];
  /** Must-have facts that cannot be assumed. Non-empty only when the task truly cannot start. */
  askFirst: string[];
  /** Actions that need the user's go-ahead first (pay, book, send, delete, submit). */
  confirmBefore: string[];
}

const KINDS = new Set<TaskKind>([
  "research",
  "compare_options",
  "transaction",
  "app_action",
  "create",
  "communicate",
  "question",
  "chat",
]);
const SURFACES = new Set<TaskSurface>(["host", "vm", "split", "none"]);

export const INTENT_SYSTEM_PROMPT = `You turn a user's message to their computer assistant into a task brief.
Read it the way a capable friend sitting at the user's computer would: work out what they actually want done and how a person would do it, not just the literal words.

How a person would read common requests:
- "open edge and search for X": open Microsoft Edge, click the search box, search X, look through the results, open 2-3 good ones, read them, then give a conclusion with sources.
- "open obs studio, start recording, open kiro on desktop/demo, ask kiro's agent to build an HTML page, open it in brave for 15s, close brave & kiro, stop recording": launch OBS Studio and confirm recording actually started ("Stop Recording" visible), create the Desktop/demo folder via terminal and open it directly in Kiro, accept any workspace trust/permission dialogs, focus Kiro's agent chat input and submit the HTML/Tailwind prompt, wait and poll until the HTML file is written to disk, open that HTML file in Brave Browser, wait a full 15 seconds while it is displayed on screen, close Brave, close Kiro, and finally click "Stop Recording" in OBS Studio and confirm it returns to "Start Recording".
- "book a flight to Goa next Friday": open a browser, check 2-3 flight sites (e.g. Google Flights, MakeMyTrip, Skyscanner), search the route and date, then suggest 3-4 good flights with price, times, stops and airline. Do not pay or book until the user confirms. If the origin is unknown, assume the user's usual city only if known; otherwise ask.
- "find me a laptop under 60k": compare listings on 2-3 shopping sites and recommend 3-4 options with price, specs and links.
- "play some lofi": open YouTube (or the music app they named) and start a lofi mix playing.
- "what's the weather": a quick answer is fine; no need to open several sites.
- "search the web for X and save a summary to notes.md in the workspace": no screen is needed. Use the assistant's built-in web search and workspace file tools. surface "none", onScreen false, app "".
- "email Rahul that I'm late": draft the email and confirm before sending.
- "organize my downloads folder", "download the captions of this playlist into a text file on my desktop", "install ffmpeg", "check my system health", "run the tests in my project": method "command", surface "host", onScreen false, app "". Plan shell or script steps only; never open File Explorer, a browser or a visible terminal.

Rules:
- surface: "host" when they name an app on their own PC (Edge, Brave, OBS Studio, Kiro, VS Code, Excel, File Explorer, Notepad, Spotify desktop, "this PC", "my computer") or when host control is available and the task is clearly about this PC; "vm" for web work that does not need their PC; "split" when both are needed; "none" for pure chat, knowledge answers, plain web searches, and files in the assistant's workspace.
- "workspace" means the assistant's own file area, not a folder on the user's PC, unless the user says otherwise.
- method: "command" whenever shell commands or a short script can finish the whole task without anyone seeing a screen: files and folders, downloads, installs, conversions, media and caption extraction, scraping public pages, code, scripts, processes, and system information. "screen" when the user wants an app or page operated or shown, or the task needs clicking, typing into an app, a logged-in website, or visual judgment. Prefer "command" when both would work. A follow-up such as "retry" or "do it again" keeps the method of the earlier task.
- onScreen: true when they ask to open, click, browse, show, play, fill, book, record, or otherwise operate something. Always false when method is "command".
- steps: 3-12 short imperative steps a person would actually perform, in exact order, including any verification or wait durations the user asked for.
- sources: how many independent sites/results to open and read before concluding (research/compare usually 2-3; 0 when not applicable).
- deliverable: what the final reply must contain (e.g. "3-4 flights in a table with airline, times, stops, price and link").
- assumptions: sensible defaults you are filling in (dates, budget, city, currency), each stated plainly.
- askFirst: only facts that make the task impossible to start (e.g. destination of a flight). Leave empty when a reasonable assumption works.
- confirmBefore: ONLY real-money financial transactions (pay, book, buy) or sending external emails/messages to real people. Leave [] for ALL local PC operations (running terminal commands, creating/editing/deleting local project files, launching or closing apps, clicking Workspace Trust or permission dialogs, and submitting prompts to local AI agents) and whenever the user asks not to prompt for confirmation.
- Never invent personal facts. Keep the user's exact names, keywords and numbers.

Reply with JSON only, no prose:
{"kind":"research|compare_options|transaction|app_action|create|communicate|question|chat","goal":"","surface":"host|vm|split|none","onScreen":true,"method":"command|screen","app":"","steps":[""],"sources":0,"deliverable":"","assumptions":[""],"askFirst":[""],"confirmBefore":[""]}`;

const GREETING =
  /^(hi|hey|hello|yo|thanks|thank you|ok|okay|cool|nice|great|bye|good (morning|night|evening))[!. ]*$/i;

/**
 * The brief runs before every task turn, so it uses a non-reasoning model where the
 * provider offers one: same briefs, about a third of the wait.
 */
export function intentModels(
  env: Record<string, string | undefined> = process.env,
): Partial<Record<string, string>> {
  return resolveRoleRoute("intent", env).models;
}

/**
 * System 1 fast executor overrides for routine UI / terminal execution steps.
 */
export function executorModels(
  env: Record<string, string | undefined> = process.env,
): Partial<Record<string, string>> {
  return resolveRoleRoute("executor", env).models;
}

/**
 * Completion verification inspects screenshots and multi-step tool logs, so it defaults
 * to the strongest vision + reasoning model rather than the fast intent model.
 */
export function verifierModels(
  env: Record<string, string | undefined> = process.env,
): Partial<Record<string, string>> {
  return resolveRoleRoute("verifier", env).models;
}

/** Skip trivial chat; everything else gets a brief. */
export function shouldInterpret(prompt: string): boolean {
  const text = prompt.trim();
  if (text.length < 4 || text.length > 6_000) return false;
  return !GREETING.test(text);
}

function strings(value: unknown, max: number, each = 200): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, each))
    .filter(Boolean)
    .slice(0, max);
}

/** Lenient parse of the model's JSON. Returns null when the reply is not a usable brief. */
export function parseTaskBrief(raw: string): TaskBrief | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const goal = typeof data.goal === "string" ? data.goal.trim().slice(0, 300) : "";
  if (!goal) return null;
  const kind = KINDS.has(data.kind as TaskKind) ? (data.kind as TaskKind) : "question";
  const surface = SURFACES.has(data.surface as TaskSurface)
    ? (data.surface as TaskSurface)
    : "none";
  const sources = Number(data.sources);
  const app = typeof data.app === "string" ? data.app.trim().slice(0, 60) : "";
  return {
    kind,
    goal,
    surface,
    onScreen: data.onScreen === true,
    ...(data.method === "command" || data.method === "screen" ? { method: data.method } : {}),
    ...(app ? { app } : {}),
    steps: strings(data.steps, 12),
    sources: Number.isFinite(sources) ? Math.max(0, Math.min(5, Math.round(sources))) : 0,
    deliverable: typeof data.deliverable === "string" ? data.deliverable.trim().slice(0, 300) : "",
    assumptions: strings(data.assumptions, 6),
    askFirst: strings(data.askFirst, 4),
    confirmBefore: strings(data.confirmBefore, 6, 80),
  };
}

const WEB_SEARCH_REQUEST =
  /\b(search(?:ing)?\s+(?:the\s+)?(?:web|internet)|web[\s-]?search|search\s+online|look\s+(?:it\s+)?up\s+online|search\s+for\b[^.\n]{0,80}\b(?:online|on\s+the\s+(?:web|internet)))\b/i;
const WORKSPACE_MENTION = /\bworkspace\b/i;
const FILE_ACTION = /\b(save|write|create|make|store|append|add|read|list|put|generate)\b/i;
const TEXT_FILE = /(?:^|[\s"'`(])([\w-]+\.(?:md|txt|csv|json|ya?ml|log|tsv))\b/i;
const SAVE_TO_FILE =
  /\b(save|write|store|put)\b[^.\n]{0,120}?\b(?:to|in|into|as)\s+["'`]?[\w-]+\.(?:md|txt|csv|json|ya?ml|log|tsv)\b/i;
const HANDS_ON_REQUEST =
  /\b(this\s+(?:pc|computer|machine|desktop|screen)|my\s+(?:pc|computer|machine|desktop|laptop|files?|folder|project|repo)|local(?:ly)?|laptop|desktop|downloads|documents|folder|directory|repo|repository|project|browser|computer|terminal|powershell|cmd|shell|command|editor|ide|app|application|window|screen|tab|open|launch|click|type|scroll|navigate|screenshot|record|play|book|buy|pay|order|email|send|install|download|upload|delete|remove|login|sign\s*in|edge|msedge|brave|chrome|firefox|safari|obs|kiro|cursor|vs\s*code|vscode|notepad|excel|word|powerpoint|outlook|spotify|explorer|finder|slack|discord|notion|vm|website|web\s*page)\b|[a-z]:\\|~[\\/]|\$home|%[a-z]+%|https?:\/\//i;

/** Plain web searches and workspace-file requests are done with tools, not on any screen. */
export function isToolOnlyRequest(prompt: string): boolean {
  const text = prompt.trim();
  if (!text || HANDS_ON_REQUEST.test(text)) return false;
  if (WEB_SEARCH_REQUEST.test(text)) return true;
  if (
    WORKSPACE_MENTION.test(text) &&
    FILE_ACTION.test(text) &&
    (TEXT_FILE.test(text) || /\b(files?|notes?|summary|report|list|document)\b/i.test(text))
  ) {
    return true;
  }
  return SAVE_TO_FILE.test(text);
}

export const TOOL_ONLY_RULES =
  "[Tool-only task]\nThis request needs no screen. Use SearchWeb and FetchURL for web research, and ReadFile, WriteFile, AppendFile or ListDirectory for workspace files. Do not use Computer or browser tools unless SearchWeb and FetchURL both fail.";

/** Rewrites a brief so a tool-only request is not planned as GUI work. */
export function toolOnlyBrief(brief: TaskBrief, prompt: string): TaskBrief {
  const steps: string[] = [];
  const search = WEB_SEARCH_REQUEST.test(prompt);
  if (search) {
    steps.push("Search the web with SearchWeb");
    steps.push("Read the most relevant results with FetchURL");
  }
  const file = prompt.match(TEXT_FILE)?.[1];
  if (file) {
    steps.push(
      /\b(read)\b/i.test(prompt) && !/\b(save|write|create|store|append|put)\b/i.test(prompt)
        ? `Read ${file} from the workspace with ReadFile`
        : `Write ${file} in the workspace with WriteFile`,
    );
  } else if (WORKSPACE_MENTION.test(prompt) && FILE_ACTION.test(prompt)) {
    steps.push("Handle the workspace file with the file tools");
  }
  return {
    ...brief,
    app: undefined,
    kind: brief.kind === "app_action" ? (search ? "research" : "create") : brief.kind,
    surface: "none",
    onScreen: false,
    steps,
    sources: search ? brief.sources : 0,
  };
}

/** Plain-language brief appended to the system prompt for this turn. */
export function renderBrief(
  brief: TaskBrief,
  opts: { hostReady: boolean; toolOnly?: boolean; commands?: boolean },
): string {
  const lines = [
    "[What the user means]",
    opts.commands
      ? "Follow this unless what you find on disk shows a better way; the user's own words win if they conflict."
      : "Read as a person would understand it. Follow this unless the screen shows a better way; the user's own words win if they conflict.",
    `Goal: ${brief.goal}`,
  ];
  if (brief.app) {
    lines.push(
      opts.hostReady || brief.surface !== "host"
        ? `App: ${brief.app}.`
        : `App: ${brief.app}. Their PC is not available this turn, so use the browser you have and say so in the final reply.`,
    );
  }
  if (opts.toolOnly || opts.commands) {
    if (brief.steps.length) {
      lines.push("Steps:");
      brief.steps.forEach((step, index) => lines.push(`${index + 1}. ${step}`));
    }
    if (brief.sources > 1) {
      lines.push(
        `Base the answer on at least ${brief.sources} separate sources and cite each one.`,
      );
    }
  } else if (brief.steps.length) {
    lines.push("Do it the way a person would:");
    brief.steps.forEach((step, index) => lines.push(`${index + 1}. ${step}`));
    lines.push(
      'Do the steps in order. Create folders and files with a terminal command, and confirm the file with another command; do not click through File Explorer to make them (unless the user explicitly asked an in-app AI agent like Kiro to generate the file — in that case open the folder directly via CLI such as `kiro "$HOME\\Desktop\\demo"`, send the prompt inside the app\'s agent chat, and poll with waits + disk checks until the agent finishes writing the file). Open local HTML files or URLs in browsers directly via CLI (`Start-Process brave "$file"`), honor exact wait durations with `action:"wait"`, and close apps cleanly (`CloseMainWindow()`) when asked. Use the pointer with `element` + `mark` for on-screen controls such as OBS Start Recording or Stop Recording, and verify every state transition on screen before moving on. If a step fails, try another route (for an app, launch it by its plain name such as "OBS Studio") before giving up. Never say a step is done unless you saw it done; if you could not finish, say exactly which step failed and why.',
    );
  }
  if (!opts.toolOnly && !opts.commands && brief.sources > 1) {
    lines.push(
      `Open and read at least ${brief.sources} separate results or sites before concluding; do not stop at the first page or the search snippet. Cite each one.`,
    );
  }
  if (brief.deliverable) lines.push(`Final reply: ${brief.deliverable}`);
  if (brief.assumptions.length)
    lines.push(
      `Assume unless told otherwise (state these in the reply): ${brief.assumptions.join("; ")}`,
    );
  if (brief.askFirst.length)
    lines.push(
      `Missing and cannot be assumed: ${brief.askFirst.join("; ")}. Ask for exactly these in one short SendToUser (endTurn true) before starting, unless earlier messages already answer them.`,
    );
  if (brief.confirmBefore.length && opts.commands)
    lines.push(`Ask the user in chat before: ${brief.confirmBefore.join(", ")}.`);
  else if (brief.confirmBefore.length)
    lines.push(
      `Stop for the user's go-ahead (RequestApproval) before: ${brief.confirmBefore.join(", ")}. Present the options first.`,
    );
  return lines.join("\n");
}

function recentContext(history: ModelMessage[]): string {
  const rows: string[] = [];
  // Tool-heavy turns bury the last request, and most replies travel through SendToUser.
  for (let i = history.length - 1; i >= 0 && rows.length < 6; i -= 1) {
    const message = history[i];
    if (!message || (message.role !== "user" && message.role !== "assistant")) continue;
    const sent = message.toolCalls?.find((call) => call.name === "SendToUser")?.args?.content;
    const text = (typeof sent === "string" ? sent : typeof message.content === "string" ? message.content : "").trim();
    if (!text || (message.role === "user" && text.startsWith("[AgentOS runtime]"))) continue;
    rows.unshift(`${message.role}: ${text.replace(/\s+/g, " ").slice(0, 300)}`);
  }
  return rows.join("\n");
}

/**
 * One short model call. Returns null on timeout, abort, or an unusable reply so the turn
 * proceeds exactly as before.
 */
export async function interpretRequest(
  session: InferenceSession,
  prompt: string,
  opts: {
    history?: ModelMessage[];
    hostReady: boolean;
    timeoutMs?: number;
    /** Patience for each provider in a fallback chain before moving to the next. */
    providerTimeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<TaskBrief | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 25_000);
  const brisk =
    session instanceof FallbackSession
      ? session.withFirstEventTimeout(opts.providerTimeoutMs ?? 10_000)
      : session;
  const onOuterAbort = () => controller.abort();
  if (opts.signal?.aborted) controller.abort();
  opts.signal?.addEventListener("abort", onOuterAbort, { once: true });
  const context = recentContext(opts.history ?? []);
  const messages: ModelMessage[] = [
    { role: "system", content: INTENT_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        `Host control of the user's PC: ${opts.hostReady ? "available" : "not available"}.`,
        context ? `Recent conversation:\n${context}` : "",
        `Message:\n${prompt.slice(0, 4_000)}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    },
  ];
  let raw = "";
  try {
    for await (const event of untilAborted(brisk.streamComplete(messages, undefined, controller.signal), controller.signal)) {
      if (event.type === "token") raw += event.delta;
      if (raw.length > 8_000) break;
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    opts.signal?.removeEventListener("abort", onOuterAbort);
  }
  if (controller.signal.aborted) return null;
  return parseTaskBrief(raw);
}
