/**
 * Compact accessibility snapshots.
 *
 * The shape follows agent-desktop (Apache-2.0, https://github.com/vercel-labs/agent-desktop):
 * one observation, refs only for interactive nodes, compact wrappers, act, then read the
 * tree again. No source from that repository is copied. A bare @eN names the latest
 * snapshot only; @<snapshotId>:eN is refused once that snapshot is no longer current.
 */

export const AX_TOKEN_BUDGET = 480;

const INTERACTIVE = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "tab",
  "slider",
  "switch",
  "treeitem",
  "spinbutton",
  "menubutton",
  "disclosure",
  "scrollarea",
  "cell",
  "date",
  "time",
]);

const TEXT = new Set([
  "statictext",
  "heading",
  "label",
  "paragraph",
  "listitem",
  "cell",
  "alert",
  "status",
  "tooltip",
]);

const POOR_ROLES = new Set(["canvas", "video", "image", "graphics-document", "graphics-symbol"]);

/** Landmark / region roles that hold the article body. */
const MAIN_ROLES = new Set(["main", "article", "document"]);

/** Chrome that should collapse behind one expandable line. */
const CHROME_ROLES = new Set([
  "banner",
  "navigation",
  "contentinfo",
  "complementary",
  "search",
]);

export interface AxInput {
  id: string;
  role: string;
  name: string;
  value: string;
  states: string[];
  childIds: string[];
  backendNodeId?: number;
  frameIndex?: number;
  ignored?: boolean;
}

export interface AxRef {
  /** Bare ref in the latest snapshot, for example @e12. */
  ref: string;
  snapshotId: string;
  role: string;
  name: string;
  value: string;
  states: string[];
  backendNodeId?: number;
  frameIndex: number;
}

export interface AxSnapshot {
  snapshotId: string;
  outline: string;
  refs: AxRef[];
  complete: boolean;
  truncated: boolean;
  page: number;
  pages: number;
  poor: boolean;
  poorReason?: string;
  bytes: number;
  tokens: number;
}

interface Built {
  role: string;
  name: string;
  value: string;
  states: string[];
  backendNodeId?: number;
  frameIndex: number;
  interactive: boolean;
  children: Built[];
  /** Header/nav/search controls that render placement keeps on page 1. */
  slot?: "top-chrome";
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function parseRef(raw: string): { snapshotId?: string; key: string } | null {
  const text = raw.trim();
  const qualified = /^@(s[a-z0-9]+):(e\d+)$/i.exec(text);
  if (qualified?.[1] && qualified[2]) {
    return { snapshotId: qualified[1].toLowerCase(), key: `@${qualified[2].toLowerCase()}` };
  }
  const bare = /^@(e\d+)$/i.exec(text);
  if (bare?.[1]) return { key: `@${bare[1].toLowerCase()}` };
  return null;
}

export function chooseModality(input: {
  action?: string;
  poor: boolean;
  poorReason?: string;
  verifyMisses: number;
  visualQuestion?: boolean;
  forceScreenshot?: boolean;
}): { modality: "text" | "screenshot"; reason: string } {
  if (
    input.forceScreenshot ||
    input.action === "screenshot" ||
    input.action === "look" ||
    input.action === "zoom"
  ) {
    return { modality: "screenshot", reason: "model asked to look" };
  }
  if (input.visualQuestion) return { modality: "screenshot", reason: "visual question" };
  if (input.verifyMisses >= 2) {
    return { modality: "screenshot", reason: "verification failed twice" };
  }
  if (input.poor) {
    return { modality: "screenshot", reason: input.poorReason ?? "accessibility tree is poor" };
  }
  return { modality: "text", reason: "accessibility tree" };
}

export function diffOutlines(before: string, after: string): string {
  const keep = (line: string) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !trimmed.startsWith("[");
  };
  const previous = new Set(
    before
      .split("\n")
      .filter(keep)
      .map((line) => line.trim()),
  );
  const next = after
    .split("\n")
    .filter(keep)
    .map((line) => line.trim());
  const nextSet = new Set(next);
  const removed = [...previous].filter((line) => !nextSet.has(line));
  const added = next.filter((line) => !previous.has(line));
  if (removed.length === 0 && added.length === 0) return "no change";
  return [...removed.map((line) => `- ${line}`), ...added.map((line) => `+ ${line}`)].join("\n");
}

/** Interactive controls that appeared since the previous outline. Same idea as browser-use's leading `*` on a new id. */
const FRESH_ROLES =
  /(?:^|\s)(button|link|textbox|searchbox|combobox|checkbox|radio|switch|slider|tab|menuitem|option)\b/i;

export function freshInteractive(diff: string): string[] {
  if (!diff || diff === "no change") return [];
  return diff
    .split("\n")
    .filter((line) => line.startsWith("+ "))
    .map((line) => line.slice(2).trim())
    .filter((line) => FRESH_ROLES.test(line));
}

export function findRefByName(refs: readonly AxRef[], query: string): AxRef | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  const exact = refs.find((ref) => ref.name.toLowerCase() === needle);
  if (exact) return exact;
  const partial = refs.filter((ref) => ref.name.toLowerCase().includes(needle));
  if (partial.length === 1) return partial[0] ?? null;
  if (partial.length > 1) return partial[0] ?? null;
  const roles = roleAliases(needle);
  const byRole = refs.filter((ref) => roles.includes(ref.role));
  return byRole.length === 1 ? (byRole[0] ?? null) : null;
}

/** Unambiguous cookie choices: picked even without surrounding cookie text. */
const COOKIE_CHOICES = [
  /^accept all cookies$/i,
  /^(?:accept|allow)(?: all)? cookies$/i,
  /^reject (?:optional |all |non-essential |additional |unnecessary )?cookies$/i,
  /^(?:only|use only|allow only) (?:essential|necessary|required) cookies$/i,
  /^(?:essential|necessary|strictly necessary|required) cookies only$/i,
  /^decline (?:optional |all |non-essential )?cookies$/i,
  /^(?:accept|allow|reject|decline|refuse)\b(?!.*\b(?:settings|preferences|policy|manage|customi[sz]e)\b).*\bcookies?\b/i,
];

/**
 * Generic dismiss names. Only picked inside a container that reads like a
 * cookie/consent notice, so an invitation's "Accept" is never auto-clicked.
 */
const CONSENT_CHOICES = [
  /^accept all$/i,
  /^reject all$/i,
  /^only essential$/i,
  /^(?:agree|accept) (?:and|&) (?:continue|proceed|close)$/i,
  /^i agree$/i,
  /^allow all$/i,
  /^got it$/i,
  /^i accept$/i,
  /^accept$/i,
  /^agree$/i,
  /^(?:ok|okay|i understand)$/i,
  /^(?:accept|allow) all\b|^reject (?:all|optional)\b|^i agree\b|^agree\b/i,
];

/** Cookie/tracking wording only: "you consent to our Terms" must not auto-click "I agree". */
const CONSENT_TEXT =
  /\bcookies?\b|\bgdpr\b|your privacy|privacy (?:choices|settings|preferences|options)|legitimate interest|store and\/or access information|manage consent|consent (?:preferences|settings|choices|options)|tracking technolog|similar technologies/i;

interface ConsentScope {
  /** Controls inside a small container that reads like a cookie/consent notice. */
  scoped: Set<string>;
  /** Controls on a page that is nothing but a short consent notice. */
  page: Set<string>;
  /** A dialog or alert dialog reads like a consent notice. */
  dialog: boolean;
}

const consentScopes = new Map<string, ConsentScope>();

function controlKey(node: { frameIndex?: number; backendNodeId?: number }): string {
  return node.backendNodeId === undefined ? "" : `${node.frameIndex ?? 0}:${node.backendNodeId}`;
}

/** Takes the uncompacted tree, before main-content reordering moves a banner's buttons away from its text. */
function scanConsent(root: Built): ConsentScope {
  const scope: ConsentScope = { scoped: new Set(), page: new Set(), dialog: false };
  const texts = new Map<Built, { text: string; size: number }>();
  const textOf = (node: Built): { text: string; size: number } => {
    const known = texts.get(node);
    if (known) return known;
    let text = node.name;
    let size = node.name.length;
    for (const child of node.children) {
      const inner = textOf(child);
      size += inner.size + 1;
      if (text.length < 2_000) text = `${text} ${inner.text}`.slice(0, 2_000);
    }
    const value = { text, size };
    texts.set(node, value);
    return value;
  };
  const pageRoot = (node: Built) =>
    node === root || (node.role === "rootwebarea" && node.frameIndex === 0);
  const visit = (node: Built, inside: boolean): void => {
    let here = inside;
    const modal = node.role === "dialog" || node.role === "alertdialog";
    if (!node.interactive && !pageRoot(node) && (!here || modal)) {
      const { text, size } = textOf(node);
      if (CONSENT_TEXT.test(text) && (modal || size <= 6_000)) {
        here = true;
        if (modal) scope.dialog = true;
      }
    }
    if (node.interactive && here) {
      const key = controlKey(node);
      if (key) scope.scoped.add(key);
    }
    for (const child of node.children) visit(child, here);
  };
  visit(root, false);
  // A whole short page counts only without a notice container, and only from
  // prose: a footer "Cookie policy" link must not make "Accept" look like consent.
  const prose = (node: Built): string =>
    node.interactive ? "" : [node.name, ...node.children.map(prose)].filter(Boolean).join(" ");
  const whole = textOf(root);
  if (!scope.scoped.size && whole.size <= 3_000 && CONSENT_TEXT.test(prose(root))) {
    const collect = (node: Built): void => {
      const key = node.interactive ? controlKey(node) : "";
      if (key) scope.page.add(key);
      for (const child of node.children) collect(child);
    };
    collect(root);
  }
  return scope;
}

export function findConsentRef(refs: readonly AxRef[]): AxRef | null {
  const controls = refs.filter(
    (ref) => ref.role === "button" || ref.role === "link" || ref.role === "menuitem",
  );
  const pick = (pool: readonly AxRef[], patterns: readonly RegExp[]): AxRef | null => {
    for (const pattern of patterns) {
      const hit = pool.find((ref) => pattern.test(ref.name.trim()));
      if (hit) return hit;
    }
    return null;
  };
  const strong = pick(controls, COOKIE_CHOICES);
  if (strong) return strong;
  const scope = consentScopes.get(refs[0]?.snapshotId ?? "");
  if (!scope) return null;
  return (
    pick(
      controls.filter((ref) => scope.scoped.has(controlKey(ref))),
      CONSENT_CHOICES,
    ) ??
    pick(
      controls.filter((ref) => scope.page.has(controlKey(ref))),
      CONSENT_CHOICES,
    )
  );
}

export function looksLikeConsentWall(snap: AxSnapshot): boolean {
  if (findConsentRef(snap.refs)) return true;
  const scope = consentScopes.get(snap.snapshotId);
  // A footer "Your privacy choices" link is not a wall; a consent dialog is.
  if (scope) return scope.dialog;
  const blob = snap.outline.toLowerCase();
  return (
    blob.includes("your privacy") ||
    blob.includes("accept all cookies") ||
    blob.includes("reject optional cookies") ||
    (blob.includes("cookie") && blob.includes("consent"))
  );
}

/** Guidance for an empty tree or a consent notice that settle could not clear. */
export function perceptionHint(snap: AxSnapshot): string | null {
  if (snap.refs.length === 0 && snap.poor && /empty/i.test(snap.poorReason ?? "")) {
    return "Accessibility tree is empty (still loading, or drawn on a canvas). Use the attached screenshot: click visible controls by x/y (dismiss any cookie banner first), then snapshot again. Do not stop the task.";
  }
  const consent = findConsentRef(snap.refs);
  if (consent) {
    return `A cookie/consent notice is still open. Click ${consent.ref} "${consent.name.slice(0, 60)}", then snapshot again.`;
  }
  if (looksLikeConsentWall(snap)) {
    return "A cookie/consent dialog is still open. Click its accept or reject button from the snapshot refs (or by x/y on a screenshot), then snapshot again.";
  }
  return null;
}

export interface AxMatch {
  role: string;
  name: string;
  value: string;
  ref?: string;
  path: string;
}

/** Search the whole built tree (every page) for text, a role, or a free-form query. */
export function searchSnapshot(
  snap: AxSnapshot,
  query: { text?: string; role?: string; query?: string },
): AxMatch[] {
  const needle = (query.text ?? query.query ?? "").trim().toLowerCase();
  const roleNeedle = (query.role ?? "").trim().toLowerCase();
  const roles = roleNeedle ? roleAliases(roleNeedle) : [];
  const matches: AxMatch[] = [];
  const root = snapRootCache.get(snap.snapshotId);
  if (!root) {
    for (const ref of snap.refs) {
      const hay = `${ref.role} ${ref.name} ${ref.value}`.toLowerCase();
      const roleOk = roles.length ? roles.includes(ref.role) : true;
      const textOk = needle ? hay.includes(needle) : Boolean(roleNeedle);
      if (roleOk && textOk) {
        matches.push({
          role: ref.role,
          name: ref.name,
          value: ref.value,
          ref: ref.ref,
          path: ref.role,
        });
      }
    }
    return matches;
  }
  const counter = { n: 1 };
  const visit = (node: Built, path: string): void => {
    const ref = node.interactive ? `@e${counter.n++}` : undefined;
    const hay = `${node.role} ${node.name} ${node.value}`.toLowerCase();
    const roleOk = roles.length ? roles.includes(node.role) : true;
    const textOk = needle ? hay.includes(needle) : Boolean(roleNeedle);
    if (roleOk && textOk && (node.name || node.value || node.interactive)) {
      matches.push({
        role: node.role,
        name: node.name,
        value: node.value,
        ...(ref ? { ref } : {}),
        path: path || node.role || "root",
      });
    }
    const nextPath = path ? `${path}/${node.role || "node"}` : node.role || "root";
    for (const child of node.children) visit(child, nextPath);
  };
  visit(root, "");
  return matches;
}

/** Readable article text from a stored tree: main landmark, a ref, or the whole outline body. */
export function readableFromSnapshot(snap: AxSnapshot, target: string | undefined): string {
  const root = snapRootCache.get(snap.snapshotId);
  if (!root) {
    return snap.outline
      .split("\n")
      .slice(1)
      .map((line) =>
        line
          .replace(/^\s*@e\d+\s+/, "")
          .replace(/^(?:link|heading|statictext|paragraph|listitem)\s+/, "")
          .replace(/^"(.+)"$/, "$1"),
      )
      .filter(Boolean)
      .join("\n")
      .trim();
  }
  const want = (target ?? "main").trim();
  const wantLower = want.toLowerCase();
  const chunks: string[] = [];
  const pushText = (node: Built): void => {
    if (
      (TEXT.has(node.role) || node.role === "heading" || node.role === "link" || node.role === "article") &&
      node.name
    ) {
      chunks.push(node.name);
    }
    if (node.value) chunks.push(node.value);
    for (const child of node.children) pushText(child);
  };
  if (wantLower === "main" || wantLower === "") {
    let foundMain = false;
    const walkMain = (node: Built): void => {
      if (MAIN_ROLES.has(node.role) || isNamedMain(node)) {
        foundMain = true;
        pushText(node);
        return;
      }
      for (const child of node.children) walkMain(child);
    };
    walkMain(root);
    if (!foundMain) pushText(root);
    return chunks.join("\n").trim();
  }
  const parsed = parseRef(want);
  if (parsed?.key) {
    const counter = { n: 1 };
    const walk = (node: Built): boolean => {
      const ref = node.interactive ? `@e${counter.n++}` : "";
      if (ref === parsed.key) {
        pushText(node);
        return true;
      }
      for (const child of node.children) {
        if (walk(child)) return true;
      }
      return false;
    };
    walk(root);
    return chunks.join("\n").trim();
  }
  const walkNamed = (node: Built): void => {
    if (`${node.role} ${node.name}`.toLowerCase().includes(wantLower)) pushText(node);
    else for (const child of node.children) walkNamed(child);
  };
  walkNamed(root);
  return chunks.join("\n").trim();
}

/** Keep the assembled root so find/read/expect can search every page of the same snapshot. */
const snapRootCache = new Map<string, Built>();
const SNAPSHOT_CACHE = 64;

/** Long sessions snapshot thousands of times; keep only the newest trees. */
function remember(snapshotId: string, root: Built, consent: ConsentScope): void {
  snapRootCache.delete(snapshotId);
  snapRootCache.set(snapshotId, root);
  consentScopes.delete(snapshotId);
  consentScopes.set(snapshotId, consent);
  while (snapRootCache.size > SNAPSHOT_CACHE) {
    const oldest = snapRootCache.keys().next().value;
    if (oldest === undefined) break;
    snapRootCache.delete(oldest);
    consentScopes.delete(oldest);
  }
}

export function buildSnapshot(
  nodes: readonly AxInput[],
  options: {
    snapshotId?: string;
    page?: number;
    expandRef?: string;
    tokenBudget?: number;
    signals?: { canvas?: boolean; video?: boolean; imageOnly?: boolean };
  } = {},
): AxSnapshot {
  const snapshotId = options.snapshotId ?? newSnapshotId();
  const budget = options.tokenBudget ?? AX_TOKEN_BUDGET;
  const assembled = assemble(nodes);
  const built = assembled ? prioritizeMainContent(assembled) : null;
  if (assembled && built) {
    remember(snapshotId, built, scanConsent(assemble(nodes, false) ?? assembled));
  }
  const poor = assess(nodes, built, options.signals);
  const budgetChars = Math.max(120, budget * 4 - 64);
  const lines = built ? render(built, options.expandRef, budgetChars) : [];
  const pages = paginate(lines, budgetChars);
  const pageCount = Math.max(1, pages.length);
  const page = Math.min(Math.max(1, options.page ?? 1), pageCount);
  const body = pages[page - 1] ?? [];
  const header = `[text] snapshot ${snapshotId} page ${page}/${pageCount}${poor.poor ? " poor" : ""}`;
  const footer = truncationFooter(page, pageCount);
  const outline = [header, ...body, ...(footer ? [footer] : [])].join("\n");
  return {
    snapshotId,
    outline,
    refs: built ? assignRefs(built, snapshotId) : [],
    complete: pageCount === 1,
    truncated: pageCount > 1,
    page,
    pages: pageCount,
    poor: poor.poor,
    ...(poor.reason ? { poorReason: poor.reason } : {}),
    bytes: outline.length,
    tokens: estimateTokens(outline),
  };
}

/** Loud truncation cue so the model must page or scroll instead of giving up on page 1. */
export function truncationFooter(page: number, pageCount: number): string {
  if (pageCount <= 1) return "";
  if (page < pageCount) {
    return `PAGE ${page}/${pageCount}, more content below: call snapshot with page=${page + 1} or scroll`;
  }
  return `PAGE ${page}/${pageCount}, end of snapshot`;
}

/** True when an outline/result still has unread snapshot pages. */
export function outlineHasMorePages(outline: string): boolean {
  return /PAGE\s+\d+\/\d+,\s+more content below/i.test(outline);
}

/** Full outline text across every page — used when expect/find must not stop at page 1. */
export function fullOutlineText(snap: AxSnapshot, tokenBudget = AX_TOKEN_BUDGET): string {
  const root = snapRootCache.get(snap.snapshotId);
  if (!root) return snap.outline;
  const budgetChars = Math.max(120, tokenBudget * 4 - 64);
  const lines = render(root, undefined, budgetChars);
  const pages = paginate(lines, budgetChars);
  return pages.flat().join("\n");
}

function newSnapshotId(): string {
  return `s${Math.random().toString(36).slice(2, 8)}`;
}

function roleAliases(query: string): string[] {
  if (query === "textarea" || query === "input" || query === "textbox")
    return ["textbox", "searchbox"];
  if (query === "button") return ["button"];
  if (query === "link") return ["link"];
  if (query === "select" || query === "combobox") return ["combobox", "listbox"];
  return [query];
}

/**
 * Main content first: main/article/landmarks and their headings/links, then a single
 * collapsed chrome line for banner/nav/footer that expand can open.
 */
function prioritizeMainContent(root: Built): Built {
  // Document roots are transparent too: each iframe adds one beside the page's own.
  const transparent = (node: Built) =>
    (node.role === "group" && !node.name && !node.interactive) || DOCUMENT_ROLES.has(node.role);
  const flatten = (node: Built): Built[] =>
    transparent(node) ? node.children.flatMap((child) => flatten(child)) : [node];
  const top = flatten(root);
  if (top.length <= 1 && root.children.length === 0) return root;
  const nodes =
    (transparent(root) && top.length > 0) || top.length > 1
      ? top
      : root.children.length
        ? root.children
        : [root];
  const main: Built[] = [];
  const chrome: Built[] = [];
  const other: Built[] = [];
  for (const node of nodes) {
    if (MAIN_ROLES.has(node.role) || isNamedMain(node)) main.push(promoteMainLinks(node));
    else if (CHROME_ROLES.has(node.role) || isChromeName(node)) chrome.push(node);
    else other.push(node);
  }
  // Only chrome on the page: show it as the body instead of collapsing everything.
  if (!main.length && !other.length) return nodes.length === 1 ? (nodes[0] ?? root) : group(nodes);
  const body = [...main, ...other];
  const controls = (regions: Built[], name: string, slot?: Built["slot"]): Built[] => {
    const leaves = regions.flatMap((region) => collectInteractiveLeaves(region));
    if (!leaves.length) return [];
    return [
      {
        role: "group",
        name,
        value: "",
        states: [],
        frameIndex: leaves[0]?.frameIndex ?? 0,
        interactive: false,
        children: leaves,
        ...(slot ? { slot } : {}),
      } satisfies Built,
    ];
  };
  // Header/nav/search controls stay clickable on page 1 (render moves them up);
  // footer/aside controls follow the body; the rest of chrome collapses to one line.
  const topControls = controls(chrome.filter(isTopChrome), "header/nav controls", "top-chrome");
  const bottomControls = controls(
    chrome.filter((region) => !isTopChrome(region)),
    "footer controls",
  );
  const chromeWithoutControls = chrome
    .map((region) => stripInteractiveLeaves(region))
    .filter((region): region is Built => Boolean(region));
  const collapsedChrome =
    chromeWithoutControls.length > 0
      ? [
          {
            role: "disclosure",
            name: `header/nav/footer (${chrome.length} regions — pass expand to open)`,
            value: "",
            states: [],
            frameIndex: chrome[0]?.frameIndex ?? 0,
            interactive: true,
            children: chromeWithoutControls,
          } satisfies Built,
        ]
      : [];
  const ordered = [...body, ...topControls, ...bottomControls, ...collapsedChrome];
  if (ordered.length === 1) return ordered[0] ?? root;
  return group(ordered);
}

/** Roots of a document. Frames add one per iframe. */
const DOCUMENT_ROLES = new Set(["rootwebarea", "webarea"]);

/** Chrome whose controls must stay on page 1. */
const TOP_CHROME_ROLES = new Set(["banner", "navigation", "search"]);

function isTopChrome(node: Built): boolean {
  const name = node.name.toLowerCase();
  if (name.includes("footer")) return false;
  if (TOP_CHROME_ROLES.has(node.role)) return true;
  if (node.role === "contentinfo" || node.role === "complementary") return false;
  return (
    name.includes("header") ||
    name.includes("navigation") ||
    name === "nav" ||
    name.includes("cookie") ||
    name.includes("consent")
  );
}

/** Flatten interactive descendants for always-visible chrome control lines. */
function collectInteractiveLeaves(node: Built): Built[] {
  const out: Built[] = [];
  const walk = (current: Built) => {
    if (
      current.interactive &&
      current.role !== "disclosure" &&
      current.role !== "group" &&
      current.role !== "scrollarea"
    ) {
      out.push({ ...current, children: [] });
    }
    for (const child of current.children) walk(child);
  };
  walk(node);
  return out;
}

/** Remove interactive leaves already surfaced in header/nav controls. */
function stripInteractiveLeaves(node: Built): Built | null {
  const children = node.children
    .map((child) => stripInteractiveLeaves(child))
    .filter((child): child is Built => Boolean(child));
  const isLeafControl =
    node.interactive &&
    node.role !== "disclosure" &&
    node.role !== "group" &&
    node.role !== "scrollarea";
  if (isLeafControl) return children.length ? group(children) : null;
  if (!node.interactive && !node.name && !node.value && children.length === 0) return null;
  return { ...node, children };
}

function isNamedMain(node: Built): boolean {
  const name = node.name.toLowerCase();
  return (
    node.role === "region" &&
    (name.includes("main") || name.includes("content") || name.includes("article"))
  );
}

function isChromeName(node: Built): boolean {
  const name = node.name.toLowerCase();
  return (
    name.includes("header") ||
    name.includes("footer") ||
    name.includes("navigation") ||
    name === "nav" ||
    name.includes("cookie") ||
    name.includes("subscribe")
  );
}

/** Keep headings and links under main; drop empty wrappers inside the landmark. */
function promoteMainLinks(node: Built): Built {
  return {
    ...node,
    children: node.children.map((child) => {
      if (!child.interactive && !child.name && child.children.length) {
        return { ...child, children: child.children };
      }
      return child;
    }),
  };
}

/** `compactTree: false` keeps unnamed wrappers, so a cookie banner's div still bounds its buttons. */
function assemble(nodes: readonly AxInput[], compactTree = true): Built | null {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childIds = new Set(nodes.flatMap((node) => node.childIds));
  const root = nodes.find((node) => !childIds.has(node.id)) ?? nodes[0];
  if (!root) return null;
  const seen = new Set<string>();
  const roots = nodes.filter((node) => !childIds.has(node.id));
  const walk = (node: AxInput): Built | null => {
    if (seen.has(node.id)) return null;
    seen.add(node.id);
    const children = node.childIds
      .map((id) => byId.get(id))
      .filter((child): child is AxInput => Boolean(child))
      .map((child) => walk(child))
      .filter((child): child is Built => Boolean(child));
    if (node.ignored || node.states.includes("hidden")) {
      return children.length === 1
        ? (children[0] ?? null)
        : children.length
          ? group(children)
          : null;
    }
    const built: Built = {
      role: node.role.toLowerCase() || "generic",
      name: node.name.trim().slice(0, 120),
      value: node.value.trim().slice(0, 120),
      states: node.states.filter((state) => state !== "hidden"),
      ...(node.backendNodeId !== undefined ? { backendNodeId: node.backendNodeId } : {}),
      frameIndex: node.frameIndex ?? 0,
      interactive: INTERACTIVE.has(node.role.toLowerCase()),
      children,
    };
    return compactTree ? compact(prune(built)) : prune(built);
  };
  const built = (roots.length ? roots : root ? [root] : [])
    .map((node) => walk(node))
    .filter((node): node is Built => Boolean(node));
  if (built.length === 1) return built[0] ?? null;
  return built.length ? group(built) : null;
}

function group(children: Built[]): Built {
  return {
    role: "group",
    name: "",
    value: "",
    states: [],
    frameIndex: children[0]?.frameIndex ?? 0,
    interactive: false,
    children,
  };
}

function prune(node: Built): Built | null {
  const children = node.children
    .map((child) => prune(child))
    .filter((child): child is Built => Boolean(child));
  const text = TEXT.has(node.role) && node.name.length > 0 && !node.states.includes("offscreen");
  if (!node.interactive && !text && children.length === 0) return null;
  return { ...node, children };
}

/** Real pages rarely name <main>/<header>/<nav>; ordering and consent scoping need them anyway. */
const KEEP_UNNAMED = new Set([...MAIN_ROLES, ...CHROME_ROLES, "dialog", "alertdialog"]);

function compact(node: Built | null): Built | null {
  if (!node) return null;
  const children = node.children.flatMap((child) => {
    const next = compact(child);
    if (!next) return [];
    // An unnamed wrapper adds no information. Promote its children.
    if (
      !next.interactive &&
      !next.name &&
      !next.value &&
      next.states.length === 0 &&
      !KEEP_UNNAMED.has(next.role)
    )
      return next.children;
    return [next];
  });
  return { ...node, children };
}

function assess(
  nodes: readonly AxInput[],
  root: Built | null,
  signals: { canvas?: boolean; video?: boolean; imageOnly?: boolean } | undefined,
): { poor: boolean; reason?: string } {
  const interactive = root ? countInteractive(root) : 0;
  const canvas = signals?.canvas || nodes.some((node) => node.role.toLowerCase() === "canvas");
  const video = signals?.video || nodes.some((node) => node.role.toLowerCase() === "video");
  const image = signals?.imageOnly || nodes.some((node) => POOR_ROLES.has(node.role.toLowerCase()));
  if (interactive === 0 && canvas)
    return { poor: true, reason: "canvas has no accessible controls" };
  if (interactive === 0 && video) return { poor: true, reason: "video has no accessible controls" };
  if (interactive === 0 && (nodes.length === 0 || !root)) {
    return { poor: true, reason: "accessibility tree is empty" };
  }
  if (interactive === 0 && image) return { poor: true, reason: "image content without controls" };
  return { poor: false };
}

function countInteractive(node: Built): number {
  return (
    (node.interactive ? 1 : 0) +
    node.children.reduce((sum, child) => sum + countInteractive(child), 0)
  );
}

interface Line {
  text: string;
  depth: number;
  slot?: Built["slot"];
}

const LIFT_FIRST = /^\s*@e\d+ (?:searchbox|textbox|combobox|button)\b/;

function render(root: Built, expandRef: string | undefined, budgetChars: number): string[] {
  const target = expandRef ? parseRef(expandRef)?.key : undefined;
  const lines: Line[] = [];
  const counter = { n: 1 };
  let missing = Boolean(target);
  const walk = (node: Built, depth: number, emit: boolean, slot: Built["slot"]): void => {
    const ref = node.interactive ? `@e${counter.n++}` : "";
    const enter = Boolean(target && ref === target);
    const show = emit || enter;
    const here = node.slot ?? slot;
    if (enter) missing = false;
    if (show && node.role !== "group") {
      const states = node.states.length ? ` [${node.states.join(" ")}]` : "";
      const value = node.value ? ` = "${node.value}"` : "";
      const name = node.name ? ` "${node.name}"` : "";
      lines.push({
        text: `${"  ".repeat(depth)}${ref ? `${ref} ` : ""}${node.role}${name}${value}${states}`,
        depth,
        ...(here ? { slot: here } : {}),
      });
    }
    const nextDepth = node.role === "group" || !show ? depth : depth + 1;
    // Collapsed header/nav/footer stays one line unless expand targets it.
    const childEmit =
      node.role === "disclosure" && !enter && !target ? false : show;
    for (const child of node.children) walk(child, nextDepth, childEmit, here);
  };
  walk(root, 0, !target, undefined);
  if (missing) return [`missing ${expandRef}`];
  return target ? lines.map((line) => line.text) : placeTopChrome(lines, budgetChars);
}

/**
 * Header/nav/search controls come after the body in tree order, so a long article
 * would push the site search and sign-in past page 1. Move them up to just under
 * half a page in. Ref numbers stay in tree order.
 */
function placeTopChrome(lines: Line[], budgetChars: number): string[] {
  const start = lines.findIndex((line) => line.slot === "top-chrome");
  if (start < 0) return lines.map((line) => line.text);
  // A mega-menu must not flood page 1: lift about a third of a page, fields and buttons first.
  const room = Math.floor(budgetChars * 0.35);
  const rank = (line: Line) => (LIFT_FIRST.test(line.text) ? 0 : 1);
  const ranked = lines.filter((line) => line.slot === "top-chrome").sort((a, b) => rank(a) - rank(b));
  const lifted = new Set<Line>();
  let spent = 0;
  for (const line of ranked) {
    spent += line.text.length + 1;
    if (spent > room && lifted.size > 0) break;
    lifted.add(line);
  }
  const top = lines.filter((line) => lifted.has(line));
  const body = lines.slice(0, start);
  const rest = lines.slice(start).filter((line) => !lifted.has(line));
  const reserve = Math.floor(budgetChars * 0.45);
  let at = body.length;
  let used = 0;
  for (let index = 0; index < body.length; index += 1) {
    used += (body[index]?.text.length ?? 0) + 1;
    if (used >= reserve) {
      at = index + 1;
      break;
    }
  }
  // Prefer a shallow boundary so one nested list is not split around the controls.
  for (let index = at; index < Math.min(body.length, at + 12); index += 1) {
    if ((body[index]?.depth ?? 0) <= 1) {
      at = index;
      break;
    }
  }
  const placed =
    at >= body.length
      ? [...body, ...top, ...rest]
      : [
          ...body.slice(0, at),
          { text: "[header/nav]", depth: 0 },
          ...top,
          { text: "[page continues]", depth: 0 },
          ...body.slice(at),
          ...rest,
        ];
  return placed.map((line) => line.text);
}

function assignRefs(root: Built, snapshotId: string): AxRef[] {
  const refs: AxRef[] = [];
  const counter = { n: 1 };
  const visit = (node: Built): void => {
    if (node.interactive) {
      refs.push({
        ref: `@e${counter.n++}`,
        snapshotId,
        role: node.role,
        name: node.name,
        value: node.value,
        states: node.states,
        ...(node.backendNodeId !== undefined ? { backendNodeId: node.backendNodeId } : {}),
        frameIndex: node.frameIndex,
      });
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return refs;
}

function paginate(lines: string[], budgetChars: number): string[][] {
  if (lines.length === 0) return [[]];
  const pages: string[][] = [];
  let current: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (current.length > 0 && size + line.length > budgetChars) {
      pages.push(current);
      current = [];
      size = 0;
    }
    current.push(line);
    size += line.length + 1;
  }
  if (current.length) pages.push(current);
  return pages;
}
