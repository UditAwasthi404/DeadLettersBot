/**
 * Site-agnostic form interaction harness.
 * Detects fields by DOM + ARIA patterns (never by hostname) and fills via
 * ordered strategies with readback verification and collateral rollback.
 */

import type { Frame, Locator, Page } from "playwright";

export type FieldKind =
  | "text"
  | "textarea"
  | "email"
  | "number"
  | "password"
  | "date"
  | "time"
  | "datetime"
  | "month"
  | "split-date"
  | "select"
  | "custom-combobox"
  | "radio-group"
  | "checkbox"
  | "checkbox-group"
  | "toggle"
  | "slider"
  | "rating"
  | "linear-scale"
  | "file-upload"
  | "contenteditable"
  | "color"
  | "otp"
  | "date-picker";

export interface FieldModel {
  /** Stays the same while the element stays mounted. */
  id: string;
  ref?: string;
  label: string;
  kind: FieldKind;
  value: string;
  options?: string[];
  required: boolean;
  disabled: boolean;
  /** App-computed value; never rolled back as collateral. */
  readonly?: boolean;
  /** True when the control's box intersects the viewport. */
  inViewport?: boolean;
  /** Set when the control lives in a child frame. */
  frameUrl?: string;
  group?: string;
  selector?: string;
}

export interface PageRegion {
  id: string;
  role: "nav" | "main" | "dialog" | "form" | "table" | "list" | "banner";
  label: string;
}

export interface FormModel {
  fields: FieldModel[];
  regions: PageRegion[];
  url: string;
  title: string;
}

export interface StrategyAttempt {
  name: string;
  ok: boolean;
  detail: string;
  /** Option the strategy chose; readback is checked against it. */
  picked?: string;
}

/** Another field that changed while the target was being set. */
export interface CollateralChange {
  id: string;
  label: string;
  from: string;
  to: string;
  /** Readback after the rollback matched the original value. */
  restored: boolean;
}

export interface SetFieldResult {
  ok: boolean;
  label: string;
  kind?: FieldKind;
  id?: string;
  /** Normalized value the readback was checked against. */
  expected?: string;
  finalValue: string;
  attempts: StrategyAttempt[];
  collateral?: CollateralChange[];
  reason?: string;
}

export interface FillFormResult {
  ok: boolean;
  results: SetFieldResult[];
  finalModel: FormModel;
}

export interface SubmitMismatch {
  label: string;
  expected: string;
  actual: string;
  /** No such field on the current page (an earlier step of a multi-page form, or removed). */
  missing?: boolean;
}

export type FormRef = { ref: string; name: string; role: string };

type RawChange = { id: string; label: string; kind: FieldKind; from: string; to: string };
type NativeOutcome = { ok: boolean; detail: string; picked?: string };
type FrameRoot = Page | Frame;

const CHOICE_KINDS = new Set<FieldKind>([
  "select",
  "custom-combobox",
  "radio-group",
  "rating",
  "linear-scale",
]);
const TYPED_KINDS = new Set<FieldKind>([
  "text",
  "textarea",
  "email",
  "number",
  "password",
  "contenteditable",
  "custom-combobox",
]);
/** Choices that cannot be put back to "nothing chosen" once something is chosen. */
const UNCLEARABLE_KINDS = new Set<FieldKind>([
  "custom-combobox",
  "radio-group",
  "rating",
  "linear-scale",
]);
const FORM_ROLES = new Set([
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "checkbox",
  "radio",
  "radiogroup",
  "switch",
  "slider",
  "spinbutton",
  "group",
]);
/** A value an async validator clears within this window did not stick. */
const STICK_MS = 150;
const MASK = "••••";
const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function normKey(s: string): string {
  return String(s ?? "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function tokensOf(s: string): string[] {
  return normKey(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function fuzzyMatch(a: string, b: string): boolean {
  const left = normKey(a);
  const right = normKey(b);
  if (!left || !right) return false;
  if (left === right) return true;
  // Token containment (avoids Language↔Age via substring "age").
  const leftTokens = tokensOf(left);
  const rightTokens = tokensOf(right);
  if (leftTokens.length && rightTokens.length) {
    if (
      leftTokens.every((t) => rightTokens.includes(t)) ||
      rightTokens.every((t) => leftTokens.includes(t))
    ) {
      return true;
    }
  }
  const shorter = left.length <= right.length ? left : right;
  const longer = left.length <= right.length ? right : left;
  // Only allow substring match when the shorter label is substantial.
  return shorter.length >= 4 && longer.includes(shorter);
}

/** Exact option first, then the one option holding every wanted word; ambiguity picks nothing. */
function pickOption(options: string[], value: string): string | undefined {
  const want = normKey(value);
  if (!want) return undefined;
  const exact = options.find((option) => normKey(option) === want);
  if (exact !== undefined) return exact;
  const wanted = tokensOf(want);
  if (!wanted.length) return undefined;
  const holding = options.filter((option) => {
    const words = tokensOf(option);
    return wanted.every((word) => words.includes(word));
  });
  if (holding.length) return holding.length === 1 ? holding[0] : undefined;
  const within = options.filter((option) => {
    const words = tokensOf(option);
    return words.length > 0 && words.every((word) => wanted.includes(word));
  });
  return within.length === 1 ? within[0] : undefined;
}

function monthNumber(word: string): number {
  const w = word.toLowerCase().replace(/\.$/, "");
  return MONTH_NAMES.findIndex((name) => w === name || (w.length >= 3 && name.startsWith(w))) + 1;
}

function isoDate(year: number, month: number, day: number): string | undefined {
  if (![year, month, day].every(Number.isInteger)) return undefined;
  if (year < 1000 || month < 1 || month > 12 || day < 1) return undefined;
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return undefined;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function compact(values: Array<string | undefined>): string[] {
  return values.filter((value): value is string => Boolean(value));
}

/** Every calendar date a displayed string can mean; day/month order is ambiguous when both are 12 or less. */
function dateReadings(raw: string): string[] {
  const text = String(raw ?? "")
    .trim()
    .replace(/^[a-z]+\.?,\s*/i, "");
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (iso) return compact([isoDate(+iso[1]!, +iso[2]!, +iso[3]!)]);
  const ymd = text.match(/^(\d{4})[\/.](\d{1,2})[\/.](\d{1,2})$/);
  if (ymd) return compact([isoDate(+ymd[1]!, +ymd[2]!, +ymd[3]!)]);
  const numeric = text.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (numeric) {
    const first = +numeric[1]!;
    const second = +numeric[2]!;
    const year = +numeric[3]!;
    return [...new Set(compact([isoDate(year, second, first), isoDate(year, first, second)]))];
  }
  const dayFirst = text.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+\.?),?\s+(\d{4})$/i);
  if (dayFirst) {
    return compact([isoDate(+dayFirst[3]!, monthNumber(dayFirst[2]!), +dayFirst[1]!)]);
  }
  const monthFirst = text.match(/^([a-z]+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i);
  if (monthFirst) {
    return compact([isoDate(+monthFirst[3]!, monthNumber(monthFirst[1]!), +monthFirst[2]!)]);
  }
  return [];
}

function timeReading(raw: string): string | undefined {
  const text = String(raw ?? "")
    .trim()
    .toLowerCase();
  const twelve = text.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*([ap])\.?\s*m\.?$/);
  if (twelve) {
    let hour = Number(twelve[1]);
    const minute = twelve[2] ?? "00";
    if (hour < 1 || hour > 12 || Number(minute) > 59) return undefined;
    if (twelve[3] === "p" && hour < 12) hour += 12;
    if (twelve[3] === "a" && hour === 12) hour = 0;
    return `${String(hour).padStart(2, "0")}:${minute}`;
  }
  const clock = text.match(/^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/);
  if (!clock || Number(clock[1]) > 23 || Number(clock[2]) > 59) return undefined;
  return `${clock[1]!.padStart(2, "0")}:${clock[2]}`;
}

function datetimeReading(raw: string): string | undefined {
  const split = String(raw ?? "")
    .trim()
    .match(/^(.+?)[T\s,]+(\d{1,2}(?::\d{2}){0,2}(?:\.\d+)?\s*(?:[ap]\.?\s*m\.?)?)$/i);
  if (!split) return undefined;
  const date = dateReadings(split[1]!)[0];
  const time = timeReading(split[2]!);
  return date && time ? `${date}T${time}` : undefined;
}

function monthReading(raw: string): string | undefined {
  const text = String(raw ?? "").trim();
  const iso = text.match(/^(\d{4})-(\d{1,2})$/);
  if (iso && +iso[2]! >= 1 && +iso[2]! <= 12) return `${iso[1]}-${iso[2]!.padStart(2, "0")}`;
  const numeric = text.match(/^(\d{1,2})[\/.-](\d{4})$/);
  if (numeric && +numeric[1]! >= 1 && +numeric[1]! <= 12) {
    return `${numeric[2]}-${numeric[1]!.padStart(2, "0")}`;
  }
  const named = text.match(/^([a-z]+\.?),?\s+(\d{4})$/i);
  const month = named ? monthNumber(named[1]!) : 0;
  return named && month ? `${named[2]}-${String(month).padStart(2, "0")}` : undefined;
}

function numberReading(raw: string): number | undefined {
  const match = String(raw ?? "")
    .replace(/,/g, "")
    .match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : undefined;
}

/** Case and spacing never matter; phone-style punctuation only matters when the digits differ. */
function sameText(got: string, want: string): boolean {
  const a = normKey(got);
  const b = normKey(want);
  if (a === b) return true;
  const formatted = /^[\d\s()+\-./]+$/;
  if (!a || !b || !formatted.test(a) || !formatted.test(b)) return false;
  const digits = a.replace(/\D/g, "");
  return digits.length > 0 && digits === b.replace(/\D/g, "");
}

function splitList(value: string): string[] {
  return String(value ?? "")
    .split(/[,|]/)
    .map((part) => normKey(part))
    .filter(Boolean);
}

function shown(kind: FieldKind | undefined, value: string): string {
  return kind === "password" && value ? MASK : value;
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message.slice(0, 180) : String(err);
}

/** Normalize human values into canonical form for a field kind. */
export function normalizeValue(kind: FieldKind, raw: string, options?: string[]): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";

  if (kind === "checkbox" || kind === "toggle") {
    if (/^(yes|true|1|on|checked)$/i.test(text)) return "true";
    if (/^(no|false|0|off|unchecked)$/i.test(text)) return "false";
    return text;
  }

  if (kind === "number" || kind === "slider") {
    const m = text.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    return m ? m[0]! : text;
  }

  if (kind === "date" || kind === "date-picker" || kind === "split-date") {
    return dateReadings(text)[0] ?? text;
  }
  if (kind === "time") return timeReading(text) ?? text;
  if (kind === "datetime") return datetimeReading(text) ?? text;
  if (kind === "month") return monthReading(text) ?? text;

  if (kind === "checkbox-group") {
    return text
      .split(/[,|]/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => (options?.length ? (pickOption(options, part) ?? part) : part))
      .join(", ");
  }

  if (CHOICE_KINDS.has(kind) && options?.length) return pickOption(options, text) ?? text;

  return text;
}

/**
 * Strict readback check. A partial value ("Udit" for "Udit Awasthi"), a
 * neighbouring option, or a lenient date parse never counts as a match.
 */
export function valuesMatch(kind: FieldKind, actual: string, expected: string): boolean {
  const want = normalizeValue(kind, expected);
  const got = String(actual ?? "").trim();
  if (kind === "checkbox" || kind === "toggle") {
    const on = /^(true|yes|1|on|checked)$/i.test(got);
    if (want === "true") return on;
    if (want === "false" || want === "") return !on;
    return sameText(got, want);
  }
  if (kind === "checkbox-group") {
    const wantSet = new Set(splitList(want));
    const gotSet = new Set(splitList(got));
    if (wantSet.size !== gotSet.size) return false;
    for (const w of wantSet) if (!gotSet.has(w)) return false;
    return true;
  }
  if (kind === "number" || kind === "slider") {
    const a = numberReading(got);
    const b = numberReading(want);
    return a !== undefined && b !== undefined ? Math.abs(a - b) < 1e-9 : sameText(got, want);
  }
  if (kind === "date" || kind === "date-picker" || kind === "split-date") {
    const wantDates = dateReadings(want);
    if (!wantDates.length) return sameText(got, want);
    return dateReadings(got).some((date) => wantDates.includes(date));
  }
  if (kind === "time" || kind === "datetime" || kind === "month") {
    const read = kind === "time" ? timeReading : kind === "datetime" ? datetimeReading : monthReading;
    const a = read(got);
    const b = read(want);
    return a && b ? a === b : sameText(got, want);
  }
  return sameText(got, want);
}

/** Copy of the model with password values masked, for anything shown to the agent. */
export function redactFormModel(model: FormModel): FormModel {
  return {
    ...model,
    fields: model.fields.map((field) =>
      field.kind === "password" && field.value ? { ...field, value: MASK } : field,
    ),
  };
}

/** Build a semantic field model from the live page (main + open shadows). */
export async function buildFormModel(page: Page): Promise<FormModel> {
  const payload = await page.evaluate(() => {
    type Row = {
      id: string;
      label: string;
      kind: string;
      value: string;
      options?: string[];
      required: boolean;
      disabled: boolean;
      readonly?: boolean;
      inViewport: boolean;
      group?: string;
      selector: string;
    };
    const win = window as Window & {
      __agentosFieldIds?: WeakMap<Element, Record<string, string>>;
      __agentosFieldSeq?: number;
    };
    const idMap = win.__agentosFieldIds ?? new WeakMap<Element, Record<string, string>>();
    win.__agentosFieldIds = idMap;
    const stableId = (el: Element, kind: string): string => {
      const known = idMap.get(el) ?? {};
      const existing = known[kind];
      if (existing) return existing;
      const seq = (win.__agentosFieldSeq ?? 0) + 1;
      win.__agentosFieldSeq = seq;
      known[kind] = `f${seq}`;
      idMap.set(el, known);
      return `f${seq}`;
    };

    const fields: Row[] = [];
    const seen = new WeakSet<Element>();
    const clean = (s: string | null | undefined): string =>
      (s ?? "")
        .replace(/[\u200b-\u200d\ufeff]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const rootOf = (el: Element): Document | ShadowRoot => {
      const root = el.getRootNode();
      return root instanceof ShadowRoot ? root : document;
    };
    const byId = (el: Element, id: string): Element | null =>
      rootOf(el).getElementById(id) ?? document.getElementById(id);
    const textOf = (ids: string | null, el: Element): string =>
      clean(
        (ids ?? "")
          .split(/\s+/)
          .filter(Boolean)
          .map((id) => byId(el, id)?.textContent ?? "")
          .join(" "),
      );

    const visible = (el: Element): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.getAttribute("aria-hidden") === "true") return false;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0;
    };

    /** A wrapping label's own words, without the option or value text of controls inside it. */
    const labelText = (label: Element): string => {
      const parts: string[] = [];
      const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          parts.push(node.textContent ?? "");
          return;
        }
        if (
          !(node instanceof Element) ||
          node instanceof HTMLSelectElement ||
          node instanceof HTMLTextAreaElement ||
          node instanceof HTMLInputElement ||
          node instanceof HTMLButtonElement ||
          node.getAttribute("role") === "listbox"
        ) {
          return;
        }
        for (const child of Array.from(node.childNodes)) walk(child);
      };
      walk(label);
      return clean(parts.join(" "));
    };
    const ownLabel = (el: Element): string =>
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
        ? (Array.from(el.labels ?? [])
            .map(labelText)
            .find(Boolean) ?? "")
        : "";

    const optionName = (node: Element): string =>
      textOf(node.getAttribute("aria-labelledby"), node) ||
      clean(node.getAttribute("aria-label")) ||
      (node instanceof HTMLOptionElement
        ? clean(node.label || node.text || node.value)
        : node instanceof HTMLInputElement
          ? ownLabel(node) || clean(node.value)
          : clean(node.textContent));

    const labelFor = (el: Element): string => {
      const named =
        textOf(el.getAttribute("aria-labelledby"), el) ||
        clean(el.getAttribute("aria-label")) ||
        ownLabel(el) ||
        (el instanceof HTMLFieldSetElement ? clean(el.querySelector("legend")?.textContent) : "");
      if (named) return named;
      const item = el.closest(
        '[role="listitem"], .item, .field, .form-field, fieldset, [data-field], section',
      );
      const heading = clean(
        item?.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"],legend,label,.question,.label')
          ?.textContent,
      );
      if (heading) return heading;
      const prev = el.previousElementSibling;
      const prevText =
        prev && /^(H[1-6]|LABEL|P|SPAN|DIV|LEGEND)$/i.test(prev.tagName)
          ? clean(prev.textContent)
          : "";
      return (
        prevText ||
        clean(el.getAttribute("name")) ||
        clean(el.getAttribute("placeholder")) ||
        "unlabeled"
      );
    };

    /** Question label for a native radio group; never the first option's own label. */
    const groupLabel = (first: Element, name: string): string => {
      const fieldset = first.closest("fieldset");
      const fromFieldset = fieldset
        ? clean(fieldset.querySelector("legend")?.textContent) ||
          clean(fieldset.getAttribute("aria-label")) ||
          textOf(fieldset.getAttribute("aria-labelledby"), fieldset)
        : "";
      if (fromFieldset) return fromFieldset;
      const group = first.closest('[role="radiogroup"], [role="group"]');
      const fromGroup = group
        ? clean(group.getAttribute("aria-label")) ||
          textOf(group.getAttribute("aria-labelledby"), group)
        : "";
      if (fromGroup) return fromGroup;
      const item = first.closest('[role="listitem"], .item, .field, .form-field, [data-field], section');
      return (
        clean(item?.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"],legend,.question')?.textContent) ||
        name
      );
    };

    const realDisabled = (el: Element): boolean => {
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLButtonElement
      ) {
        return Boolean(el.disabled);
      }
      if (el.getAttribute("aria-disabled") === "true") return true;
      const fieldset = el.closest("fieldset");
      return fieldset instanceof HTMLFieldSetElement && fieldset.disabled;
    };
    const readOnly = (el: Element): boolean =>
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.readOnly
        : el.getAttribute("aria-readonly") === "true";

    /** Unique within its own document or shadow root; anchored at a unique id or the root element. */
    const segment = (el: Element): string => {
      const root = rootOf(el);
      const count = (sel: string): number => {
        try {
          return root.querySelectorAll(sel).length;
        } catch {
          return 0;
        }
      };
      if (el.id && count(`#${CSS.escape(el.id)}`) === 1) return `#${CSS.escape(el.id)}`;
      const parts: string[] = [];
      let node: Element | null = el;
      while (node) {
        const current: Element = node;
        if (current !== el && current.id && count(`#${CSS.escape(current.id)}`) === 1) {
          parts.unshift(`#${CSS.escape(current.id)}`);
          break;
        }
        const siblings = Array.from(
          current.parentElement?.children ?? (current.parentNode as ParentNode | null)?.children ?? [],
        );
        const same = siblings.filter((sibling) => sibling.tagName === current.tagName);
        const tag = current.tagName.toLowerCase();
        parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(current) + 1})` : tag);
        node = current.parentElement;
      }
      return parts.join(" > ");
    };
    const selectorFor = (el: Element): string => {
      const chain: string[] = [];
      let current: Element | null = el;
      while (current) {
        chain.unshift(segment(current));
        const root = current.getRootNode();
        current = root instanceof ShadowRoot ? root.host : null;
      }
      return chain.join(" >> ");
    };

    const popupOptions = (el: Element): Element[] => {
      const out = new Set<Element>(Array.from(el.querySelectorAll('[role="option"]')));
      for (const attr of ["aria-controls", "aria-owns"]) {
        for (const id of (el.getAttribute(attr) ?? "").split(/\s+/).filter(Boolean)) {
          const popup = byId(el, id);
          if (!popup) continue;
          if (popup.getAttribute("role") === "option") out.add(popup);
          for (const option of Array.from(popup.querySelectorAll('[role="option"]'))) out.add(option);
        }
      }
      return Array.from(out);
    };
    const selectedNames = (options: Element[]): string[] =>
      options
        .filter(
          (option) =>
            option.getAttribute("aria-selected") === "true" ||
            option.getAttribute("aria-checked") === "true",
        )
        .map(optionName)
        .filter(Boolean);
    /** Committed display text of a widget: no options, inputs, buttons, live regions, or placeholders. */
    const ownText = (el: Element, skip?: Element): string => {
      const parts: string[] = [];
      const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          parts.push(node.textContent ?? "");
          return;
        }
        if (!(node instanceof Element) || node === skip) return;
        if (
          node instanceof HTMLInputElement ||
          node instanceof HTMLTextAreaElement ||
          node instanceof HTMLSelectElement ||
          node instanceof HTMLButtonElement ||
          node.tagName === "KBD"
        ) {
          return;
        }
        const role = node.getAttribute("role") ?? "";
        if (["option", "listbox", "button", "status", "log", "alert", "tooltip"].includes(role)) return;
        if (node.getAttribute("aria-hidden") === "true" || node.hasAttribute("aria-live")) return;
        if (/placeholder/i.test(`${node.getAttribute("class") ?? ""} ${node.id}`)) return;
        if (node instanceof HTMLElement) {
          const style = getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden") return;
          const rect = node.getBoundingClientRect();
          if (rect.width <= 1 && rect.height <= 1) return;
        }
        for (const child of Array.from(node.childNodes)) walk(child);
      };
      for (const child of Array.from(el.childNodes)) walk(child);
      return clean(parts.join(" "));
    };
    const comboValue = (el: Element, options: Element[]): string => {
      // While open, aria-selected can mark the highlighted option rather than the committed one.
      if (el.getAttribute("aria-expanded") !== "true") {
        const chosen = selectedNames(options);
        if (chosen.length) return chosen.join(", ");
      }
      return ownText(el) || clean(el.getAttribute("aria-valuetext"));
    };
    /** A filter input shows the committed choice beside it (React-Select style) once its own text is empty. */
    const inputComboValue = (input: HTMLInputElement): string => {
      if (input.value.trim()) return input.value;
      let node: Element | null = input.parentElement;
      for (let depth = 0; node && depth < 2; depth += 1) {
        if (node instanceof HTMLLabelElement || node.matches("form, fieldset, body, [role='dialog']")) break;
        if (node.querySelector("label, legend, h1, h2, h3, h4, h5, h6, [role='heading']")) break;
        const others = Array.from(node.querySelectorAll("input, select, textarea")).filter(
          (other) => other !== input && !(other instanceof HTMLInputElement && other.type === "hidden"),
        );
        if (others.length) break;
        const text = ownText(node, input);
        if (text) return text;
        node = node.parentElement;
      }
      return "";
    };
    const isOn = (box: Element): boolean =>
      box.getAttribute("aria-checked") === "true" || (box instanceof HTMLInputElement && box.checked);

    const push = (partial: {
      label: string;
      kind: string;
      value: string;
      options?: string[];
      required: boolean;
      disabled: boolean;
      readonly?: boolean;
      group?: string;
      el: Element;
    }) => {
      const rect = partial.el.getBoundingClientRect();
      const inViewport =
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < window.innerHeight &&
        rect.left < window.innerWidth;
      const options = partial.options?.filter(Boolean);
      fields.push({
        id: stableId(partial.el, partial.kind),
        label: clean(partial.label) || "unlabeled",
        kind: partial.kind,
        value: partial.value,
        ...(options?.length ? { options: Array.from(new Set(options)) } : {}),
        required: partial.required,
        disabled: partial.disabled,
        ...(partial.readonly ? { readonly: true } : {}),
        inViewport,
        ...(partial.group ? { group: partial.group } : {}),
        selector: selectorFor(partial.el),
      });
    };

    const roots: Array<Document | ShadowRoot> = [document];
    for (let i = 0; i < roots.length; i += 1) {
      for (const node of Array.from(roots[i]!.querySelectorAll("*"))) {
        if (node.shadowRoot) roots.push(node.shadowRoot);
      }
    }

    const DATE_PART_TYPES = ["date", "datetime-local", "month", "time", "week", "hidden", "checkbox", "radio"];
    const MONTH_ABBR = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const partSelector = (word: string) =>
      `input[aria-label*="${word}" i], input[name*="${word}" i], select[aria-label*="${word}" i], select[name*="${word}" i]`;
    const isDatePart = (el: Element) =>
      !(el instanceof HTMLInputElement) || !DATE_PART_TYPES.includes(el.type);
    const partValue = (node: Element, isMonth: boolean): string => {
      if (node instanceof HTMLSelectElement) {
        const option = node.selectedOptions[0];
        if (!option || !option.value) return "";
        if (/^\d+$/.test(option.value)) return option.value;
        const index = MONTH_ABBR.indexOf(clean(option.text).slice(0, 3).toLowerCase());
        return isMonth && index >= 0 ? String(index + 1) : option.value;
      }
      return node instanceof HTMLInputElement ? node.value.trim() : "";
    };

    for (const root of roots) {
      // OTP groups first so digit inputs are not emitted as separate text fields.
      for (const wrap of Array.from(
        root.querySelectorAll(".otp, [data-otp-group], [aria-label='OTP'], [aria-label='Security code']"),
      )) {
        if (!(wrap instanceof HTMLElement) || seen.has(wrap)) continue;
        const digits = Array.from(wrap.querySelectorAll("input[maxlength='1'], input[data-otp]")).filter(
          (el): el is HTMLInputElement => el instanceof HTMLInputElement,
        );
        if (digits.length < 4) continue;
        for (const d of digits) seen.add(d);
        seen.add(wrap);
        const label = labelFor(wrap);
        push({
          label: label === "unlabeled" ? wrap.getAttribute("aria-label") || "OTP" : label,
          kind: "otp",
          value: digits.map((d) => d.value).join(""),
          required: digits.some((d) => d.required),
          disabled: digits.every((d) => d.disabled),
          el: wrap,
        });
      }
      const looseDigits = Array.from(
        root.querySelectorAll("input[maxlength='1'], input[data-otp], .otp input"),
      ).filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && !seen.has(el) && visible(el));
      if (looseDigits.length >= 4) {
        const parent = looseDigits[0]!.closest("div, form, fieldset") ?? looseDigits[0]!.parentElement;
        const members = parent ? looseDigits.filter((digit) => parent.contains(digit)) : [];
        if (parent && !seen.has(parent) && members.length >= 4) {
          for (const digit of members) seen.add(digit);
          seen.add(parent);
          const label = labelFor(parent);
          push({
            label: label === "unlabeled" ? "OTP" : label,
            kind: "otp",
            value: members.map((digit) => digit.value).join(""),
            required: members.some((digit) => digit.required),
            disabled: members.every((digit) => digit.disabled),
            el: parent,
          });
        }
      }

      // Split dates read only their own day/month/year parts.
      for (const day of Array.from(root.querySelectorAll(partSelector("day")))) {
        if (seen.has(day) || !isDatePart(day) || !visible(day)) continue;
        let wrap: Element | null = day.parentElement;
        let parts: [Element, Element, Element] | null = null;
        for (let depth = 0; wrap && depth < 3 && !parts; depth += 1) {
          const month = Array.from(wrap.querySelectorAll(partSelector("month"))).find(
            (node) => node !== day && isDatePart(node) && !seen.has(node),
          );
          const year = Array.from(wrap.querySelectorAll(partSelector("year"))).find(
            (node) => node !== day && isDatePart(node) && !seen.has(node),
          );
          if (month && year) parts = [day, month, year];
          else wrap = wrap.parentElement;
        }
        if (!parts || !wrap) continue;
        for (const part of parts) seen.add(part);
        seen.add(wrap);
        const d = partValue(parts[0], false);
        const m = partValue(parts[1], true);
        const y = partValue(parts[2], false);
        const label = labelFor(wrap);
        push({
          label: label === "unlabeled" ? "Date" : label,
          kind: "split-date",
          value:
            y && m && d
              ? `${y.padStart(4, "0")}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`
              : [y, m, d].filter(Boolean).join("-"),
          required: parts.some((part) => part.getAttribute("aria-required") === "true" || (part as HTMLInputElement).required === true),
          disabled: realDisabled(parts[0]),
          el: wrap,
        });
      }

      const groupBoxes = new Map<Element, Element[]>();
      for (const box of Array.from(root.querySelectorAll('[role="checkbox"], input[type="checkbox"]'))) {
        if (!visible(box)) continue;
        const container = box.parentElement?.closest('[role="group"], [role="list"], fieldset');
        if (!container) continue;
        groupBoxes.set(container, [...(groupBoxes.get(container) ?? []), box]);
      }
      const memberOf = new Map<Element, string>();
      for (const [container, boxes] of groupBoxes) {
        if (boxes.length < 2) continue;
        const key = stableId(container, "checkbox-group");
        for (const box of boxes) memberOf.set(box, key);
      }

      const controlled = new Set<string>();
      for (const combo of Array.from(root.querySelectorAll('[role="combobox"]'))) {
        for (const attr of ["aria-controls", "aria-owns"]) {
          for (const id of (combo.getAttribute(attr) ?? "").split(/\s+/).filter(Boolean)) controlled.add(id);
        }
      }

      for (const el of Array.from(root.querySelectorAll("input, textarea, select"))) {
        if (!(el instanceof HTMLElement) || seen.has(el)) continue;
        if (el instanceof HTMLInputElement) {
          const type = (el.type || "text").toLowerCase();
          if (["hidden", "submit", "button", "image", "reset", "radio"].includes(type)) continue;
          if (
            el.classList.contains("hidden-native") ||
            (getComputedStyle(el).opacity === "0" && el.getBoundingClientRect().width <= 1)
          )
            continue;
        }
        if (!visible(el) && !(el instanceof HTMLInputElement && el.type === "file")) continue;
        seen.add(el);
        const label = labelFor(el);
        const required =
          (el instanceof HTMLInputElement ||
            el instanceof HTMLTextAreaElement ||
            el instanceof HTMLSelectElement) &&
          (el.required || el.getAttribute("aria-required") === "true");
        const disabled = realDisabled(el);
        const readonly = readOnly(el);

        if (el instanceof HTMLTextAreaElement) {
          push({ label, kind: "textarea", value: el.value, required, disabled, readonly, el });
          continue;
        }
        if (el instanceof HTMLSelectElement) {
          push({
            label,
            kind: "select",
            value: Array.from(el.selectedOptions).map(optionName).join(", "),
            options: Array.from(el.options).map(optionName),
            required,
            disabled,
            el,
          });
          continue;
        }
        if (el instanceof HTMLInputElement) {
          const type = (el.type || "text").toLowerCase();
          if (type === "checkbox") {
            push({
              label,
              kind: "checkbox",
              value: el.checked ? "true" : "false",
              required,
              disabled,
              group: memberOf.get(el),
              el,
            });
            continue;
          }
          if (el.getAttribute("role") === "combobox") {
            push({
              label,
              kind: "custom-combobox",
              value: inputComboValue(el),
              options: popupOptions(el).filter(visible).map(optionName),
              required,
              disabled,
              readonly,
              el,
            });
            continue;
          }
          const kindMap: Record<string, string> = {
            text: "text",
            email: "email",
            number: "number",
            password: "password",
            date: "date",
            time: "time",
            "datetime-local": "datetime",
            month: "month",
            range: "slider",
            file: "file-upload",
            color: "color",
            search: "text",
            tel: "text",
            url: "text",
          };
          push({
            label,
            kind: kindMap[type] || "text",
            value: type === "file" ? el.files?.[0]?.name || "" : el.value,
            required,
            disabled,
            readonly,
            el,
          });
        }
      }

      for (const el of Array.from(root.querySelectorAll('[contenteditable="true"], [role="textbox"]'))) {
        if (!(el instanceof HTMLElement) || seen.has(el)) continue;
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) continue;
        if (!visible(el)) continue;
        seen.add(el);
        push({
          label: labelFor(el),
          kind: el.isContentEditable ? "contenteditable" : "text",
          value: clean(el.textContent),
          required: el.getAttribute("aria-required") === "true",
          disabled: realDisabled(el),
          readonly: readOnly(el),
          el,
        });
      }

      for (const el of Array.from(root.querySelectorAll('[role="combobox"], [role="listbox"]'))) {
        if (!(el instanceof HTMLElement) || seen.has(el) || !visible(el)) continue;
        const isListbox = el.getAttribute("role") === "listbox";
        if (isListbox && ((el.id && controlled.has(el.id)) || el.parentElement?.closest('[role="combobox"]'))) {
          seen.add(el);
          continue;
        }
        seen.add(el);
        const options = popupOptions(el);
        for (const option of options) seen.add(option);
        push({
          label: labelFor(el),
          kind: "custom-combobox",
          value: isListbox ? selectedNames(options).join(", ") : comboValue(el, options),
          options: options.map(optionName),
          required: el.getAttribute("aria-required") === "true",
          disabled: realDisabled(el),
          el,
        });
      }

      for (const group of Array.from(root.querySelectorAll('[role="radiogroup"]'))) {
        if (!(group instanceof HTMLElement) || seen.has(group) || !visible(group)) continue;
        seen.add(group);
        const radios = Array.from(group.querySelectorAll('[role="radio"], input[type="radio"]'));
        for (const r of radios) seen.add(r);
        const options = radios.map(optionName).filter(Boolean);
        const selected = radios.find(isOn);
        const label = labelFor(group);
        const kind = /rating|star/i.test(label)
          ? "rating"
          : options.length && options.every((o) => /^\d+$/.test(o))
            ? "linear-scale"
            : "radio-group";
        push({
          label,
          kind,
          value: selected ? optionName(selected) : "",
          options,
          required: group.getAttribute("aria-required") === "true",
          disabled: realDisabled(group),
          el: group,
        });
      }

      const radioNames = new Set<string>();
      for (const el of Array.from(root.querySelectorAll('input[type="radio"]'))) {
        if (el instanceof HTMLInputElement && el.name && !seen.has(el) && visible(el)) radioNames.add(el.name);
      }
      for (const name of radioNames) {
        const radios = Array.from(
          root.querySelectorAll(`input[type="radio"][name="${CSS.escape(name)}"]`),
        ).filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && !seen.has(el) && visible(el));
        if (!radios.length) continue;
        for (const r of radios) seen.add(r);
        const selected = radios.find((r) => r.checked);
        push({
          label: groupLabel(radios[0]!, name),
          kind: "radio-group",
          value: selected ? optionName(selected) : "",
          options: radios.map(optionName),
          required: radios.some((r) => r.required),
          disabled: radios.every((r) => r.disabled),
          el: radios[0]!.closest("fieldset") ?? radios[0]!,
          group: name,
        });
      }

      for (const el of Array.from(root.querySelectorAll('[role="switch"], [role="checkbox"]'))) {
        if (!(el instanceof HTMLElement) || el instanceof HTMLInputElement || seen.has(el) || !visible(el)) continue;
        seen.add(el);
        push({
          label: labelFor(el),
          kind: el.getAttribute("role") === "switch" ? "toggle" : "checkbox",
          value: el.getAttribute("aria-checked") === "true" ? "true" : "false",
          required: el.getAttribute("aria-required") === "true",
          disabled: realDisabled(el),
          group: memberOf.get(el),
          el,
        });
      }

      for (const el of Array.from(root.querySelectorAll('[role="slider"]'))) {
        if (!(el instanceof HTMLElement) || el instanceof HTMLInputElement || seen.has(el) || !visible(el)) continue;
        seen.add(el);
        push({
          label: labelFor(el),
          kind: "slider",
          value: el.getAttribute("aria-valuenow") || el.getAttribute("aria-valuetext") || "",
          required: false,
          disabled: realDisabled(el),
          readonly: readOnly(el),
          el,
        });
      }

      for (const [container, boxes] of groupBoxes) {
        if (boxes.length < 2 || seen.has(container)) continue;
        seen.add(container);
        push({
          label: labelFor(container),
          kind: "checkbox-group",
          value: boxes.filter(isOn).map(optionName).join(", "),
          options: boxes.map(optionName),
          required: container.getAttribute("aria-required") === "true",
          disabled: realDisabled(container),
          group: stableId(container, "checkbox-group"),
          el: container,
        });
      }

      for (const el of Array.from(
        root.querySelectorAll(
          'button[aria-label*="date" i], [role="button"][aria-haspopup="dialog"][aria-label*="date" i], .date-picker-trigger',
        ),
      )) {
        if (!(el instanceof HTMLElement) || seen.has(el) || !visible(el)) continue;
        seen.add(el);
        push({
          label: labelFor(el),
          kind: "date-picker",
          value: clean(el.getAttribute("data-value")) || clean(el.textContent),
          required: el.getAttribute("aria-required") === "true",
          disabled: realDisabled(el),
          el,
        });
      }
    }

    const regions: Array<{ id: string; role: string; label: string }> = [];
    const regionQueries: Array<[string, string]> = [
      ["nav", "nav, [role='navigation']"],
      ["main", "main, [role='main']"],
      ["dialog", "[role='dialog'], [aria-modal='true']"],
      ["form", "form"],
      ["table", "table, [role='grid'], [role='table']"],
      ["list", "ul, ol, [role='list']"],
      ["banner", "[role='banner'], [id='banner'], [class*='cookie'], [class*='consent']"],
    ];
    for (const [role, query] of regionQueries) {
      const el = document.querySelector(query);
      if (!(el instanceof HTMLElement) || !visible(el)) continue;
      const label = clean(
        el.getAttribute("aria-label") || el.querySelector("h1,h2,h3,legend")?.textContent || role,
      ).slice(0, 80);
      regions.push({ id: `r${regions.length + 1}`, role, label });
    }

    return {
      fields,
      regions,
      url: location.href,
      title: document.title,
      frames: document.querySelectorAll("iframe, frame").length,
    };
  });

  const iframeFields = await fieldsFromChildFrames(page, payload.frames);
  return {
    fields: [
      ...payload.fields.map((f) => ({ ...f, kind: f.kind as FieldKind })),
      ...iframeFields,
    ],
    regions: (payload.regions ?? []).map((region) => ({
      ...region,
      role: region.role as PageRegion["role"],
    })),
    url: payload.url,
    title: payload.title,
  };
}

const frameKeys = new WeakMap<Frame, number>();
let frameSeq = 0;

async function fieldsFromChildFrames(page: Page, framesInDom: number): Promise<FieldModel[]> {
  const childFrames = () => page.frames().filter((frame) => frame !== page.mainFrame());
  let frames = childFrames();
  if (framesInDom > frames.length) {
    await page.waitForTimeout(300);
    frames = childFrames();
  }
  const out: FieldModel[] = [];
  for (const frame of frames) {
    let key = frameKeys.get(frame);
    if (key === undefined) {
      frameSeq += 1;
      key = frameSeq;
      frameKeys.set(frame, key);
    }
    await frame.waitForLoadState("domcontentloaded", { timeout: 1_500 }).catch(() => {});
    const rows = await frame
      .evaluate(() => {
        type FrameRow = {
          id: string;
          label: string;
          kind: string;
          value: string;
          options?: string[];
          required: boolean;
          disabled: boolean;
          readonly: boolean;
          selector: string;
        };
        const win = window as Window & {
          __agentosFieldIds?: WeakMap<Element, Record<string, string>>;
          __agentosFieldSeq?: number;
        };
        const idMap = win.__agentosFieldIds ?? new WeakMap<Element, Record<string, string>>();
        win.__agentosFieldIds = idMap;
        const stableId = (el: Element, kind: string): string => {
          const known = idMap.get(el) ?? {};
          const existing = known[kind];
          if (existing) return existing;
          const seq = (win.__agentosFieldSeq ?? 0) + 1;
          win.__agentosFieldSeq = seq;
          known[kind] = `f${seq}`;
          idMap.set(el, known);
          return `f${seq}`;
        };
        const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
        const labelText = (labelEl: Element): string => {
          const parts: string[] = [];
          const walk = (node: Node) => {
            if (node.nodeType === Node.TEXT_NODE) {
              parts.push(node.textContent ?? "");
              return;
            }
            if (
              !(node instanceof Element) ||
              node instanceof HTMLSelectElement ||
              node instanceof HTMLTextAreaElement ||
              node instanceof HTMLInputElement ||
              node instanceof HTMLButtonElement
            ) {
              return;
            }
            for (const child of Array.from(node.childNodes)) walk(child);
          };
          walk(labelEl);
          return clean(parts.join(" "));
        };
        const pathOf = (el: Element): string => {
          if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) {
            return `#${CSS.escape(el.id)}`;
          }
          const parts: string[] = [];
          let node: Element | null = el;
          while (node) {
            const current: Element = node;
            const siblings = Array.from(current.parentElement?.children ?? [current]);
            const same = siblings.filter((sibling) => sibling.tagName === current.tagName);
            const tag = current.tagName.toLowerCase();
            parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(current) + 1})` : tag);
            node = current.parentElement;
          }
          return parts.join(" > ");
        };
        const kinds: Record<string, string> = {
          email: "email",
          number: "number",
          password: "password",
          date: "date",
          time: "time",
          "datetime-local": "datetime",
          month: "month",
          checkbox: "checkbox",
          range: "slider",
          color: "color",
        };
        const rows: FrameRow[] = [];
        for (const el of Array.from(document.querySelectorAll("input, textarea, select"))) {
          if (
            !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)
          ) {
            continue;
          }
          const type = el instanceof HTMLInputElement ? (el.type || "text").toLowerCase() : "";
          if (["hidden", "submit", "button", "image", "reset", "radio", "file"].includes(type)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          const label =
            clean(el.getAttribute("aria-label")) ||
            Array.from(el.labels ?? []).map(labelText).find(Boolean) ||
            clean(el.getAttribute("placeholder")) ||
            clean(el.getAttribute("name")) ||
            "unlabeled";
          const kind =
            el instanceof HTMLTextAreaElement
              ? "textarea"
              : el instanceof HTMLSelectElement
                ? "select"
                : (kinds[type] ?? "text");
          const value =
            el instanceof HTMLSelectElement
              ? clean(el.selectedOptions[0]?.label ?? "")
              : el instanceof HTMLInputElement && type === "checkbox"
                ? el.checked
                  ? "true"
                  : "false"
                : el.value;
          rows.push({
            id: stableId(el, kind),
            label,
            kind,
            value,
            ...(el instanceof HTMLSelectElement
              ? { options: Array.from(el.options).map((o) => clean(o.label)).filter(Boolean) }
              : {}),
            required: el.required,
            disabled: el.disabled,
            readonly: el instanceof HTMLSelectElement ? false : el.readOnly,
            selector: pathOf(el),
          });
        }
        return rows;
      })
      .catch(() => []);
    for (const row of rows) {
      out.push({
        id: `i${key}-${row.id}`,
        label: row.label,
        kind: row.kind as FieldKind,
        value: row.value,
        ...(row.options?.length ? { options: row.options } : {}),
        required: row.required,
        disabled: row.disabled,
        ...(row.readonly ? { readonly: true } : {}),
        inViewport: true,
        frameUrl: frame.url(),
        selector: row.selector,
      });
    }
  }
  return out;
}

export function formatFormModelLines(model: FormModel): string {
  const lines: string[] = [];
  if (model.regions.length) {
    lines.push("regions:");
    for (const region of model.regions) lines.push(`  ${region.id} ${region.role} "${region.label}"`);
  }
  if (!model.fields.length) return lines.join("\n");
  lines.push("fields:");
  for (const field of model.fields) {
    const bits = [
      field.id,
      field.kind,
      `"${field.label.replace(/"/g, "'")}"`,
      `value=${JSON.stringify(shown(field.kind, field.value))}`,
    ];
    if (field.required) bits.push("required");
    if (field.disabled) bits.push("disabled");
    if (field.readonly) bits.push("readonly");
    if (field.inViewport === false) bits.push("offscreen");
    if (field.frameUrl) bits.push("frame");
    if (field.options?.length) bits.push(`options=${field.options.slice(0, 8).join("|")}`);
    lines.push(`  ${bits.join(" ")}`);
  }
  return lines.join("\n");
}

export function attachRefsToModel(model: FormModel, refs: FormRef[]): FormModel {
  const ranked = [
    ...refs.filter((r) => FORM_ROLES.has(r.role)),
    ...refs.filter((r) => !FORM_ROLES.has(r.role)),
  ];
  return {
    ...model,
    fields: model.fields.map((field) => {
      const hit =
        ranked.find((r) => normKey(r.name) === normKey(field.label)) ??
        ranked.find((r) => fuzzyMatch(r.name, field.label));
      return hit ? { ...field, ref: hit.ref } : field;
    }),
  };
}

function frameRoot(page: Page, field: FieldModel): FrameRoot {
  return field.frameUrl
    ? (page.frames().find((frame) => frame.url() === field.frameUrl) ?? page)
    : page;
}

async function resolveLocator(page: Page, field: FieldModel): Promise<Locator> {
  const root = frameRoot(page, field);
  if (field.selector) {
    const loc = root.locator(field.selector);
    if ((await loc.count().catch(() => 0)) > 0) return loc.first();
  }
  const label = field.label === "unlabeled" ? "" : field.label;
  if (label) {
    const byLabel = root.getByLabel(label, { exact: true });
    if ((await byLabel.count().catch(() => 0)) > 0) return byLabel.first();
  }
  return root.locator(`[aria-label=${JSON.stringify(label || field.id)}]`).first();
}

async function visibleOptionNames(root: FrameRoot): Promise<string[]> {
  return root
    .locator('[role="option"]')
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => {
          const style = getComputedStyle(node);
          const rect = node.getBoundingClientRect();
          return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
        })
        .map((node) => (node.getAttribute("aria-label") || node.textContent || "").replace(/\s+/g, " ").trim())
        .filter(Boolean),
    )
    .catch(() => [] as string[]);
}

async function clickOption(root: FrameRoot, name: string): Promise<boolean> {
  const option = root.getByRole("option", { name, exact: true }).filter({ visible: true }).first();
  if ((await option.count()) === 0) return false;
  await option.click({ timeout: 2000 });
  return true;
}

/** The radio for one option of this group only, never a same-named option elsewhere on the page. */
async function radioOption(root: FrameRoot, loc: Locator, field: FieldModel, value: string) {
  const scoped = loc.getByRole("radio", { name: value, exact: true });
  if ((await scoped.count()) > 0) return scoped.first();
  if (!field.group) return null;
  const named = root
    .locator(`input[type="radio"][name=${JSON.stringify(field.group)}]`)
    .and(root.getByRole("radio", { name: value, exact: true }));
  return (await named.count()) > 0 ? named.first() : null;
}

async function setNativeValue(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  if (field.frameUrl) return { name: "native_setter", ok: false, detail: "field is in a child frame" };
  const outcome = await page
    .evaluate(
      async ({ selector, label, kind, value: next, group }): Promise<NativeOutcome> => {
        const clean = (s: string | null | undefined) =>
          (s ?? "")
            .replace(/[\u200b-\u200d\ufeff]/g, "")
            .replace(/\s+/g, " ")
            .trim();
        const key = (s: string | null | undefined) => clean(s).toLowerCase();
        const words = (s: string) => key(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const resolveDeep = (path: string): Element | null => {
          let scope: ParentNode = document;
          let found: Element | null = null;
          for (const part of path.split(" >> ")) {
            try {
              found = scope.querySelector(part);
            } catch {
              return null;
            }
            if (!found) return null;
            scope = found.shadowRoot ?? found;
          }
          return found;
        };
        const byId = (node: Element, id: string) =>
          (node.getRootNode() as Document | ShadowRoot).getElementById(id) ?? document.getElementById(id);
        const labelText = (labelEl: Element): string => {
          const parts: string[] = [];
          const walk = (node: Node) => {
            if (node.nodeType === Node.TEXT_NODE) {
              parts.push(node.textContent ?? "");
              return;
            }
            if (
              !(node instanceof Element) ||
              node instanceof HTMLSelectElement ||
              node instanceof HTMLTextAreaElement ||
              node instanceof HTMLInputElement ||
              node instanceof HTMLButtonElement ||
              node.getAttribute("role") === "listbox"
            ) {
              return;
            }
            for (const child of Array.from(node.childNodes)) walk(child);
          };
          walk(labelEl);
          return clean(parts.join(" "));
        };
        const nameOf = (node: Element): string => {
          const aria = clean(node.getAttribute("aria-label"));
          if (aria) return aria;
          if (node instanceof HTMLOptionElement) return clean(node.label || node.text || node.value);
          if (node instanceof HTMLInputElement) {
            return Array.from(node.labels ?? []).map(labelText).find(Boolean) || clean(node.value);
          }
          return clean(node.textContent);
        };
        /** Exact name first, then the single node holding every wanted word. Never matches on "". */
        const pick = <T extends Element>(nodes: T[], want: string): T | null => {
          const target = key(want);
          if (!target) return null;
          const exact = nodes.find((node) => key(nameOf(node)) === target);
          if (exact) return exact;
          const wanted = words(target);
          const holding = nodes.filter((node) => {
            const have = words(nameOf(node));
            return wanted.length > 0 && wanted.every((w) => have.includes(w));
          });
          if (holding.length) return holding.length === 1 ? holding[0]! : null;
          const within = nodes.filter((node) => {
            const have = words(nameOf(node));
            return have.length > 0 && have.every((w) => wanted.includes(w));
          });
          return within.length === 1 ? within[0]! : null;
        };
        const shownNode = (node: Element) => {
          if (!(node instanceof HTMLElement)) return false;
          const style = getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden") return false;
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        const ownedOptions = (node: Element): Element[] => {
          const out = new Set<Element>(Array.from(node.querySelectorAll('[role="option"]')));
          for (const attr of ["aria-controls", "aria-owns"]) {
            for (const id of (node.getAttribute(attr) ?? "").split(/\s+/).filter(Boolean)) {
              const popup = byId(node, id);
              if (!popup) continue;
              if (popup.getAttribute("role") === "option") out.add(popup);
              for (const option of Array.from(popup.querySelectorAll('[role="option"]'))) out.add(option);
            }
          }
          return Array.from(out);
        };
        const visibleOptions = () => Array.from(document.querySelectorAll('[role="option"]')).filter(shownNode);
        const fire = (node: Element, ...types: string[]) => {
          for (const type of types) node.dispatchEvent(new Event(type, { bubbles: true }));
        };
        const leave = (node: Element) => {
          node.dispatchEvent(new Event("blur", { bubbles: true }));
          node.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        };
        const click = (node: Element) => {
          if (node instanceof HTMLElement) node.click();
          else node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        };
        const setValue = (node: HTMLInputElement | HTMLTextAreaElement, v: string, commit = true) => {
          const proto =
            node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          if (setter) setter.call(node, v);
          else node.value = v;
          fire(node, "input");
          if (commit) {
            fire(node, "change");
            leave(node);
          }
        };
        const byLabel = (): HTMLElement | null => {
          const want = key(label);
          if (!want || want === "unlabeled") return null;
          const hits = Array.from(
            document.querySelectorAll<HTMLElement>(
              "input, textarea, select, fieldset, [contenteditable='true'], [role='textbox'], [role='combobox'], [role='listbox'], [role='radiogroup'], [role='switch'], [role='slider'], [role='group']",
            ),
          ).filter((el) => {
            const own =
              el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
                ? Array.from(el.labels ?? []).map(labelText).find(Boolean)
                : el instanceof HTMLFieldSetElement
                  ? clean(el.querySelector("legend")?.textContent)
                  : "";
            return key(el.getAttribute("aria-label") || own) === want;
          });
          return hits.length === 1 ? hits[0]! : null;
        };

        const found = (selector ? resolveDeep(selector) : null) ?? byLabel();
        if (!(found instanceof HTMLElement)) return { ok: false, detail: "element not found" };
        const el: HTMLElement = found;
        const on = /^(true|yes|1|on|checked)$/i.test(next);
        const role = el.getAttribute("role") ?? "";

        if (kind === "otp") {
          const root =
            el.closest(".otp, [data-otp-group], [aria-label='OTP'], [aria-label='Security code']") ?? el;
          const inputs = Array.from(root.querySelectorAll("input[maxlength='1'], input[data-otp]")).filter(
            (n): n is HTMLInputElement => n instanceof HTMLInputElement,
          );
          if (!next || inputs.length < next.length) {
            return { ok: false, detail: `otp inputs=${inputs.length} need=${next.length}` };
          }
          for (let i = 0; i < next.length; i += 1) setValue(inputs[i]!, next[i]!);
          return { ok: true, detail: "native otp" };
        }

        if (kind === "split-date") {
          const iso = next.match(/^(\d{4})-(\d{2})-(\d{2})$/);
          if (!iso) return { ok: false, detail: "split-date needs YYYY-MM-DD" };
          const partIn = (scope: ParentNode, word: string) =>
            scope.querySelector(
              `input[aria-label*="${word}" i], select[aria-label*="${word}" i], input[name*="${word}" i], select[name*="${word}" i]`,
            );
          let scope: ParentNode = el;
          if (!partIn(scope, "day") || !partIn(scope, "month") || !partIn(scope, "year")) {
            scope = el.parentElement ?? el;
          }
          const parts = [partIn(scope, "year"), partIn(scope, "month"), partIn(scope, "day")];
          if (parts.some((part) => !part)) return { ok: false, detail: "split-date parts missing" };
          const numbers = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
          for (let i = 0; i < parts.length; i += 1) {
            const part = parts[i]!;
            const n = numbers[i]!;
            if (part instanceof HTMLSelectElement) {
              const names = [String(n), String(n).padStart(2, "0")];
              if (i === 1) {
                const month = new Date(2000, n - 1, 1);
                names.push(
                  month.toLocaleString("en", { month: "long" }),
                  month.toLocaleString("en", { month: "short" }),
                );
              }
              const option = Array.from(part.options).find((o) =>
                names.some((name) => key(o.value) === key(name) || key(o.text) === key(name)),
              );
              if (!option) return { ok: false, detail: `split-date option ${n} missing` };
              part.selectedIndex = option.index;
              fire(part, "input", "change");
            } else if (part instanceof HTMLInputElement) {
              setValue(part, String(n));
            } else {
              return { ok: false, detail: "split-date part is not editable" };
            }
          }
          return { ok: true, detail: "native split-date" };
        }

        if (el instanceof HTMLSelectElement) {
          if (!next) {
            const blank = Array.from(el.options).find((o) => o.value === "");
            if (!blank) return { ok: false, detail: "no empty option to clear to" };
            el.selectedIndex = blank.index;
            fire(el, "input", "change");
            return { ok: true, detail: "native select cleared" };
          }
          const option = pick(Array.from(el.options), next);
          if (!option) return { ok: false, detail: "option missing" };
          if (el.multiple) for (const o of Array.from(el.options)) o.selected = o === option;
          else el.selectedIndex = option.index;
          fire(el, "input", "change");
          return { ok: true, detail: "native select", picked: nameOf(option) };
        }

        if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
          if (el.checked !== on) el.click();
          return { ok: true, detail: "native check" };
        }

        if (kind === "custom-combobox" && el instanceof HTMLInputElement) {
          el.focus();
          setValue(el, next, false);
          if (!next) return { ok: true, detail: "combobox filter cleared" };
          await sleep(150);
          const option = pick(Array.from(new Set([...ownedOptions(el), ...visibleOptions()])), next);
          if (!option) return { ok: false, detail: "combobox option missing" };
          click(option);
          return { ok: true, detail: "combobox option", picked: nameOf(option) };
        }

        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          setValue(el, next);
          return { ok: true, detail: "native value" };
        }

        if (el.isContentEditable) {
          el.focus();
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(el);
          selection?.removeAllRanges();
          selection?.addRange(range);
          const inserted = next
            ? document.execCommand("insertText", false, next)
            : document.execCommand("delete");
          if (!inserted) {
            el.textContent = next;
            el.dispatchEvent(new InputEvent("input", { bubbles: true, data: next, inputType: "insertText" }));
          }
          fire(el, "change");
          leave(el);
          return { ok: true, detail: inserted ? "contenteditable insertText" : "contenteditable text" };
        }

        if (role === "switch" || role === "checkbox") {
          if ((el.getAttribute("aria-checked") === "true") !== on) click(el);
          return { ok: true, detail: "aria toggle" };
        }

        // Writing aria-valuenow would only change what the harness reads back, not the app's state.
        if (role === "slider") return { ok: false, detail: "aria slider is set with the keyboard" };

        if (kind === "checkbox-group") {
          const wanted = next
            .split(/[,|]/)
            .map((part) => key(part))
            .filter(Boolean);
          const boxes = Array.from(el.querySelectorAll('[role="checkbox"], input[type="checkbox"]'));
          const unknown = wanted.filter((w) => !boxes.some((box) => key(nameOf(box)) === w));
          if (unknown.length) return { ok: false, detail: `no checkbox named ${unknown.join(", ")}` };
          for (const box of boxes) {
            const should = wanted.includes(key(nameOf(box)));
            const checked =
              box.getAttribute("aria-checked") === "true" || (box instanceof HTMLInputElement && box.checked);
            if (should !== checked) click(box);
          }
          return { ok: true, detail: "checkbox-group" };
        }

        if (kind === "radio-group" || kind === "rating" || kind === "linear-scale") {
          if (!next) return { ok: false, detail: "cannot clear a radio group" };
          const scope = el.getRootNode() as ParentNode;
          const radios = group
            ? Array.from(scope.querySelectorAll(`input[type="radio"][name="${CSS.escape(group)}"]`))
            : Array.from(el.querySelectorAll('[role="radio"], input[type="radio"]'));
          const option = pick(radios, next);
          if (!option) return { ok: false, detail: "radio option missing" };
          click(option);
          return { ok: true, detail: "radio click", picked: nameOf(option) };
        }

        if (role === "listbox" || role === "combobox") {
          if (!next) return { ok: false, detail: "cannot clear a choice" };
          const toggles = role === "combobox" || el.hasAttribute("aria-expanded");
          if (toggles && el.getAttribute("aria-expanded") !== "true") {
            click(el);
            await sleep(120);
          }
          const owned = ownedOptions(el);
          const option = pick(owned.length ? owned : visibleOptions(), next);
          if (!option) {
            el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            return { ok: false, detail: "listbox option missing" };
          }
          click(option);
          return { ok: true, detail: "listbox option", picked: nameOf(option) };
        }

        if (kind === "date-picker") {
          const iso = next.match(/^(\d{4})-(\d{2})-(\d{2})$/);
          if (!iso) return { ok: false, detail: "date-picker needs YYYY-MM-DD" };
          click(el);
          await sleep(150);
          const date = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
          const month = date.toLocaleString("en", { month: "long" });
          const day = String(Number(iso[3]));
          const spoken = [`${month} ${day}, ${iso[1]}`, `${day} ${month} ${iso[1]}`].map((text) => {
            const escaped = text.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
            return new RegExp(`(^|\\D)${escaped}(\\D|$)`, "i");
          });
          const cell =
            Array.from(document.querySelectorAll(`[data-day="${next}"], [data-date="${next}"]`)).find(
              (node) => node !== el,
            ) ??
            Array.from(document.querySelectorAll('[role="gridcell"], [role="button"], button, td')).find(
              (node) => node !== el && spoken.some((re) => re.test(node.getAttribute("aria-label") ?? "")),
            );
          if (!cell) return { ok: false, detail: "date cell missing" };
          click(cell);
          return { ok: true, detail: "date-picker cell" };
        }

        return { ok: false, detail: `unsupported native kind=${kind}` };
      },
      {
        selector: field.selector ?? "",
        label: field.label,
        kind: field.kind,
        value,
        group: field.group ?? "",
      },
    )
    .catch((err): NativeOutcome => ({ ok: false, detail: errText(err) }));
  return {
    name: "native_setter",
    ok: Boolean(outcome.ok),
    detail: String(outcome.detail),
    ...(outcome.picked ? { picked: outcome.picked } : {}),
  };
}

async function setPlaywright(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  const name = "playwright";
  try {
    const root = frameRoot(page, field);
    const loc = await resolveLocator(page, field);
    if ((await loc.count()) === 0) return { name, ok: false, detail: "locator miss" };
    const type = await loc.getAttribute("type").catch(() => null);
    if (field.kind === "file-upload" || type === "file") {
      return { name, ok: false, detail: "file upload needs paths via upload action" };
    }
    if (field.kind === "select") {
      if (!value) {
        await loc.selectOption({ value: "" }, { timeout: 2000 });
        return { name, ok: true, detail: "selectOption cleared" };
      }
      const labels = await loc
        .locator("option")
        .evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).label.replace(/\s+/g, " ").trim()));
      const picked = pickOption(labels, value);
      if (!picked) return { name, ok: false, detail: "option missing" };
      await loc.selectOption({ label: picked }, { timeout: 2000 });
      return { name, ok: true, detail: "selectOption", picked };
    }
    if (field.kind === "checkbox" || field.kind === "toggle" || type === "checkbox") {
      const on = /^(true|yes|1|on|checked)$/i.test(value);
      await loc.setChecked(on, { force: true, timeout: 2000 });
      return { name, ok: true, detail: on ? "check" : "uncheck" };
    }
    if (field.kind === "checkbox-group") {
      const wanted = new Set(splitList(value));
      const options = field.options ?? [];
      const unknown = [...wanted].filter((w) => !options.some((option) => normKey(option) === w));
      if (unknown.length) return { name, ok: false, detail: `no checkbox named ${unknown.join(", ")}` };
      for (const option of options) {
        const box = loc.getByRole("checkbox", { name: option, exact: true }).first();
        if ((await box.count()) === 0) return { name, ok: false, detail: `checkbox ${option} not found` };
        await box.setChecked(wanted.has(normKey(option)), { force: true, timeout: 2000 });
      }
      return { name, ok: true, detail: "setChecked group" };
    }
    if (field.kind === "radio-group" || field.kind === "rating" || field.kind === "linear-scale") {
      if (!value) return { name, ok: false, detail: "cannot clear a radio group" };
      const radio = await radioOption(root, loc, field, value);
      if (!radio) return { name, ok: false, detail: "radio option missing" };
      await radio.check({ force: true, timeout: 2000 });
      return { name, ok: true, detail: "radio check", picked: value };
    }
    if (field.kind === "custom-combobox") {
      const editable = await loc
        .evaluate((node) => node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)
        .catch(() => false);
      const expanded = (await loc.getAttribute("aria-expanded").catch(() => null)) === "true";
      if (editable || !expanded) await loc.click({ timeout: 2000 });
      if (editable) await loc.fill(value, { timeout: 2000 });
      await page.waitForTimeout(150);
      const picked = pickOption(await visibleOptionNames(root), value);
      if (picked && (await clickOption(root, picked))) {
        return { name, ok: true, detail: `chose option ${picked}`, picked };
      }
      if (editable) {
        // Tab commits or drops the filter text; leaving it typed would read back as a fake value.
        await loc.press("Tab", { timeout: 1000 }).catch(() => {});
        return { name, ok: true, detail: "typed, no matching option" };
      }
      return { name, ok: false, detail: "combobox option missing" };
    }
    if (field.kind === "slider") return { name, ok: false, detail: "slider is set natively or with the keyboard" };
    if (field.kind === "date-picker" || field.kind === "split-date") {
      return { name, ok: false, detail: `${field.kind} cannot be filled` };
    }
    if (field.kind === "otp") {
      const digits = loc.locator("input[maxlength='1'], input[data-otp]");
      const count = await digits.count();
      if (!value || count < value.length) return { name, ok: false, detail: `otp inputs=${count}` };
      for (let i = 0; i < value.length; i += 1) await digits.nth(i).fill(value[i]!);
      return { name, ok: true, detail: "otp digits" };
    }
    await loc.click({ timeout: 2000 }).catch(() => {});
    await loc.fill(value, { timeout: 3000 });
    return { name, ok: true, detail: "fill" };
  } catch (err) {
    return { name, ok: false, detail: errText(err) };
  }
}

async function focusIsInside(page: Page, selector: string): Promise<boolean> {
  if (!selector) return false;
  return page
    .evaluate((path) => {
      let active: Element | null = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      let scope: ParentNode = document;
      let target: Element | null = null;
      for (const part of path.split(" >> ")) {
        try {
          target = scope.querySelector(part);
        } catch {
          return false;
        }
        if (!target) return false;
        scope = target.shadowRoot ?? target;
      }
      return Boolean(active && target && (active === target || target.contains(active)));
    }, selector)
    .catch(() => false);
}

/** Arrow keys one step at a time, re-reading the value; stops when keys do nothing or overshoot. */
async function slideWithKeys(page: Page, loc: Locator, value: string): Promise<StrategyAttempt> {
  const name = "keyboard";
  const target = numberReading(value);
  if (target === undefined) return { name, ok: false, detail: "slider needs a number" };
  const read = () =>
    loc.evaluate((node) => {
      const el = node as HTMLElement;
      const attr = (key: string, fallback: number) => {
        const raw = el.getAttribute(key);
        return raw !== null && raw.trim() !== "" && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
      };
      if (el instanceof HTMLInputElement) {
        return { now: Number(el.value), min: Number(el.min || 0), max: Number(el.max || 100) };
      }
      return { now: attr("aria-valuenow", Number.NaN), min: attr("aria-valuemin", 0), max: attr("aria-valuemax", 100) };
    });
  let state = await read();
  if (target < state.min || target > state.max) {
    return { name, ok: false, detail: `${target} is outside ${state.min}-${state.max}` };
  }
  if (!Number.isFinite(state.now)) {
    await page.keyboard.press("Home");
    state = await read();
    if (!Number.isFinite(state.now)) return { name, ok: false, detail: "slider reports no value" };
  }
  let presses = 0;
  while (presses < 200 && state.now !== target) {
    const key = state.now < target ? "ArrowRight" : "ArrowLeft";
    await page.keyboard.press(key);
    presses += 1;
    const after = await read();
    if (after.now === state.now) return { name, ok: false, detail: `slider ignored ${key}` };
    const overshot = key === "ArrowRight" ? after.now > target : after.now < target;
    state = after;
    if (overshot) break;
  }
  return { name, ok: true, detail: `pressed arrows x${presses}` };
}

async function setKeyboard(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  const name = "keyboard";
  if (field.frameUrl) return { name, ok: false, detail: "field is in a child frame" };
  if (!TYPED_KINDS.has(field.kind) && field.kind !== "slider" && field.kind !== "otp") {
    return { name, ok: false, detail: `typing does not apply to ${field.kind}` };
  }
  try {
    const loc = await resolveLocator(page, field);
    if ((await loc.count()) === 0) return { name, ok: false, detail: "locator miss" };
    const focusTarget = field.kind === "otp" ? loc.locator("input").first() : loc;
    await focusTarget.focus({ timeout: 2000 });
    if (!(await focusIsInside(page, field.selector ?? ""))) {
      return { name, ok: false, detail: "refused: focused element is not the target" };
    }
    if (field.kind === "slider") return await slideWithKeys(page, loc, value);
    await page.keyboard.press("ControlOrMeta+A");
    if (value) await page.keyboard.type(value, { delay: 5 });
    else await page.keyboard.press("Delete");
    await page.keyboard.press("Tab").catch(() => {});
    return { name, ok: true, detail: "typed into focused target" };
  } catch (err) {
    return { name, ok: false, detail: errText(err) };
  }
}

async function setOpenChoose(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  const name = "open_choose";
  const dateKind = field.kind === "date" || field.kind === "date-picker";
  if (field.kind === "select") return { name, ok: false, detail: "native select uses selectOption" };
  if (!CHOICE_KINDS.has(field.kind) && field.kind !== "checkbox-group" && !dateKind) {
    return { name, ok: false, detail: `${field.kind} has no options to choose` };
  }
  try {
    const root = frameRoot(page, field);
    const loc = await resolveLocator(page, field);
    if (field.kind === "checkbox-group") {
      const wanted = new Set(splitList(value));
      for (const option of field.options ?? []) {
        const box = loc.getByRole("checkbox", { name: option, exact: true }).first();
        if ((await box.count()) === 0) continue;
        if ((await box.isChecked()) !== wanted.has(normKey(option))) await box.click({ timeout: 2000 });
      }
      return { name, ok: true, detail: `toggled to ${value}` };
    }
    if (field.kind === "radio-group" || field.kind === "rating" || field.kind === "linear-scale") {
      const radio = value ? await radioOption(root, loc, field, value) : null;
      if (!radio) return { name, ok: false, detail: "radio option missing" };
      await radio.click({ timeout: 2000 });
      return { name, ok: true, detail: `chose radio ${value}`, picked: value };
    }
    const expanded = (await loc.getAttribute("aria-expanded").catch(() => null)) === "true";
    if ((await loc.count()) > 0 && !expanded) await loc.click({ timeout: 2000 });
    await page.waitForTimeout(200);
    if (dateKind) {
      const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!iso) return { name, ok: false, detail: "date needs YYYY-MM-DD" };
      const byData = root
        .locator(`[data-day="${value}"], [data-date="${value}"]`)
        .filter({ visible: true })
        .first();
      if ((await byData.count()) > 0) {
        await byData.click({ timeout: 2000 });
        return { name, ok: true, detail: "calendar data-day" };
      }
      const day = String(Number(iso[3]));
      const cell = root.getByRole("gridcell", { name: day, exact: true }).filter({ visible: true }).first();
      if ((await cell.count()) > 0) {
        await cell.click({ timeout: 2000 });
        return { name, ok: true, detail: `calendar day ${day}` };
      }
      return { name, ok: false, detail: "calendar day not found" };
    }
    const picked = pickOption(await visibleOptionNames(root), value);
    if (!picked || !(await clickOption(root, picked))) return { name, ok: false, detail: "option not found" };
    return { name, ok: true, detail: `chose option ${picked}`, picked };
  } catch (err) {
    return { name, ok: false, detail: errText(err) };
  }
}

async function setCoordinate(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  const name = "coordinate";
  if (field.frameUrl) return { name, ok: false, detail: "field is in a child frame" };
  try {
    const loc = await resolveLocator(page, field);
    if ((await loc.count()) === 0) return { name, ok: false, detail: "no box" };
    await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    const box = await loc.boundingBox();
    if (!box) return { name, ok: false, detail: "no bounding box" };
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (field.kind === "checkbox" || field.kind === "toggle") {
      if (valuesMatch(field.kind, field.value, value)) return { name, ok: true, detail: "already in that state" };
      await page.mouse.click(x, y);
      return { name, ok: true, detail: "clicked center" };
    }
    if (CHOICE_KINDS.has(field.kind)) {
      if (!value) return { name, ok: false, detail: "cannot clear a choice" };
      await page.mouse.click(x, y);
      await page.waitForTimeout(150);
      const option = page.getByText(value, { exact: true }).filter({ visible: true }).first();
      const optionBox = (await option.count()) > 0 ? await option.boundingBox() : null;
      if (!optionBox) return { name, ok: false, detail: "option text not visible" };
      await page.mouse.click(optionBox.x + optionBox.width / 2, optionBox.y + optionBox.height / 2);
      return { name, ok: true, detail: "clicked option text", picked: value };
    }
    if (!TYPED_KINDS.has(field.kind)) return { name, ok: false, detail: `cannot type into ${field.kind}` };
    await page.mouse.click(x, y);
    await page.keyboard.press("ControlOrMeta+A");
    if (value) await page.keyboard.type(value, { delay: 5 });
    else await page.keyboard.press("Delete");
    return { name, ok: true, detail: "click+type last resort" };
  } catch (err) {
    return { name, ok: false, detail: errText(err) };
  }
}

function findField(model: FormModel, refOrLabel: string): FieldModel | undefined {
  const raw = refOrLabel.trim();
  const key = normKey(raw.replace(/^@/, ""));
  if (!key) return undefined;
  const byRef = model.fields.find((f) => f.ref && normKey(f.ref.replace(/^@/, "")) === key);
  if (byRef) return byRef;
  const byId = model.fields.find((f) => f.id === raw);
  if (byId) return byId;
  const exact = model.fields.filter((f) => normKey(f.label) === key);
  if (exact.length) return exact.find((f) => !f.disabled) ?? exact[0];
  const distance = (label: string) =>
    Math.abs(tokensOf(label).length - tokensOf(raw).length) * 100 +
    Math.abs(normKey(label).length - key.length);
  return model.fields
    .filter((f) => fuzzyMatch(f.label, raw))
    .sort((a, b) => distance(a.label) - distance(b.label))[0];
}

function collateralChanges(
  before: FormModel,
  after: FormModel,
  target: FieldModel,
  skip: Set<string>,
): RawChange[] {
  const beforeIds = new Set(before.fields.map((f) => f.id));
  const fresh = after.fields.filter((f) => !beforeIds.has(f.id));
  const changes: RawChange[] = [];
  for (const was of before.fields) {
    if (skip.has(was.id) || was.readonly || was.disabled) continue;
    // Parts of the same widget move together: a group and its own boxes, or one native radio set.
    const sameWidget =
      target.group !== undefined &&
      was.group === target.group &&
      (target.kind !== "checkbox" || was.kind === "checkbox-group");
    if (sameWidget) continue;
    let now = after.fields.find((f) => f.id === was.id);
    if (!now) {
      const twins = fresh.filter((f) => f.kind === was.kind && normKey(f.label) === normKey(was.label));
      if (twins.length !== 1) continue;
      now = twins[0]!;
    }
    if (skip.has(now.id) || normKey(now.value) === normKey(was.value)) continue;
    changes.push({ id: now.id, label: now.label, kind: now.kind, from: was.value, to: now.value });
  }
  return changes;
}

/** Put each changed field back, then read it again; restored is only true when the readback agrees. */
async function restoreCollateral(page: Page, changes: RawChange[]): Promise<CollateralChange[]> {
  const out: CollateralChange[] = [];
  for (const change of changes) {
    let restored = false;
    const victim = (await buildFormModel(page)).fields.find((f) => f.id === change.id);
    if (victim && (change.from || !UNCLEARABLE_KINDS.has(victim.kind))) {
      const native = victim.frameUrl ? undefined : await setNativeValue(page, victim, change.from);
      if (!native?.ok) await setPlaywright(page, victim, change.from);
      await page.waitForTimeout(60);
      const now = (await buildFormModel(page)).fields.find((f) => f.id === change.id);
      restored =
        now !== undefined &&
        (normKey(now.value) === normKey(change.from) ||
          (change.from !== "" && valuesMatch(now.kind, now.value, change.from)));
    }
    out.push({
      id: change.id,
      label: change.label,
      from: shown(change.kind, change.from),
      to: shown(change.kind, change.to),
      restored,
    });
  }
  return out;
}

export async function setField(
  page: Page,
  request: { ref?: string; label?: string; value: string; refs?: FormRef[] },
): Promise<SetFieldResult> {
  const targetKey = request.ref || request.label || "";
  if (!targetKey) {
    return {
      ok: false,
      label: "",
      finalValue: "",
      attempts: [],
      reason: "set_field requires ref or label",
    };
  }
  const withRefs = (model: FormModel) =>
    request.refs?.length ? attachRefsToModel(model, request.refs) : model;
  let latest = withRefs(await buildFormModel(page));
  let field =
    findField(latest, targetKey) ??
    (request.ref && request.label && request.label !== request.ref
      ? findField(latest, request.label)
      : undefined);
  if (!field) {
    return {
      ok: false,
      label: targetKey,
      finalValue: "",
      attempts: [],
      reason: `field not found for ${targetKey}`,
    };
  }
  for (let i = 0; i < 10 && field.disabled; i += 1) {
    await page.waitForTimeout(100);
    latest = await buildFormModel(page);
    const id: string = field.id;
    field = latest.fields.find((f) => f.id === id) ?? field;
  }

  const target: FieldModel = field;
  const before = latest;
  const initialIds = new Set(before.fields.map((f) => f.id));
  let trackedId = target.id;
  /** The target by id, or its one re-mounted twin when the app replaced the element. */
  const locate = (model: FormModel): FieldModel | undefined => {
    const same = model.fields.find((f) => f.id === trackedId);
    if (same) return same;
    const twins = model.fields.filter(
      (f) => !initialIds.has(f.id) && f.kind === target.kind && normKey(f.label) === normKey(target.label),
    );
    if (twins.length !== 1) return undefined;
    trackedId = twins[0]!.id;
    return twins[0];
  };

  const expected = normalizeValue(target.kind, request.value, target.options);
  const attempts: StrategyAttempt[] = [];
  const collateral: CollateralChange[] = [];
  const annotate = (detail: string, failed: boolean) => {
    const last = attempts[attempts.length - 1];
    if (!last) return;
    attempts[attempts.length - 1] = {
      ...last,
      ok: failed ? false : last.ok,
      detail: `${last.detail}; ${detail}`,
    };
  };
  const result = (
    ok: boolean,
    current: FieldModel | undefined,
    want: string,
    reason?: string,
  ): SetFieldResult => ({
    ok,
    label: target.label,
    kind: target.kind,
    id: target.id,
    expected: shown(target.kind, want),
    finalValue: shown(target.kind, current?.value ?? ""),
    attempts,
    ...(collateral.length ? { collateral } : {}),
    ...(reason ? { reason } : {}),
  });
  const describe = (changes: CollateralChange[]) =>
    changes.map((c) => `${c.label} from ${JSON.stringify(c.from)} to ${JSON.stringify(c.to)}`).join(", ");

  const strategies = target.frameUrl
    ? [setPlaywright, setOpenChoose]
    : [setNativeValue, setPlaywright, setKeyboard, setOpenChoose, setCoordinate];

  for (const strategy of strategies) {
    const live = locate(latest) ?? target;
    const attempt = await strategy(page, live, expected);
    attempts.push(attempt);
    const want = attempt.picked ?? expected;
    await page.waitForTimeout(80);
    latest = await buildFormModel(page);
    let current = locate(latest);
    let matched = attempt.ok && current !== undefined && valuesMatch(target.kind, current.value, want);
    if (matched) {
      await page.waitForTimeout(STICK_MS);
      latest = await buildFormModel(page);
      current = locate(latest);
      matched = current !== undefined && valuesMatch(target.kind, current.value, want);
      if (!matched) {
        annotate(`value did not stick (now ${JSON.stringify(shown(target.kind, current?.value ?? ""))})`, true);
      }
    } else if (attempt.ok) {
      annotate(
        `readback got ${JSON.stringify(shown(target.kind, current?.value ?? ""))} want ${JSON.stringify(shown(target.kind, want))}`,
        true,
      );
    }

    const moved = collateralChanges(before, latest, target, new Set([target.id, trackedId]));
    if (!moved.length) {
      if (matched) return result(true, current, want);
      continue;
    }
    const restored = await restoreCollateral(page, moved);
    for (const entry of restored) {
      const index = collateral.findIndex((c) => c.id === entry.id);
      if (index >= 0) collateral[index] = entry;
      else collateral.push(entry);
    }
    latest = await buildFormModel(page);
    current = locate(latest);
    const stillMatched = matched && current !== undefined && valuesMatch(target.kind, current.value, want);
    const lost = restored.filter((c) => !c.restored);
    annotate(
      `also changed ${restored.map((c) => `${c.label} (${c.restored ? "restored" : "not restored"})`).join(", ")}`,
      !stillMatched,
    );
    if (lost.length) {
      // More strategies would only stack more side effects on a change that cannot be undone.
      return result(
        false,
        current,
        want,
        stillMatched
          ? `"${target.label}" is set, but it also changed ${describe(lost)} and that could not be undone`
          : `setting "${target.label}" changed ${describe(lost)} and that could not be undone`,
      );
    }
    if (stillMatched) return result(true, current, want);
  }

  return result(
    false,
    locate(latest),
    expected,
    `could not set "${target.label}" to ${JSON.stringify(shown(target.kind, expected))}: ${attempts
      .map((a) => `${a.name}=${a.detail}`)
      .join(" | ")}`,
  );
}

export async function fillForm(
  page: Page,
  mapping: Record<string, string>,
  options: { refs?: FormRef[] } = {},
): Promise<FillFormResult> {
  const results: SetFieldResult[] = [];
  for (const [key, value] of Object.entries(mapping)) {
    results.push(
      await setField(page, {
        ...(key.startsWith("@") ? { ref: key } : { label: key }),
        value,
        ...(options.refs ? { refs: options.refs } : {}),
      }),
    );
  }
  // A later field can undo an earlier one after that one's own check passed.
  const finalModel = await buildFormModel(page);
  const checked = results.map((row) => {
    if (!row.ok || !row.id || row.expected === undefined || row.kind === "password") return row;
    const field =
      finalModel.fields.find((f) => f.id === row.id) ??
      (() => {
        const twins = finalModel.fields.filter((f) => f.kind === row.kind && normKey(f.label) === normKey(row.label));
        return twins.length === 1 ? twins[0] : undefined;
      })();
    if (!field || valuesMatch(field.kind, field.value, row.expected)) return row;
    return {
      ...row,
      ok: false,
      finalValue: field.value,
      reason: `"${row.label}" changed after it was set: now ${JSON.stringify(field.value)}, want ${JSON.stringify(row.expected)}`,
    };
  });
  return { ok: checked.every((r) => r.ok), results: checked, finalModel };
}

export function submitMismatch(model: FormModel, intent: Record<string, string>): SubmitMismatch[] {
  const mismatches: SubmitMismatch[] = [];
  for (const [key, expected] of Object.entries(intent)) {
    const field = findField(model, key);
    if (!field) {
      mismatches.push({ label: key, expected, actual: "", missing: true });
      continue;
    }
    const want = normalizeValue(field.kind, expected, field.options);
    if (!valuesMatch(field.kind, field.value, want)) {
      mismatches.push({
        label: field.label,
        expected: shown(field.kind, expected),
        actual: shown(field.kind, field.value),
      });
    }
  }
  return mismatches;
}

export function looksLikeSubmitName(name: string): boolean {
  return /\b(submit|send|purchase|buy|pay|post|publish|donate|register|sign ?up|create (?:an )?account|check ?out|book now|order now|place (?:your |my |the )?order|(?:confirm|complete) (?:your |my |the )?(?:order|purchase|payment|booking)|(?:proceed|continue) to (?:checkout|payment))\b/i.test(
    name,
  );
}
