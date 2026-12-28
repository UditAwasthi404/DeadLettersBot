/**
 * Compact desktop-control executor that runs on a local Ollama model.
 *
 * A small model cannot take the full agent context, so it gets the task, the
 * plan, recent actions and a short list of on-screen marks, and answers with
 * one constrained action. Anything it cannot do safely goes back to the main
 * model on the same step.
 */

export interface LocalHostMark {
  id: number;
  name: string;
  role?: string;
}

export interface LocalHostStep {
  action: string;
  target: string;
  ok: boolean;
  summary: string;
}

export interface LocalHostView {
  task: string;
  plan: string;
  frontWindow: string;
  marks: readonly LocalHostMark[];
  history: readonly LocalHostStep[];
  screenSize?: string;
}

export type LocalHostDecision =
  | { kind: "act"; args: Record<string, unknown> }
  | { kind: "handoff"; reason: string };

export interface LocalHostConfig {
  model: string;
  baseUrl: string;
  timeoutMs: number;
  contextTokens: number;
}

const MARK_BUDGET = 32;
const MAX_LOCAL_STREAK = 8;
const MAX_LOCAL_STRIKES = 2;

const CHROME_LABEL =
  /^(minimi[sz]e|maximi[sz]e|restore|close|close tab|new tab|tab search|back|forward|reload|refresh|view site information|bookmark this tab|add this page to favou?rites.*|extensions|settings and more.*|start|show hidden icons|show desktop|workspace button|open gemini in chrome|ask google|control your music.*|enter reading mode.*)$/i;
const SYSTEM_LABEL =
  /\bpinned$|\brunning windows?\b|memory usage|tray input indicator|internet access|battery status|^volume |^clock |^notifications \d|\[\d+\]$/i;
const RISKY_LABEL =
  /\b(delete|remove|erase|uninstall|format|reset|discard|pay|buy|purchase|checkout|order|subscribe|send|post|publish|tweet|share|sign out|log out|logout|shut ?down|restart|install|download|allow|grant|trust|accept|agree|confirm|close|quit|exit|stop|kill|end task|transfer|donate|submit|save|upload|reply|empty)\b/i;
const SAFE_KEYS = new Set([
  "enter",
  "tab",
  "escape",
  "esc",
  "up",
  "down",
  "left",
  "right",
  "pagedown",
  "pageup",
  "home",
  "end",
  "space",
  "ctrl+f",
  "ctrl+l",
  "ctrl+a",
  "f5",
]);
const STOP_WORDS = new Set(
  "the and for with this that then from into open click type search tell me my on in to of a an is it pc computer page first result using use app https http www com start process".split(
    " ",
  ),
);

export function localHostConfig(
  env: Record<string, string | undefined> = process.env,
): LocalHostConfig | null {
  const model = (env.AGENTOS_LOCAL_HOST_MODEL ?? "").trim();
  if (!model || model === "0" || model === "off") return null;
  const base = (env.AGENTOS_LOCAL_HOST_URL || env.OLLAMA_BASE_URL || "http://127.0.0.1:11434")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/v1$/, "");
  const timeout = Number(env.AGENTOS_LOCAL_HOST_TIMEOUT_MS);
  return {
    model,
    baseUrl: base,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 4_000,
    contextTokens: 2048,
  };
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
}

function norm(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const BROWSER_FRONT = /(chrome|edge|firefox|brave|opera|vivaldi)\s*$/i;

function isInput(mark: LocalHostMark): boolean {
  return mark.role === "Edit" || mark.role === "ComboBox" || mark.role === "Document";
}

/** A browser's Document is the whole web page, so only real fields take typing there. */
function typeTargets(view: LocalHostView, marks: readonly LocalHostMark[]): LocalHostMark[] {
  const browser = BROWSER_FRONT.test(view.frontWindow);
  const fields = marks.filter(
    (mark) =>
      mark.role === "Edit" || mark.role === "ComboBox" || (mark.role === "Document" && !browser),
  );
  const usable = fields.length
    ? fields
    : marks.filter((mark) => mark.role !== "Document" && FIELD_LABEL.test(mark.name));
  return usable.filter(
    (mark) =>
      !/password|passcode|card|cvv|otp/i.test(mark.name) &&
      !(
        /address (and search )?bar|omnibox/i.test(mark.name) &&
        !/address bar|url bar/i.test(view.task)
      ),
  );
}

/** Keep the marks a small model is likely to need, in their original order. */
export function pickLocalMarks(
  view: Pick<LocalHostView, "task" | "plan" | "marks"> & { frontWindow?: string },
): LocalHostMark[] {
  const browser = BROWSER_FRONT.test(view.frontWindow ?? "");
  const focus = new Set(words(`${view.task} ${view.plan}`));
  const taskText = ` ${norm(`${view.task} ${view.plan}`)} `;
  const scored: Array<{ mark: LocalHostMark; score: number; index: number }> = [];
  view.marks.forEach((mark, index) => {
    const name = mark.name.trim();
    if (!name || name === "icon" || name.length < 2) return;
    if (browser && mark.role === "Document") return;
    if (
      /address (and search )?bar|omnibox/i.test(name) &&
      !/address bar|url bar/i.test(view.task)
    ) {
      return;
    }
    const label = norm(name);
    const named = label.length > 3 && taskText.includes(` ${label} `);
    const hits = words(name).filter((word) => focus.has(word)).length;
    const chrome = CHROME_LABEL.test(name) || SYSTEM_LABEL.test(name);
    if (chrome && !named && hits === 0) return;
    let score = hits * 10 + (named ? 20 : 0);
    if (isInput(mark)) score += 8;
    if (/\bsearch\b/i.test(name)) score += 4;
    if (chrome) score -= 6;
    score -= index * 0.05;
    scored.push({ mark, score, index });
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, MARK_BUDGET)
    .sort((a, b) => a.index - b.index)
    .map((row) => row.mark);
}

export const LOCAL_HOST_SYSTEM = `You control a Windows PC one step at a time. Reply with one JSON object.
Actions:
{"action":"click","mark":N} click the listed control
{"action":"double_click","mark":N}
{"action":"type","mark":N,"text":"...","submit":true} type into that field; submit:true presses Enter
{"action":"key","key":"enter"} press a key
{"action":"scroll","direction":"down"}
{"action":"wait"} wait for a page that is still loading
{"action":"launch","target":"App name"} open an app the task names
{"action":"open_url","url":"https://..."} open a URL written in the task
{"action":"handoff"} the task is finished, the next step needs a shell command or file work, the target is not listed, or you are unsure
Rules: do the next unfinished step of the task. Use only listed mark numbers. Do not repeat a step that already worked. Prefer type with submit:true for search boxes. Never click window close or taskbar items unless the task asks.`;

const PASSIVE_ACTIONS = new Set(["screenshot", "wait", "elements", "windows", "move"]);

function planSteps(plan: string): string[] {
  return plan
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
}

const WAIT_ONLY =
  /^(?:wait|pause)\b(?!.*\b(?:then|and)\s+(?:click|type|press|select|open|search|scroll)\b)/i;
const OPEN_STEP =
  /^(?:(?:in|into|using|with|from|on)\b[^,]*,\s*)?(?:launch|open|start|navigate|go to|visit|load)\b|^(?:enter|type|paste|input)\s+["'“]?https?:\/\//i;

function covers(step: LocalHostStep, line: string): boolean {
  const target = new Set(words(step.target));
  if (words(line).some((word) => target.has(word))) return true;
  if ((step.action === "run" || step.action === "launch") && OPEN_STEP.test(line)) {
    return !/\b(?:result|post|link|article|video)\b/i.test(line);
  }
  if (step.action === "type" && ENTRY_STEP.test(line)) return true;
  if (step.action === "scroll" && /\bscroll\b/i.test(line)) return true;
  if (
    step.action === "click" &&
    ORDINAL_STEP.test(line) &&
    /\b(?:click|open|select)\b/i.test(line)
  ) {
    return true;
  }
  return false;
}

/** The first plan line that completed actions have not covered yet. */
export function nextPlanStep(
  view: Pick<LocalHostView, "plan" | "history"> & { frontWindow?: string },
): string {
  const steps = planSteps(view.plan);
  if (steps.length < 2) return "";
  let index = 0;
  const skipWaits = () => {
    while (index < steps.length && WAIT_ONLY.test(steps[index] ?? "")) index += 1;
  };
  skipWaits();
  for (const step of view.history) {
    if (!step.ok || PASSIVE_ACTIONS.has(step.action) || index >= steps.length) continue;
    const current = steps[index] ?? "";
    const following = steps[index + 1] ?? "";
    if (covers(step, current)) {
      index += 1;
      // One command often both launches the browser and opens the page.
      const openedUrl = step.target.match(/https?:\/\/[^\s"'`]+/)?.[0];
      if (
        step.action === "run" &&
        OPEN_STEP.test(current) &&
        (OPEN_STEP.test(following) ||
          (openedUrl !== undefined &&
            following.includes(openedUrl) &&
            /address bar|url bar/i.test(following))) &&
        words(following).some((word) => words(step.target).includes(word))
      ) {
        index += 1;
      }
      // Focusing a field and typing into it happen in one action.
      if (
        step.action === "type" &&
        ENTRY_STEP.test(following) &&
        !ORDINAL_STEP.test(following) &&
        !/\b(?:type|enter|input|fill|write)\b/i.test(current)
      ) {
        index += 1;
      }
    } else if (following && covers(step, following)) {
      index += 2;
    }
    skipWaits();
  }
  const current = steps[index] ?? "";
  const last = view.history[view.history.length - 1];
  // Some searches open the matching page directly.
  if (last?.ok && last.action === "type" && ORDINAL_STEP.test(current) && view.frontWindow) {
    const query = last.target.match(/"([^"]+)"$/)?.[1] ?? "";
    const title = norm(view.frontWindow);
    if (query && title.startsWith(norm(query)) && !/\bsearch\b/.test(title)) {
      index += 1;
      skipWaits();
    }
  }
  return steps[index] ?? "";
}

export function buildLocalHostPrompt(view: LocalHostView, marks: readonly LocalHostMark[]): string {
  const upcoming = nextPlanStep(view);
  const history = view.history
    .slice(-6)
    .map(
      (step) =>
        `- ${step.ok ? "ok" : "FAILED"} ${step.action}${step.target ? ` ${step.target}` : ""}: ${step.summary.slice(0, 110)}`,
    )
    .join("\n");
  const list = marks
    .map((mark) => `${mark.id} ${isInput(mark) ? "[input] " : ""}${mark.name.slice(0, 60)}`)
    .join("\n");
  return [
    `Task: ${view.task.slice(0, 600)}`,
    view.plan ? `Plan:\n${view.plan.slice(0, 700)}` : "",
    `Done so far:\n${history || "- nothing yet"}`,
    upcoming ? `Likely next step: ${upcoming}` : "",
    `Front window: ${view.frontWindow.slice(0, 120) || "unknown"}`,
    `Controls:\n${list || "(none)"}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function variant(action: string, fields: Record<string, unknown> = {}) {
  return {
    type: "object",
    properties: { action: { const: action }, ...fields },
    required: ["action", ...Object.keys(fields)],
    additionalProperties: false,
  };
}

/** One shape per action, offering only controls that would pass validation. */
function outputSchema(view: LocalHostView, marks: readonly LocalHostMark[]) {
  const clickable = marks.filter((item) => clickAllowed(item, view));
  const upcoming = nextPlanStep(view);
  const fields = !upcoming || ENTRY_STEP.test(upcoming) ? typeTargets(view, marks) : [];
  const ids = (list: readonly LocalHostMark[]) => ({
    type: "integer",
    enum: list.map((item) => item.id),
  });
  const text = { type: "string" };
  return {
    anyOf: [
      ...(clickable.length
        ? [
            variant("click", { mark: ids(clickable) }),
            variant("double_click", { mark: ids(clickable) }),
          ]
        : []),
      ...(fields.length
        ? [variant("type", { mark: ids(fields), text, submit: { type: "boolean" } })]
        : []),
      variant("key", { key: { type: "string", enum: [...SAFE_KEYS] } }),
      variant("scroll", { direction: { type: "string", enum: ["down", "up"] } }),
      variant("wait"),
      variant("launch", { target: text }),
      variant("open_url", { url: text }),
      variant("handoff"),
    ],
  };
}

function grounded(value: string, source: string): boolean {
  const needle = norm(value);
  if (!needle) return false;
  return ` ${norm(source)} `.includes(` ${needle} `);
}

function riskyFor(name: string, task: string): boolean {
  const match = name.match(RISKY_LABEL);
  if (!match) return false;
  return !grounded(match[0], task);
}

function screenCenter(size: string | undefined): { x: number; y: number } {
  const [w, h] = (size ?? "1280x720").split("x").map(Number);
  return { x: Math.round((w || 1280) / 2), y: Math.round((h || 720) / 2) };
}

const FIELD_LABEL =
  /\b(search|find|type|enter|message|chat|ask|write|input|editor|name|email|query|prompt|filter|comment|note|text)\b/i;
const ORDINAL_STEP =
  /\b(first|second|third|top(?![\s-]+(?:nav|navigation|menu|bar|left|right|corner|header|toolbar|of the))|next|last|latest|newest|any)\b/i;
const ENTRY_STEP =
  /\b(search(?:ing)?|typ(?:e|ing)|enter(?:ing)?|fill|input|writ(?:e|ing)|look up|lookup|query|find|paste|prompt)\b/i;

function typedQuery(view: LocalHostView): string {
  for (let i = view.history.length - 1; i >= 0; i -= 1) {
    const step = view.history[i];
    if (step?.ok && step.action === "type") return step.target.match(/"([^"]+)"$/)?.[1] ?? "";
  }
  return "";
}

/** A click should land on something the task talks about. */
function relevantClick(mark: LocalHostMark, view: LocalHostView): boolean {
  const upcoming = nextPlanStep(view);
  const focus = upcoming || `${view.task} ${view.plan}`;
  const tokens = (text: string) => norm(text).split(" ").filter(Boolean);
  const meaningful = (text: string) =>
    tokens(text).filter((word) => word.length > 1 && !FILLER.has(word));
  const own = tokens(mark.name);
  if (ORDINAL_STEP.test(upcoming) || (!upcoming && ORDINAL_STEP.test(focus) && typedQuery(view))) {
    const query = typedQuery(view);
    const wanted = new Set(meaningful(query || focus));
    if (wanted.size === 0) for (const word of meaningful(view.task)) wanted.add(word);
    return !isInput(mark) && own.some((word) => wanted.has(word));
  }
  const wanted = new Set(meaningful(focus));
  if (own.some((word) => wanted.has(word))) return true;
  return ENTRY_STEP.test(focus) && (isInput(mark) || /\bsearch\b/i.test(mark.name));
}

function clickAllowed(mark: LocalHostMark, view: LocalHostView): boolean {
  if (riskyFor(mark.name, view.task)) return false;
  if (
    (CHROME_LABEL.test(mark.name) || SYSTEM_LABEL.test(mark.name)) &&
    !grounded(mark.name, view.task)
  ) {
    return false;
  }
  return relevantClick(mark, view);
}

const FILLER = new Set(
  "the a an and or to of on in into for with then click press tap open go select choose button tab menu page this that it my pc computer use using app first second third top next last latest newest any result results search article link item entry post video box field enter type input wait load loads navigate launch website site browser".split(
    " ",
  ),
);

const BROWSER_COMMANDS: Array<[RegExp, string]> = [
  [/\b(microsoft )?edge\b/i, "msedge"],
  [/\bchrome\b/i, "chrome"],
  [/\bbrave\b/i, "brave"],
  [/\bfirefox\b/i, "firefox"],
];

/** Turn the model's JSON into HostComputer arguments, or hand the step back. */
export function resolveLocalHostAction(
  raw: unknown,
  view: LocalHostView,
  marks: readonly LocalHostMark[],
): LocalHostDecision {
  const handoff = (reason: string): LocalHostDecision => ({ kind: "handoff", reason });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return handoff("unreadable output");
  const out = raw as Record<string, unknown>;
  const action = typeof out.action === "string" ? out.action : "";
  const str = (key: string) => (typeof out[key] === "string" ? (out[key] as string).trim() : "");
  const source = `${view.task}\n${view.plan}`;
  const last = view.history[view.history.length - 1];
  const mark =
    typeof out.mark === "number" ? marks.find((item) => item.id === out.mark) : undefined;

  switch (action) {
    case "click":
    case "double_click": {
      if (!mark) return handoff("mark is not listed");
      if (riskyFor(mark.name, view.task)) return handoff(`risky control "${mark.name}"`);
      if (
        (CHROME_LABEL.test(mark.name) || SYSTEM_LABEL.test(mark.name)) &&
        !grounded(mark.name, view.task)
      ) {
        return handoff(`window chrome "${mark.name}"`);
      }
      if (last && last.action === action && norm(last.target) === norm(mark.name)) {
        return handoff("repeated click");
      }
      if (!relevantClick(mark, view)) return handoff(`unrelated control "${mark.name}"`);
      return { kind: "act", args: { action, mark: mark.id, element: mark.name } };
    }
    case "type": {
      const text = str("text");
      if (!mark) return handoff("type needs a listed field");
      const upcoming = nextPlanStep(view);
      if (upcoming && !ENTRY_STEP.test(upcoming)) return handoff("next step is not typing");
      if (!typeTargets(view, marks).includes(mark)) {
        return handoff(`"${mark.name}" is not a text field`);
      }
      if (!text || text.length > 300 || !grounded(text, source))
        return handoff("text is not from the task");
      if (/password|passcode|card|cvv|otp/i.test(mark.name)) return handoff("sensitive field");
      if (
        /address (and search )?bar|omnibox/i.test(mark.name) &&
        !/address bar|url bar/i.test(view.task)
      ) {
        return handoff("address bar");
      }
      if (
        view.history.some((step) => step.ok && step.action === "type" && step.target.includes(text))
      ) {
        return handoff("already typed");
      }
      return {
        kind: "act",
        args: {
          action,
          mark: mark.id,
          element: mark.name,
          text,
          ...(out.submit === true || /\bsearch\b/i.test(mark.name) ? { submit: true } : {}),
        },
      };
    }
    case "key": {
      const key = str("key").toLowerCase().replace(/\s+/g, "");
      if (!SAFE_KEYS.has(key)) return handoff(`key "${key}" is not allowed`);
      if (last?.action === "key" && last.target === key) return handoff("repeated key");
      return { kind: "act", args: { action, key } };
    }
    case "scroll": {
      const direction = str("direction") === "up" ? "up" : "down";
      if (last?.action === "scroll") return handoff("repeated scroll");
      return {
        kind: "act",
        args: { action, direction, delta: 480, ...screenCenter(view.screenSize) },
      };
    }
    case "wait": {
      if (!last || !["run", "launch", "type", "focus"].includes(last.action)) {
        return handoff("nothing is loading");
      }
      return { kind: "act", args: { action, ms: 1200 } };
    }
    case "launch": {
      const target = str("target");
      if (
        !target ||
        target.length > 80 ||
        /[\r\n|&;<>`$\\/:]/.test(target) ||
        !grounded(target, source) ||
        !` ${norm(source)} `.match(
          new RegExp(
            ` (?:open|launch|start|run|switch to|focus) (?:the |my |up )?${norm(target)} `,
          ),
        )
      ) {
        return handoff("app is not named in the task");
      }
      if (grounded(target, view.frontWindow)) return handoff("app is already in front");
      if (
        view.history.some((step) => step.action === "launch" && norm(step.target) === norm(target))
      ) {
        return handoff("already launched");
      }
      return { kind: "act", args: { action, target } };
    }
    case "open_url": {
      const url = str("url");
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return handoff("invalid url");
      }
      if (
        !/^https?:$/.test(parsed.protocol) ||
        /['"\s`$;|&<>]/.test(url) ||
        !view.task.includes(url)
      ) {
        return handoff("url is not in the task");
      }
      if (view.history.some((step) => step.target.includes(parsed.hostname)))
        return handoff("url already opened");
      const browser = BROWSER_COMMANDS.find(([pattern]) => pattern.test(view.task))?.[1];
      return {
        kind: "act",
        args: {
          action: "run",
          command: browser ? `Start-Process ${browser} '${url}'` : `Start-Process '${url}'`,
        },
      };
    }
    case "handoff":
      return handoff("model handed back");
    default:
      return handoff(`unknown action "${action}"`);
  }
}

/** Plan steps that need reading, reporting or shell work from the main model. */
const MAIN_MODEL_STEP =
  /^(?:read|report|tell|answer|extract|summari[sz]e|find out|note|record|provide|return|reply|prepare|compile|compose|draft|describe|explain|locate|identify|observe|create|rename|delete|remove|write (?:a |the )?(?:file|folder)|save|copy|move|install|download|run|execute|verify|confirm)\b/i;

function needsMainModel(step: string): boolean {
  if (!MAIN_MODEL_STEP.test(step)) return false;
  // "Locate the search box and type ..." is still a typing step.
  return !(
    /^(?:locate|identify|find)\b/i.test(step) &&
    /\b(?:type|enter|input|fill|paste|click|press)\b/i.test(step)
  );
}

/** Steps with exactly one sensible control need no model call. */
export function obviousHostAction(
  view: LocalHostView,
  marks: readonly LocalHostMark[],
  upcoming: string,
): LocalHostDecision | null {
  if (!upcoming || needsMainModel(upcoming)) return null;
  const accept = (raw: Record<string, unknown>) => {
    const decision = resolveLocalHostAction(raw, view, marks);
    return decision.kind === "act" ? decision : null;
  };
  const clickStep = upcoming.replace(/\bsearch (?:results?|list|entry)\b/gi, "result");
  if (ENTRY_STEP.test(clickStep) && !ORDINAL_STEP.test(upcoming)) {
    const steps = planSteps(view.plan);
    const following = steps[steps.indexOf(upcoming) + 1] ?? "";
    const entry =
      /\b(?:click|focus|select|activate|find|locate)\b/i.test(upcoming) &&
      !/\b(?:type|enter|input|fill|write)\b/i.test(upcoming) &&
      /\b(?:type|enter|input|fill|write|search for)\b/i.test(following)
        ? `${upcoming} ${following}`
        : upcoming;
    const quoted = [...view.task.matchAll(/["“]([^"”]{1,120})["”]/g)]
      .map((match) => match[1] ?? "")
      .filter((text) => grounded(text, entry));
    const fields = typeTargets(view, marks).filter((mark) => isInput(mark));
    const search = fields.filter((mark) => /\bsearch\b/i.test(mark.name));
    const field = search.length === 1 ? search[0] : fields.length === 1 ? fields[0] : undefined;
    if (
      quoted.length === 1 &&
      field &&
      (search.length === 1 || !BROWSER_FRONT.test(view.frontWindow))
    ) {
      return accept({
        action: "type",
        mark: field.id,
        text: quoted[0],
        submit:
          /\bsearch\b/i.test(`${entry} ${field.name}`) || /\b(press enter|submit)\b/i.test(entry),
      });
    }
    return null;
  }
  if (ORDINAL_STEP.test(upcoming)) {
    const query = norm(typedQuery(view));
    if (!query || !/\b(first|top)\b/i.test(upcoming)) return null;
    const exact = marks.filter((mark) => !isInput(mark) && norm(mark.name) === query);
    return exact.length === 1 && exact[0] ? accept({ action: "click", mark: exact[0].id }) : null;
  }
  const verb = upcoming.search(/\b(?:click|press|tap|select|choose)\b/i);
  const after = verb < 0 ? "" : upcoming.slice(verb);
  const quoted = /\b(?:then|and)\s+(?:click|press|select|type)\b/i.test(after)
    ? []
    : [...after.matchAll(/["“]([^"”]{2,80})["”]|(?<!\w)'([^']{2,80})'(?!\w)/g)].map(
        (match) => match[1] ?? match[2] ?? "",
      );
  const named =
    quoted.length === 1
      ? quoted[0]
      : upcoming.match(
          /^(?:click|press|tap|select|choose)\s+(?:on\s+)?(?:the\s+)?["“]?(.+?)["”]?(?:\s+(?:button|tab|menu|link|option|icon))?\.?$/i,
        )?.[1];
  if (!named) return null;
  const exact = marks.filter((mark) => !isInput(mark) && norm(mark.name) === norm(named));
  return exact.length === 1 && exact[0] ? accept({ action: "click", mark: exact[0].id }) : null;
}

export async function askLocalHostModel(
  config: LocalHostConfig,
  view: LocalHostView,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<{ decision: LocalHostDecision; raw: string; ms: number }> {
  const started = performance.now();
  const marks = pickLocalMarks(view);
  const upcoming = nextPlanStep(view);
  if (planSteps(view.plan).length > 1 && (!upcoming || needsMainModel(upcoming))) {
    return {
      decision: { kind: "handoff", reason: "model handed back" },
      raw: "",
      ms: 0,
    };
  }
  const shortcut = obviousHostAction(view, marks, upcoming);
  if (shortcut) return { decision: shortcut, raw: "shortcut", ms: 0 };
  const timeout = AbortSignal.timeout(config.timeoutMs);
  const response = await fetchImpl(`${config.baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    body: JSON.stringify({
      model: config.model,
      stream: false,
      think: false,
      keep_alive: "30m",
      format: outputSchema(view, marks),
      options: { temperature: 0, num_ctx: config.contextTokens, num_predict: 80 },
      messages: [
        { role: "system", content: LOCAL_HOST_SYSTEM },
        { role: "user", content: buildLocalHostPrompt(view, marks) },
      ],
    }),
  });
  if (!response.ok) throw new Error(`local model returned ${response.status}`);
  const body = (await response.json()) as { message?: { content?: string } };
  const raw = body.message?.content ?? "";
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  return {
    decision: resolveLocalHostAction(parsed, view, marks),
    raw,
    ms: Math.round(performance.now() - started),
  };
}

function describeTarget(args: Record<string, unknown>): string {
  const parts = [args.element, args.target, args.key, args.command, args.direction]
    .filter((value) => typeof value === "string" && value)
    .map(String);
  if (typeof args.text === "string" && args.text) parts.push(`"${args.text}"`);
  return parts.join(" ").slice(0, 160);
}

/** Per-turn state for the local executor. */
export class LocalHostExecutor {
  private history: LocalHostStep[] = [];
  private marks: LocalHostMark[] = [];
  private frontWindow = "";
  private screenSize: string | undefined;
  private lastWasHost = false;
  private streak = 0;
  private strikes = 0;
  private disabled = false;
  private usedThisStep = false;
  private ready: Promise<boolean> | null = null;
  private warm = false;

  constructor(
    private readonly config: LocalHostConfig,
    private readonly task: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Load the model onto the GPU while the main model takes the first step. */
  prewarm(): void {
    if (this.ready) return;
    this.ready = this.fetchImpl(`${this.config.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: this.config.model,
        messages: [],
        keep_alive: "30m",
        options: { num_ctx: this.config.contextTokens },
      }),
    })
      .then((response) => {
        this.warm = response.ok;
        if (!response.ok) this.disabled = true;
        return response.ok;
      })
      .catch(() => {
        this.disabled = true;
        return false;
      });
  }

  observe(
    toolName: string,
    args: Record<string, unknown>,
    payload: unknown,
    failed: boolean,
  ): void {
    if (toolName !== "HostComputer") {
      this.lastWasHost = false;
      return;
    }
    const row = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const ok = !failed && row.ok !== false && row.verified !== false && !row.forceReplan;
    if (row.stopped === true || row.paused === true || row.needsConfirmation === true) {
      this.disabled = this.disabled || row.stopped === true;
    }
    if (typeof row.frontWindow === "string") this.frontWindow = row.frontWindow;
    if (typeof row.screenSize === "string") this.screenSize = row.screenSize;
    if (Array.isArray(row.marks)) {
      this.marks = row.marks.flatMap((item) => {
        const mark = item as Partial<LocalHostMark> | null;
        return mark && typeof mark.id === "number" && typeof mark.name === "string"
          ? [
              {
                id: mark.id,
                name: mark.name,
                ...(typeof mark.role === "string" ? { role: mark.role } : {}),
              },
            ]
          : [];
      });
    } else if (args.action !== "elements" && args.action !== "windows") {
      // A command or a refused action leaves no trustworthy listing for this step.
      this.marks = [];
    }
    const steps =
      Array.isArray(args.actions) && args.actions.length
        ? (args.actions as Record<string, unknown>[])
        : [args];
    for (const step of steps) {
      this.history.push({
        action: String(step.action ?? ""),
        target: describeTarget(step),
        ok,
        summary: String(row.error ?? row.summary ?? ""),
      });
    }
    if (this.history.length > 20) this.history.splice(0, this.history.length - 20);
    this.lastWasHost = ok;
    if (this.usedThisStep && !ok) this.strike();
  }

  /** Marks changed outside the tool loop, e.g. the verifier's screenshot. */
  invalidate(): void {
    this.marks = [];
    this.lastWasHost = false;
  }

  beginStep(): void {
    this.usedThisStep = false;
  }

  stop(): void {
    this.disabled = true;
  }

  private strike(): void {
    this.strikes += 1;
    if (this.strikes >= MAX_LOCAL_STRIKES) this.disabled = true;
  }

  async next(
    plan: string,
    signal?: AbortSignal,
  ): Promise<{ args: Record<string, unknown> | null; reason: string; ms: number } | null> {
    this.usedThisStep = false;
    if (this.disabled || !this.lastWasHost || this.marks.length === 0) return null;
    if (this.streak >= MAX_LOCAL_STREAK) {
      this.streak = 0;
      return { args: null, reason: "streak limit", ms: 0 };
    }
    const view: LocalHostView = {
      task: this.task,
      plan,
      frontWindow: this.frontWindow,
      marks: this.marks,
      history: this.history,
      ...(this.screenSize ? { screenSize: this.screenSize } : {}),
    };
    if (!this.warm) {
      const shortcut = obviousHostAction(view, pickLocalMarks(view), nextPlanStep(view));
      if (shortcut?.kind !== "act") return null;
      this.streak += 1;
      this.usedThisStep = true;
      return { args: shortcut.args, reason: "shortcut", ms: 0 };
    }
    try {
      const { decision, raw, ms } = await askLocalHostModel(
        this.config,
        view,
        signal,
        this.fetchImpl,
      );
      if (decision.kind === "handoff") {
        this.streak = 0;
        // Handing back when finished is expected; bad output counts against the model.
        if (decision.reason !== "model handed back") this.strike();
        return { args: null, reason: decision.reason, ms };
      }
      this.streak += 1;
      this.usedThisStep = true;
      return { args: decision.args, reason: raw === "shortcut" ? "shortcut" : "local", ms };
    } catch (error) {
      this.strike();
      return { args: null, reason: error instanceof Error ? error.message : String(error), ms: 0 };
    }
  }
}
