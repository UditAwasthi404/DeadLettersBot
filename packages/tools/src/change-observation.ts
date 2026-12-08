/**
 * A1 — One-line changeObservation from MutationObserver + URL/network delta.
 * A2 — Observation modes: text_only / inputs_only / full_marks / screenshot_only / scoped.
 */

export type ObservationMode =
  | "text_only"
  | "inputs_only"
  | "full_marks"
  | "screenshot_only"
  | "scoped";

export const OBSERVATION_MODES: readonly ObservationMode[] = [
  "text_only",
  "inputs_only",
  "full_marks",
  "screenshot_only",
  "scoped",
] as const;

export function parseObservationMode(raw: unknown): ObservationMode | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  return (OBSERVATION_MODES as readonly string[]).includes(v)
    ? (v as ObservationMode)
    : undefined;
}

export interface ChangeDelta {
  urlBefore: string;
  urlAfter: string;
  /** Short MutationObserver summary, e.g. "+3 nodes, 1 attr". */
  mutations?: string;
  /** Network: finished request count since action. */
  networkFinished?: number;
  networkFailed?: number;
  /** Optional a11y outline digest change. */
  outlineChanged?: boolean;
}

/** One-line observation for the Computer tool result (`changeObservation`). */
export function formatChangeObservation(delta: ChangeDelta): string {
  const parts: string[] = [];
  if (delta.urlBefore !== delta.urlAfter) {
    parts.push(`url→${shortUrl(delta.urlAfter)}`);
  } else {
    parts.push("url same");
  }
  if (delta.mutations) parts.push(delta.mutations);
  if (typeof delta.networkFinished === "number" || typeof delta.networkFailed === "number") {
    parts.push(
      `net +${delta.networkFinished ?? 0}/fail ${delta.networkFailed ?? 0}`,
    );
  }
  if (delta.outlineChanged === true) parts.push("a11y changed");
  if (delta.outlineChanged === false) parts.push("a11y same");
  return parts.join("; ").slice(0, 200);
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.length > 40 ? `${u.pathname.slice(0, 37)}…` : u.pathname;
    return `${u.host}${path}`;
  } catch {
    return url.slice(0, 60);
  }
}

/**
 * Summarize MutationObserver records into a short string.
 * Installed settle observer already bumps last-mutation time; this formats counts.
 */
export function summarizeMutations(counts: {
  childList?: number;
  attributes?: number;
  characterData?: number;
}): string {
  const bits: string[] = [];
  if (counts.childList) bits.push(`+${counts.childList} nodes`);
  if (counts.attributes) bits.push(`${counts.attributes} attr`);
  if (counts.characterData) bits.push(`${counts.characterData} text`);
  return bits.length ? bits.join(", ") : "dom quiet";
}

/** Filter an a11y outline / element list by observation mode. */
export function applyObservationMode(
  mode: ObservationMode,
  input: {
    outline: string;
    textBody?: string;
    selector?: string;
  },
): { outline?: string; textBody?: string; screenshotOnly?: boolean; scoped?: string } {
  switch (mode) {
    case "text_only":
      return {
        textBody: (input.textBody ?? stripRefs(input.outline)).slice(0, 6000),
        outline: undefined,
      };
    case "inputs_only":
      return {
        outline: inputLines(input.outline).join("\n").slice(0, 6000),
      };
    case "full_marks":
      return { outline: input.outline };
    case "screenshot_only":
      return { screenshotOnly: true };
    case "scoped":
      return {
        outline: input.outline,
        scoped: input.selector?.trim() || undefined,
      };
    default:
      return { outline: input.outline };
  }
}

function stripRefs(outline: string): string {
  return outline.replace(/@e\d+/g, "").replace(/\s+/g, " ").trim();
}

function inputLines(outline: string): string[] {
  return outline
    .split("\n")
    .map((l) => l.trim())
    .filter((l) =>
      /textbox|searchbox|combobox|checkbox|radio|spinbutton|slider|listbox|option|\[value=/i.test(
        l,
      ),
    );
}

/** Script installed on the page to accumulate mutation counts between actions. */
export const CHANGE_OBS_INSTALL = `(() => {
  const w = window;
  if (w.__kittyChangeObs) return;
  const counts = { childList: 0, attributes: 0, characterData: 0 };
  const obs = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "childList") counts.childList += 1;
      else if (r.type === "attributes") counts.attributes += 1;
      else if (r.type === "characterData") counts.characterData += 1;
    }
  });
  obs.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  w.__kittyChangeObs = {
    take() {
      const snap = { ...counts };
      counts.childList = 0;
      counts.attributes = 0;
      counts.characterData = 0;
      return snap;
    },
    stop() {
      obs.disconnect();
      delete w.__kittyChangeObs;
    },
  };
})()`;
