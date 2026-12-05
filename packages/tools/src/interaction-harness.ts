/**
 * Site-agnostic form interaction harness.
 * Detects fields by DOM + ARIA patterns (never by hostname) and fills via
 * ordered strategies with readback verification and collateral rollback.
 */

import type { Page } from "playwright";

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
  id: string;
  ref?: string;
  label: string;
  kind: FieldKind;
  value: string;
  options?: string[];
  required: boolean;
  disabled: boolean;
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
}

export interface SetFieldResult {
  ok: boolean;
  label: string;
  kind?: FieldKind;
  finalValue: string;
  attempts: StrategyAttempt[];
  reason?: string;
}

export interface FillFormResult {
  ok: boolean;
  results: SetFieldResult[];
  finalModel: FormModel;
}

type ValueMap = Record<string, string>;

function normKey(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

function fuzzyMatch(a: string, b: string): boolean {
  const left = normKey(a);
  const right = normKey(b);
  if (!left || !right) return false;
  if (left === right) return true;
  // Token containment (avoids Language↔Age via substring "age").
  const leftTokens = left.split(/[^a-z0-9]+/).filter(Boolean);
  const rightTokens = right.split(/[^a-z0-9]+/).filter(Boolean);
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
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const dmy = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (dmy) {
      return `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
    }
    const named = Date.parse(text);
    if (!Number.isNaN(named)) {
      const d = new Date(named);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    }
    return text;
  }

  if (kind === "time") {
    const m12 = text.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (m12) {
      let hour = Number(m12[1]);
      const minute = m12[2]!;
      const ampm = m12[3]!.toUpperCase();
      if (ampm === "PM" && hour < 12) hour += 12;
      if (ampm === "AM" && hour === 12) hour = 0;
      return `${String(hour).padStart(2, "0")}:${minute}`;
    }
    const m24 = text.match(/^(\d{1,2}):(\d{2})$/);
    if (m24) return `${m24[1]!.padStart(2, "0")}:${m24[2]}`;
    return text;
  }

  if (kind === "datetime") {
    const parts = text.split(/\s+/);
    if (parts.length >= 2) {
      const date = normalizeValue("date", parts[0]!);
      const time = normalizeValue("time", parts.slice(1).join(" "));
      return `${date}T${time}`;
    }
    return text;
  }

  if (
    (kind === "select" ||
      kind === "custom-combobox" ||
      kind === "radio-group" ||
      kind === "rating" ||
      kind === "linear-scale") &&
    options?.length
  ) {
    const exact = options.find((opt) => normKey(opt) === normKey(text));
    if (exact) return exact;
    const fuzzy = options.find((opt) => fuzzyMatch(opt, text));
    if (fuzzy) return fuzzy;
  }

  if (kind === "checkbox-group") {
    return text
      .split(/[,|]/)
      .map((part) => part.trim())
      .filter(Boolean)
      .join(", ");
  }

  return text;
}

export function valuesMatch(kind: FieldKind, actual: string, expected: string): boolean {
  const want = normalizeValue(kind, expected);
  const got = String(actual ?? "").trim();
  if (kind === "checkbox" || kind === "toggle") {
    const on = /^(true|yes|1|on|checked)$/i.test(got) || got === "true";
    const wantOn = /^(true|yes|1|on|checked)$/i.test(want);
    const wantOff = /^(false|no|0|off|unchecked)?$/i.test(want) || want === "";
    if (wantOn) return on;
    if (wantOff) return !on;
  }
  if (kind === "checkbox-group") {
    const wantSet = new Set(
      want
        .split(",")
        .map((s) => normKey(s))
        .filter(Boolean),
    );
    const gotSet = new Set(
      got
        .split(",")
        .map((s) => normKey(s))
        .filter(Boolean),
    );
    if (wantSet.size !== gotSet.size) return false;
    for (const w of wantSet) if (!gotSet.has(w)) return false;
    return true;
  }
  if (kind === "date" || kind === "date-picker" || kind === "split-date") {
    return normalizeValue("date", got) === want || fuzzyMatch(got, want);
  }
  if (kind === "time") {
    return normalizeValue("time", got) === want || fuzzyMatch(got, want);
  }
  return normKey(got) === normKey(want) || fuzzyMatch(got, want);
}

function snapshotMap(model: FormModel): ValueMap {
  const map: ValueMap = {};
  for (const field of model.fields) map[field.id] = field.value;
  return map;
}

function collateralChanges(
  before: ValueMap,
  after: ValueMap,
  targetId: string,
): Array<{ id: string; from: string; to: string }> {
  const changes: Array<{ id: string; from: string; to: string }> = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (id === targetId) continue;
    const from = before[id] ?? "";
    const to = after[id] ?? "";
    if (from !== to) changes.push({ id, from, to });
  }
  return changes;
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
      inViewport?: boolean;
      group?: string;
      selector?: string;
    };
    const fields: Row[] = [];
    const seen = new WeakSet<Element>();

    const visible = (el: Element): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.getAttribute("aria-hidden") === "true") return false;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0;
    };

    const labelFor = (el: Element): string => {
      if (el instanceof HTMLElement) {
        const labelled = el.getAttribute("aria-labelledby");
        if (labelled) {
          const parts = labelled
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent?.trim() || "")
            .filter(Boolean);
          if (parts.length) return parts.join(" ");
        }
        const aria = el.getAttribute("aria-label");
        if (aria?.trim()) return aria.trim();
      }
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      ) {
        if (el.id) {
          const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (lab?.textContent?.trim()) return lab.textContent.trim();
        }
        const wrap = el.closest("label");
        if (wrap?.textContent?.trim()) return wrap.textContent.trim();
      }
      const item = el.closest(
        '[role="listitem"], .Qr7Oae, .item, .field, .form-field, fieldset, [data-field], section',
      );
      const heading = item?.querySelector(
        'h1,h2,h3,h4,[role="heading"],legend,label,.question,.label',
      );
      if (heading?.textContent?.trim()) return heading.textContent.trim();
      const prev = el.previousElementSibling;
      if (prev && /^(H[1-6]|LABEL|P|SPAN|DIV)$/i.test(prev.tagName) && prev.textContent?.trim()) {
        return prev.textContent.trim();
      }
      if (el instanceof HTMLElement && el.getAttribute("name")) return el.getAttribute("name")!;
      if (el instanceof HTMLElement && el.getAttribute("placeholder"))
        return el.getAttribute("placeholder")!;
      return "unlabeled";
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
      const fieldset = el.closest("fieldset");
      if (fieldset instanceof HTMLFieldSetElement && fieldset.disabled) return true;
      return false;
    };

    const cssPath = (el: Element): string => {
      if (el.id) return `#${CSS.escape(el.id)}`;
      const parts: string[] = [];
      let node: Element | null = el;
      for (let depth = 0; node && depth < 5; depth += 1) {
        let part = node.tagName.toLowerCase();
        const name = node.getAttribute("name");
        const role = node.getAttribute("role");
        const aria = node.getAttribute("aria-label");
        if (name) part += `[name="${CSS.escape(name)}"]`;
        else if (aria) part += `[aria-label="${CSS.escape(aria)}"]`;
        else if (role) part += `[role="${CSS.escape(role)}"]`;
        parts.unshift(part);
        node = node.parentElement;
      }
      return parts.join(" > ");
    };

    const push = (partial: {
      label: string;
      kind: string;
      value: string;
      options?: string[];
      required: boolean;
      disabled: boolean;
      group?: string;
      el: Element;
    }) => {
      const rect = partial.el.getBoundingClientRect();
      const inViewport =
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < window.innerHeight &&
        rect.left < window.innerWidth;
      fields.push({
        id: `f${fields.length + 1}`,
        label: partial.label.replace(/\s+/g, " ").trim(),
        kind: partial.kind,
        value: partial.value,
        ...(partial.options ? { options: partial.options } : {}),
        required: partial.required,
        disabled: partial.disabled,
        inViewport,
        ...(partial.group ? { group: partial.group } : {}),
        selector: cssPath(partial.el),
      });
    };

    const roots: Array<Document | ShadowRoot> = [document];
    const walkShadow = (root: Document | ShadowRoot) => {
      for (const node of Array.from(root.querySelectorAll("*"))) {
        if (node instanceof HTMLElement && node.shadowRoot) {
          roots.push(node.shadowRoot);
          walkShadow(node.shadowRoot);
        }
      }
    };
    walkShadow(document);

    // OTP groups first so digit inputs are not emitted as separate text fields.
    for (const root of roots) {
      for (const wrap of Array.from(root.querySelectorAll(".otp, [data-otp-group], [aria-label='OTP'], [aria-label='Security code']"))) {
        if (!(wrap instanceof HTMLElement) || seen.has(wrap)) continue;
        const digits = Array.from(
          wrap.querySelectorAll("input[maxlength='1'], input[data-otp]"),
        ).filter((el): el is HTMLInputElement => el instanceof HTMLInputElement);
        if (digits.length < 4) continue;
        for (const d of digits) seen.add(d);
        seen.add(wrap);
        push({
          label: labelFor(wrap) || wrap.getAttribute("aria-label") || "OTP",
          kind: "otp",
          value: digits.map((d) => d.value).join(""),
          required: digits.some((d) => d.required),
          disabled: digits.every((d) => d.disabled),
          el: wrap,
        });
      }
    }

    for (const root of roots) {
      for (const el of Array.from(root.querySelectorAll("input, textarea, select"))) {
        if (!(el instanceof HTMLElement) || seen.has(el)) continue;
        if (el instanceof HTMLInputElement) {
          const type = (el.type || "text").toLowerCase();
          if (["hidden", "submit", "button", "image", "reset"].includes(type)) continue;
          if (type === "radio") continue;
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

        if (el instanceof HTMLTextAreaElement) {
          push({ label, kind: "textarea", value: el.value, required, disabled, el });
          continue;
        }
        if (el instanceof HTMLSelectElement) {
          const options = Array.from(el.options)
            .map((o) => (o.label || o.text || o.value).trim())
            .filter(Boolean);
          const value = el.selectedOptions[0]
            ? (el.selectedOptions[0].label || el.selectedOptions[0].text || el.value).trim()
            : el.value;
          push({ label, kind: "select", value, options, required, disabled, el });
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
          value: (el.textContent || "").trim(),
          required: el.getAttribute("aria-required") === "true",
          disabled: realDisabled(el),
          el,
        });
      }

      for (const el of Array.from(root.querySelectorAll('[role="combobox"], [role="listbox"]'))) {
        if (!(el instanceof HTMLElement) || seen.has(el) || !visible(el)) continue;
        seen.add(el);
        const options = Array.from(document.querySelectorAll('[role="option"]'))
          .map((o) =>
            (o.getAttribute("aria-label") || o.textContent || "").replace(/\s+/g, " ").trim(),
          )
          .filter(Boolean);
        const selected = (
          el.textContent ||
          el.getAttribute("aria-valuetext") ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
        push({
          label: labelFor(el),
          kind: "custom-combobox",
          value: selected,
          options: options.length ? Array.from(new Set(options)) : undefined,
          required: el.getAttribute("aria-required") === "true",
          disabled: realDisabled(el),
          el,
        });
      }

      for (const group of Array.from(root.querySelectorAll('[role="radiogroup"]'))) {
        if (!(group instanceof HTMLElement) || seen.has(group) || !visible(group)) continue;
        seen.add(group);
        const radios = Array.from(group.querySelectorAll('[role="radio"]'));
        for (const r of radios) seen.add(r);
        const options = radios
          .map((r) =>
            (r.getAttribute("aria-label") || r.textContent || "").replace(/\s+/g, " ").trim(),
          )
          .filter(Boolean);
        const selectedEl = radios.find((r) => r.getAttribute("aria-checked") === "true");
        const selected = (
          selectedEl?.getAttribute("aria-label") ||
          selectedEl?.textContent ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
        const label = group.getAttribute("aria-label") || labelFor(group);
        const kind =
          /rating|star/i.test(label)
            ? "rating"
            : options.length && options.every((o) => /^\d+$/.test(o))
              ? "linear-scale"
              : "radio-group";
        push({
          label,
          kind,
          value: selected,
          options,
          required: group.getAttribute("aria-required") === "true",
          disabled: realDisabled(group),
          el: group,
        });
      }
    }

    const nativeRadioNames = new Set<string>();
    for (const el of Array.from(document.querySelectorAll('input[type="radio"]'))) {
      if (!(el instanceof HTMLInputElement) || !el.name || seen.has(el) || !visible(el)) continue;
      nativeRadioNames.add(el.name);
    }
    for (const name of nativeRadioNames) {
      const radios = Array.from(
        document.querySelectorAll(`input[type="radio"][name="${CSS.escape(name)}"]`),
      ).filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && visible(el));
      if (!radios.length) continue;
      for (const r of radios) seen.add(r);
      const options = radios.map((r) => r.value || labelFor(r)).filter(Boolean);
      const selected = radios.find((r) => r.checked);
      const fieldset = radios[0]!.closest("fieldset");
      const legend = fieldset?.querySelector("legend")?.textContent?.trim();
      const groupAria = fieldset?.getAttribute("aria-label")?.trim();
      push({
        label: legend || groupAria || labelFor(radios[0]!) || name,
        kind: "radio-group",
        value: selected ? selected.value || labelFor(selected) : "",
        options,
        required: radios.some((r) => r.required),
        disabled: radios.every((r) => r.disabled),
        el: fieldset || radios[0]!,
        group: name,
      });
    }

    for (const el of Array.from(document.querySelectorAll('[role="switch"]'))) {
      if (!(el instanceof HTMLElement) || seen.has(el) || !visible(el)) continue;
      seen.add(el);
      push({
        label: labelFor(el),
        kind: "toggle",
        value: el.getAttribute("aria-checked") === "true" ? "true" : "false",
        required: el.getAttribute("aria-required") === "true",
        disabled: realDisabled(el),
        el,
      });
    }

    for (const el of Array.from(document.querySelectorAll('[role="slider"]'))) {
      if (!(el instanceof HTMLElement) || seen.has(el) || !visible(el)) continue;
      seen.add(el);
      push({
        label: labelFor(el),
        kind: "slider",
        value: el.getAttribute("aria-valuenow") || el.getAttribute("aria-valuetext") || "",
        required: false,
        disabled: realDisabled(el),
        el,
      });
    }

    for (const group of Array.from(document.querySelectorAll('[role="group"][aria-label], fieldset'))) {
      if (!(group instanceof HTMLElement) || seen.has(group)) continue;
      const boxes = Array.from(group.querySelectorAll('[role="checkbox"], input[type="checkbox"]')).filter(
        (n) => n instanceof HTMLElement && visible(n),
      );
      if (boxes.length < 2) continue;
      for (const b of boxes) seen.add(b);
      const options = boxes
        .map((b) =>
          (
            b.getAttribute("aria-label") ||
            (b instanceof HTMLInputElement ? b.value : "") ||
            b.textContent ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim(),
        )
        .filter(Boolean);
      const checked = boxes
        .filter(
          (b) =>
            b.getAttribute("aria-checked") === "true" ||
            (b instanceof HTMLInputElement && b.checked),
        )
        .map((b) =>
          (
            b.getAttribute("aria-label") ||
            (b instanceof HTMLInputElement ? b.value : "") ||
            b.textContent ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim(),
        );
      push({
        label: group.getAttribute("aria-label") || labelFor(group),
        kind: "checkbox-group",
        value: checked.join(", "),
        options,
        required: group.getAttribute("aria-required") === "true",
        disabled: realDisabled(group),
        el: group,
      });
    }

    const otpCandidates = Array.from(
      document.querySelectorAll("input[maxlength='1'], input[data-otp], .otp input"),
    ).filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && visible(el));
    if (otpCandidates.length >= 4) {
      const parent =
        otpCandidates[0]!.closest("div, form, fieldset") || otpCandidates[0]!.parentElement;
      if (parent && !seen.has(parent)) {
        for (const c of otpCandidates) seen.add(c);
        seen.add(parent);
        push({
          label: labelFor(parent) || "OTP",
          kind: "otp",
          value: otpCandidates.map((c) => c.value).join(""),
          required: otpCandidates.some((c) => c.required),
          disabled: otpCandidates.every((c) => c.disabled),
          el: parent,
        });
      }
    }

    const day = document.querySelector(
      'input[aria-label*="day" i], input[name*="day" i], select[aria-label*="day" i]',
    );
    const month = document.querySelector(
      'input[aria-label*="month" i], input[name*="month" i], select[aria-label*="month" i]',
    );
    const year = document.querySelector(
      'input[aria-label*="year" i], input[name*="year" i], select[aria-label*="year" i]',
    );
    if (day && month && year && !seen.has(day)) {
      const wrap = day.closest("div, fieldset, .item") || day.parentElement!;
      seen.add(day);
      seen.add(month);
      seen.add(year);
      const d =
        day instanceof HTMLInputElement || day instanceof HTMLSelectElement ? day.value : "";
      const m =
        month instanceof HTMLInputElement || month instanceof HTMLSelectElement ? month.value : "";
      const y =
        year instanceof HTMLInputElement || year instanceof HTMLSelectElement ? year.value : "";
      const iso =
        y && m && d
          ? `${y.padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
          : [y, m, d].filter(Boolean).join("-");
      push({
        label: labelFor(wrap) || "Date",
        kind: "split-date",
        value: iso,
        required: false,
        disabled: realDisabled(day),
        el: wrap,
      });
    }

    for (const el of Array.from(
      document.querySelectorAll(
        'button[aria-label*="date" i], [role="button"][aria-haspopup="dialog"][aria-label*="date" i], .date-picker-trigger',
      ),
    )) {
      if (!(el instanceof HTMLElement) || seen.has(el) || !visible(el)) continue;
      seen.add(el);
      push({
        label: labelFor(el),
        kind: "date-picker",
        value: (el.getAttribute("data-value") || el.textContent || "").replace(/\s+/g, " ").trim(),
        required: el.getAttribute("aria-required") === "true",
        disabled: realDisabled(el),
        el,
      });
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
      const label = (
        el.getAttribute("aria-label") ||
        el.querySelector("h1,h2,h3,legend")?.textContent ||
        role
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
      regions.push({ id: `r${regions.length + 1}`, role, label });
    }

    return { fields, regions, url: location.href, title: document.title };
  });

  const iframeFields = await fieldsFromChildFrames(page);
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

async function fieldsFromChildFrames(page: Page): Promise<FieldModel[]> {
  const out: FieldModel[] = [];
  let frames = page.frames().filter((frame) => frame !== page.mainFrame());
  if (frames.length === 0) {
    await page.waitForTimeout(300);
    frames = page.frames().filter((frame) => frame !== page.mainFrame());
  }
  for (const frame of frames) {
    await frame.waitForLoadState("domcontentloaded", { timeout: 1_500 }).catch(() => {});
    const rows = await frame
      .evaluate(() => {
        const fields: Array<{
          label: string;
          kind: string;
          value: string;
          required: boolean;
          disabled: boolean;
          selector: string;
        }> = [];
        for (const el of Array.from(document.querySelectorAll("input, textarea, select"))) {
          if (el instanceof HTMLInputElement) {
            const type = (el.type || "text").toLowerCase();
            if (["hidden", "submit", "button", "image", "reset", "radio"].includes(type)) continue;
          }
          const labelEl =
            (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null) ||
            el.closest("label");
          const label = (labelEl?.textContent || el.getAttribute("aria-label") || "unlabeled")
            .replace(/\s+/g, " ")
            .trim();
          const kind =
            el instanceof HTMLTextAreaElement
              ? "textarea"
              : el instanceof HTMLSelectElement
                ? "select"
                : el instanceof HTMLInputElement && el.type === "email"
                  ? "email"
                  : "text";
          const value =
            el instanceof HTMLInputElement ||
            el instanceof HTMLTextAreaElement ||
            el instanceof HTMLSelectElement
              ? el.value
              : "";
          const required =
            (el instanceof HTMLInputElement ||
              el instanceof HTMLTextAreaElement ||
              el instanceof HTMLSelectElement) &&
            el.required;
          const disabled =
            (el instanceof HTMLInputElement ||
              el instanceof HTMLTextAreaElement ||
              el instanceof HTMLSelectElement) &&
            el.disabled;
          fields.push({
            label,
            kind,
            value,
            required,
            disabled,
            selector: el.id ? `#${CSS.escape(el.id)}` : el.tagName.toLowerCase(),
          });
        }
        return fields;
      })
      .catch(() => []);
    for (const row of rows) {
      out.push({
        id: `i${out.length + 1}`,
        label: row.label,
        kind: row.kind as FieldKind,
        value: row.value,
        required: row.required,
        disabled: row.disabled,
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
      `value=${JSON.stringify(field.value)}`,
    ];
    if (field.required) bits.push("required");
    if (field.disabled) bits.push("disabled");
    if (field.inViewport === false) bits.push("offscreen");
    if (field.frameUrl) bits.push("frame");
    if (field.options?.length) bits.push(`options=${field.options.slice(0, 8).join("|")}`);
    lines.push(`  ${bits.join(" ")}`);
  }
  return lines.join("\n");
}

export function attachRefsToModel(
  model: FormModel,
  refs: Array<{ ref: string; name: string; role: string }>,
): FormModel {
  return {
    ...model,
    fields: model.fields.map((field) => {
      const hit = refs.find((r) => fuzzyMatch(r.name, field.label));
      return hit ? { ...field, ref: hit.ref } : field;
    }),
  };
}

async function resolveLocator(page: Page, field: FieldModel) {
  const root = field.frameUrl
    ? (page.frames().find((frame) => frame.url() === field.frameUrl) ?? page)
    : page;
  if (field.selector) {
    const loc = root.locator(field.selector).first();
    if ((await loc.count()) > 0) return loc;
  }
  const byLabel = root.getByLabel(field.label, { exact: false }).first();
  if ((await byLabel.count()) > 0) return byLabel;
  return root.locator(`[aria-label="${field.label}"]`).first();
}

async function setNativeValue(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  const ok = await page.evaluate(
    ({ selector, label, kind, value: next }) => {
      const find = (): HTMLElement | null => {
        if (selector) {
          const hit = document.querySelector(selector);
          if (hit instanceof HTMLElement) return hit;
        }
        const labeled = Array.from(
          document.querySelectorAll(
            "input, textarea, select, [contenteditable='true'], [role='textbox'], [role='combobox'], [role='listbox'], [role='radiogroup'], [role='switch'], [role='slider'], [role='group']",
          ),
        ).find((el) => {
          const aria = el.getAttribute("aria-label") || "";
          const lab =
            (el.id &&
              document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent) ||
            el.closest("label")?.textContent ||
            el
              .closest('[role="listitem"], .item, fieldset')
              ?.querySelector('[role="heading"], h3, legend')?.textContent ||
            "";
          const name = (aria || lab || "").replace(/\s+/g, " ").trim().toLowerCase();
          const want = String(label || "").toLowerCase();
          return name.includes(want) || want.includes(name);
        });
        return labeled instanceof HTMLElement ? labeled : null;
      };
      const el = find();
      if (!el) return { ok: false, detail: "element not found" };
      const setValue = (node: HTMLInputElement | HTMLTextAreaElement, v: string) => {
        const proto =
          node instanceof HTMLTextAreaElement
            ? window.HTMLTextAreaElement.prototype
            : window.HTMLInputElement.prototype;
        const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
        if (descriptor?.set) descriptor.set.call(node, v);
        else node.value = v;
        node.dispatchEvent(new Event("input", { bubbles: true }));
        node.dispatchEvent(new Event("change", { bubbles: true }));
        node.dispatchEvent(new Event("blur", { bubbles: true }));
      };
      if (kind === "otp") {
        const root =
          el.closest(".otp, [data-otp-group], [aria-label='OTP'], [aria-label='Security code']") ||
          el;
        const inputs = Array.from(
          root.querySelectorAll("input[maxlength='1'], input[data-otp]"),
        ).filter((n): n is HTMLInputElement => n instanceof HTMLInputElement);
        if (inputs.length >= next.length && next.length > 0) {
          for (let i = 0; i < next.length; i += 1) setValue(inputs[i]!, next[i]!);
          return { ok: true, detail: "native otp" };
        }
        return { ok: false, detail: `otp inputs=${inputs.length} need=${next.length}` };
      }
      if (el instanceof HTMLSelectElement) {
        const wanted = next.toLowerCase();
        const option = Array.from(el.options).find((o) => {
          const t = (o.label || o.text || o.value).toLowerCase();
          return t === wanted || t.includes(wanted);
        });
        if (!option) return { ok: false, detail: "option missing" };
        el.value = option.value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, detail: "native select" };
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
          const on = /^(true|yes|1|on)$/i.test(next);
          if (el.checked !== on) el.click();
          el.checked = on;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return { ok: true, detail: "native check" };
        }
        if (kind === "split-date") {
          const iso = next.match(/^(\d{4})-(\d{2})-(\d{2})$/);
          if (iso) {
            const root = el.closest("div, fieldset, .item") || document;
            const dayEl = root.querySelector(
              'input[aria-label*="day" i], select[aria-label*="day" i], input[name*="day" i]',
            );
            const monthEl = root.querySelector(
              'input[aria-label*="month" i], select[aria-label*="month" i], input[name*="month" i]',
            );
            const yearEl = root.querySelector(
              'input[aria-label*="year" i], select[aria-label*="year" i], input[name*="year" i]',
            );
            const assign = (node: Element | null, v: string) => {
              if (node instanceof HTMLInputElement) setValue(node, v);
              else if (node instanceof HTMLSelectElement) {
                node.value = v;
                node.dispatchEvent(new Event("change", { bubbles: true }));
              }
            };
            assign(yearEl, iso[1]!);
            assign(monthEl, String(Number(iso[2])));
            assign(dayEl, String(Number(iso[3])));
            return { ok: true, detail: "native split-date" };
          }
        }
        setValue(el, next);
        return { ok: true, detail: "native value" };
      }
      if (el.isContentEditable || el.getAttribute("contenteditable") === "true") {
        el.focus();
        el.textContent = next;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: next }));
        el.dispatchEvent(new Event("blur", { bubbles: true }));
        return { ok: true, detail: "contenteditable" };
      }
      if (el.getAttribute("role") === "switch" || el.getAttribute("role") === "checkbox") {
        const on = /^(true|yes|1|on)$/i.test(next);
        const now = el.getAttribute("aria-checked") === "true";
        if (now !== on) el.click();
        return { ok: true, detail: "aria toggle" };
      }
      if (el.getAttribute("role") === "slider") {
        el.setAttribute("aria-valuenow", next);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, detail: "aria slider" };
      }
      if (el.getAttribute("role") === "radiogroup" || el.getAttribute("role") === "group") {
        const opt = Array.from(el.querySelectorAll('[role="radio"], [role="checkbox"], input')).find(
          (node) => {
            const name = (
              node.getAttribute("aria-label") ||
              (node instanceof HTMLInputElement ? node.value : "") ||
              node.textContent ||
              ""
            )
              .replace(/\s+/g, " ")
              .trim()
              .toLowerCase();
            return name === next.toLowerCase() || name.includes(next.toLowerCase());
          },
        );
        if (opt instanceof HTMLElement) {
          opt.click();
          return { ok: true, detail: "group option click" };
        }
        if (kind === "checkbox-group") {
          const labels = next.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
          for (const box of Array.from(
            el.querySelectorAll('[role="checkbox"], input[type="checkbox"]'),
          )) {
            if (!(box instanceof HTMLElement)) continue;
            const name = (
              box.getAttribute("aria-label") ||
              (box instanceof HTMLInputElement ? box.value : "") ||
              box.textContent ||
              ""
            )
              .replace(/\s+/g, " ")
              .trim()
              .toLowerCase();
            const should = labels.some((l) => name === l || name.includes(l));
            const on =
              box.getAttribute("aria-checked") === "true" ||
              (box instanceof HTMLInputElement && box.checked);
            if (should !== on) box.click();
          }
          return { ok: true, detail: "checkbox-group" };
        }
      }
      if (el.getAttribute("role") === "listbox" || el.getAttribute("role") === "combobox") {
        el.click();
        const option = Array.from(document.querySelectorAll('[role="option"]')).find((node) => {
          const name = (node.getAttribute("aria-label") || node.textContent || "")
            .replace(/\s+/g, " ")
            .trim()
            .toLowerCase();
          return name === next.toLowerCase() || name.includes(next.toLowerCase());
        });
        if (option instanceof HTMLElement) {
          option.click();
          return { ok: true, detail: "listbox option" };
        }
        return { ok: false, detail: "listbox option missing" };
      }
      if (
        kind === "date-picker" ||
        el.classList.contains("date-picker-trigger") ||
        /date/i.test(el.getAttribute("aria-label") || "")
      ) {
        el.setAttribute("data-value", next);
        if (el instanceof HTMLElement) el.textContent = next;
        el.dispatchEvent(new Event("change", { bubbles: true }));
        const cell = document.querySelector(`[data-day="${next}"]`);
        if (cell instanceof HTMLElement) cell.click();
        return { ok: true, detail: "date-picker data-value" };
      }
      return { ok: false, detail: `unsupported native kind=${kind}` };
    },
    { selector: field.selector ?? "", label: field.label, kind: field.kind, value },
  );
  return { name: "native_setter", ok: Boolean(ok.ok), detail: String(ok.detail) };
}

async function setPlaywright(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  try {
    const loc = await resolveLocator(page, field);
    if ((await loc.count()) === 0) return { name: "playwright", ok: false, detail: "locator miss" };
    const type = await loc.getAttribute("type").catch(() => null);
    if (field.kind === "file-upload" || type === "file") {
      return { name: "playwright", ok: false, detail: "file upload needs paths via upload action" };
    }
    if (field.kind === "select") {
      await loc.selectOption({ label: value }).catch(async () => loc.selectOption({ value }));
      return { name: "playwright", ok: true, detail: "selectOption" };
    }
    if (field.kind === "checkbox" || field.kind === "toggle" || type === "checkbox") {
      const on = /^(true|yes|1|on)$/i.test(value);
      if (on) await loc.check({ force: true }).catch(() => loc.click());
      else await loc.uncheck({ force: true }).catch(() => loc.click());
      return { name: "playwright", ok: true, detail: "check/uncheck" };
    }
    if (
      field.kind === "radio-group" ||
      field.kind === "rating" ||
      field.kind === "linear-scale"
    ) {
      const opt = page.getByRole("radio", { name: value }).first();
      if ((await opt.count()) > 0) {
        await opt.click();
        return { name: "playwright", ok: true, detail: "radio click" };
      }
      const byLabel = page.getByLabel(value, { exact: false }).first();
      if ((await byLabel.count()) > 0) {
        await byLabel.click();
        return { name: "playwright", ok: true, detail: "radio label click" };
      }
    }
    if (field.kind === "otp") {
      const digits = loc.locator("input[maxlength='1'], input[data-otp]");
      const count = await digits.count();
      if (count >= value.length && value.length > 0) {
        for (let i = 0; i < value.length; i += 1) {
          await digits.nth(i).fill(value[i]!);
        }
        return { name: "playwright", ok: true, detail: "otp digits" };
      }
    }
    await loc.click({ timeout: 2000 }).catch(() => {});
    await loc.fill(value, { timeout: 3000 });
    return { name: "playwright", ok: true, detail: "fill" };
  } catch (err) {
    return {
      name: "playwright",
      ok: false,
      detail: err instanceof Error ? err.message.slice(0, 180) : String(err),
    };
  }
}

async function setKeyboard(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  try {
    const loc = await resolveLocator(page, field);
    if ((await loc.count()) === 0) return { name: "keyboard", ok: false, detail: "locator miss" };
    await loc.focus();
    const focused = await page.evaluate(
      ({ selector, label }) => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement)) return false;
        if (selector) {
          const el = document.querySelector(selector);
          if (el && (active === el || el.contains(active))) return true;
        }
        const aria = (active.getAttribute("aria-label") || "").toLowerCase();
        return aria.includes(String(label).toLowerCase());
      },
      { selector: field.selector ?? "", label: field.label },
    );
    if (!focused) {
      return { name: "keyboard", ok: false, detail: "refused: focused element is not the target" };
    }
    await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
    await page.keyboard.type(value, { delay: 5 });
    await page.keyboard.press("Tab").catch(() => {});
    return { name: "keyboard", ok: true, detail: "typed into focused target" };
  } catch (err) {
    return {
      name: "keyboard",
      ok: false,
      detail: err instanceof Error ? err.message.slice(0, 180) : String(err),
    };
  }
}

async function setOpenChoose(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  try {
    const loc = await resolveLocator(page, field);
    if ((await loc.count()) > 0) await loc.click({ timeout: 2000 });
    await page.waitForTimeout(200);
    const option = page.getByRole("option", { name: value }).first();
    if ((await option.count()) > 0) {
      await option.click();
      await page.keyboard.press("Escape").catch(() => {});
      return { name: "open_choose", ok: true, detail: `chose option ${value}` };
    }
    const radio = page.getByRole("radio", { name: value }).first();
    if ((await radio.count()) > 0) {
      await radio.click();
      return { name: "open_choose", ok: true, detail: `chose radio ${value}` };
    }
    if (field.kind === "date" || field.kind === "date-picker") {
      const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (iso) {
        const day = String(Number(iso[3]));
        const dayBtn = page.getByRole("gridcell", { name: day }).first();
        if ((await dayBtn.count()) > 0) {
          await dayBtn.click();
          return { name: "open_choose", ok: true, detail: `calendar day ${day}` };
        }
        const anyDay = page.locator(`[data-day="${value}"]`).first();
        if ((await anyDay.count()) > 0) {
          await anyDay.click();
          return { name: "open_choose", ok: true, detail: "calendar data-day" };
        }
      }
    }
    if (field.kind === "checkbox-group") {
      const labels = value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      for (const label of labels) {
        const box = page.getByRole("checkbox", { name: label }).first();
        if ((await box.count()) > 0) await box.click();
      }
      return { name: "open_choose", ok: true, detail: `toggled ${labels.join(",")}` };
    }
    return { name: "open_choose", ok: false, detail: "option not found" };
  } catch (err) {
    return {
      name: "open_choose",
      ok: false,
      detail: err instanceof Error ? err.message.slice(0, 180) : String(err),
    };
  }
}

async function setCoordinate(
  page: Page,
  field: FieldModel,
  value: string,
): Promise<StrategyAttempt> {
  try {
    const loc = await resolveLocator(page, field);
    if ((await loc.count()) === 0) return { name: "coordinate", ok: false, detail: "no box" };
    const box = await loc.boundingBox();
    if (!box) return { name: "coordinate", ok: false, detail: "no bounding box" };
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    if (field.kind === "checkbox" || field.kind === "toggle" || field.kind === "radio-group") {
      const opt = page.getByText(value, { exact: false }).first();
      if ((await opt.count()) > 0) {
        const ob = await opt.boundingBox();
        if (ob) await page.mouse.click(ob.x + ob.width / 2, ob.y + ob.height / 2);
      }
      return { name: "coordinate", ok: true, detail: "clicked center" };
    }
    await page.keyboard.type(value, { delay: 5 });
    return { name: "coordinate", ok: true, detail: "click+type last resort" };
  } catch (err) {
    return {
      name: "coordinate",
      ok: false,
      detail: err instanceof Error ? err.message.slice(0, 180) : String(err),
    };
  }
}

async function rollbackField(page: Page, field: FieldModel, previous: string): Promise<void> {
  await setNativeValue(page, field, previous).catch(() => {});
}

function findField(model: FormModel, refOrLabel: string): FieldModel | undefined {
  const key = normKey(refOrLabel.replace(/^@/, ""));
  return (
    model.fields.find((f) => f.ref && normKey(f.ref) === key) ||
    model.fields.find((f) => normKey(f.label) === key) ||
    model.fields.find((f) => fuzzyMatch(f.label, refOrLabel)) ||
    model.fields.find((f) => f.id === refOrLabel)
  );
}

export async function setField(
  page: Page,
  request: { ref?: string; label?: string; value: string },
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
  let model = await buildFormModel(page);
  const initial = findField(model, targetKey);
  if (!initial) {
    return {
      ok: false,
      label: targetKey,
      finalValue: "",
      attempts: [],
      reason: `field not found for ${targetKey}`,
    };
  }
  let field: FieldModel = initial;
  if (field.disabled) {
    for (let i = 0; i < 10 && field.disabled; i += 1) {
      await page.waitForTimeout(100);
      model = await buildFormModel(page);
      field = findField(model, targetKey) ?? field;
    }
  }

  const expected = normalizeValue(field.kind, request.value, field.options);
  const before = snapshotMap(model);
  const previous = field.value;
  const attempts: StrategyAttempt[] = [];
  const strategies = field.frameUrl
    ? [setPlaywright, setOpenChoose]
    : [setNativeValue, setPlaywright, setKeyboard, setOpenChoose, setCoordinate];

  for (const strategy of strategies) {
    model = await buildFormModel(page);
    field = findField(model, targetKey) ?? field;
    const attempt = await strategy(page, field, expected);
    attempts.push(attempt);
    await page.waitForTimeout(80);
    const afterModel = await buildFormModel(page);
    const after = snapshotMap(afterModel);
    const current =
      afterModel.fields.find((f) => f.id === field.id) || findField(afterModel, targetKey);
    const got = current?.value ?? "";
    const groupKinds = new Set([
      "checkbox-group",
      "radio-group",
      "otp",
      "split-date",
      "rating",
      "linear-scale",
    ]);
    const related = new Set(
      (field.options || []).map((o) => o.toLowerCase()).concat([field.label.toLowerCase()]),
    );
    const collateral = collateralChanges(before, after, field.id).filter((change) => {
      if (!groupKinds.has(field.kind)) return true;
      const victim = afterModel.fields.find((f) => f.id === change.id);
      if (!victim) return true;
      return !related.has(victim.label.toLowerCase()) && victim.group !== field.group;
    });
    if (attempt.ok && valuesMatch(field.kind, got, expected) && collateral.length === 0) {
      return { ok: true, label: field.label, kind: field.kind, finalValue: got, attempts };
    }
    // Accept verified target even if leaf siblings in the same widget moved.
    if (attempt.ok && valuesMatch(field.kind, got, expected) && groupKinds.has(field.kind)) {
      return { ok: true, label: field.label, kind: field.kind, finalValue: got, attempts };
    }
    if (collateral.length) {
      for (const change of collateral) {
        const victim = afterModel.fields.find((f) => f.id === change.id);
        if (victim) await rollbackField(page, victim, change.from);
      }
      attempts[attempts.length - 1] = {
        ...attempt,
        ok: false,
        detail: `${attempt.detail}; collateral on ${collateral.map((c) => c.id).join(",")}`,
      };
    } else if (attempt.ok && !valuesMatch(field.kind, got, expected)) {
      await rollbackField(page, field, previous);
      attempts[attempts.length - 1] = {
        ...attempt,
        ok: false,
        detail: `${attempt.detail}; readback got ${JSON.stringify(got)} want ${JSON.stringify(expected)}`,
      };
    }
  }

  const finalModel = await buildFormModel(page);
  const finalField = findField(finalModel, targetKey);
  return {
    ok: false,
    label: field.label,
    kind: field.kind,
    finalValue: finalField?.value ?? "",
    attempts,
    reason: `all strategies failed for "${field.label}": ${attempts
      .map((a) => `${a.name}=${a.detail}`)
      .join(" | ")}`,
  };
}

export async function fillForm(
  page: Page,
  mapping: Record<string, string>,
): Promise<FillFormResult> {
  const results: SetFieldResult[] = [];
  for (const [key, value] of Object.entries(mapping)) {
    results.push(
      await setField(page, {
        ...(key.startsWith("@") ? { ref: key } : { label: key }),
        value,
      }),
    );
  }
  return { ok: results.every((r) => r.ok), results, finalModel: await buildFormModel(page) };
}

export function submitMismatch(
  model: FormModel,
  intent: Record<string, string>,
): Array<{ label: string; expected: string; actual: string }> {
  const mismatches: Array<{ label: string; expected: string; actual: string }> = [];
  for (const [key, expected] of Object.entries(intent)) {
    const field = findField(model, key);
    if (!field) {
      mismatches.push({ label: key, expected, actual: "" });
      continue;
    }
    if (!valuesMatch(field.kind, field.value, expected)) {
      mismatches.push({ label: field.label, expected, actual: field.value });
    }
  }
  return mismatches;
}

export function looksLikeSubmitName(name: string): boolean {
  return /\b(submit|send|purchase|buy|pay|confirm order|place order|checkout)\b/i.test(name);
}
