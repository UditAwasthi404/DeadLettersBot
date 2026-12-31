import { type ReactNode, useEffect, useRef } from "react";
import {
  caretStretch,
  flowMotionEnabled,
  follow,
  shouldFlowInsert,
  textEdit,
} from "./composer-flow.ts";

const FRESH_MS = 240;
const MAX_FLOW_CHARS = 1200;

type FreshGlyph = { start: number; end: number; born: number };

function units(text: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  for (let index = 0; index < text.length; ) {
    const point = text.codePointAt(index) ?? 0;
    const glyph = String.fromCodePoint(point);
    out.push({ text: glyph, start: index, end: index + glyph.length });
    index += glyph.length;
  }
  return out;
}

function opaque(color: string): boolean {
  return Boolean(color) && color !== "transparent" && color !== "rgba(0, 0, 0, 0)";
}

let cachedInk = "";
let cachedPlaceholder = "";

function copyMetrics(field: HTMLTextAreaElement, mirror: HTMLElement): void {
  const style = getComputedStyle(field);
  const box = field.getBoundingClientRect();
  const parent = mirror.parentElement?.getBoundingClientRect();
  mirror.style.font = style.font;
  mirror.style.fontKerning = style.fontKerning;
  mirror.style.letterSpacing = style.letterSpacing;
  mirror.style.lineHeight = style.lineHeight;
  mirror.style.textAlign = style.textAlign;
  mirror.style.paddingTop = style.paddingTop;
  mirror.style.paddingRight = style.paddingRight;
  mirror.style.paddingBottom = style.paddingBottom;
  mirror.style.paddingLeft = style.paddingLeft;
  mirror.style.borderTopWidth = style.borderTopWidth;
  mirror.style.borderRightWidth = style.borderRightWidth;
  mirror.style.borderBottomWidth = style.borderBottomWidth;
  mirror.style.borderLeftWidth = style.borderLeftWidth;
  mirror.style.boxSizing = style.boxSizing;
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = style.overflowWrap || "break-word";
  mirror.style.wordBreak = style.wordBreak;
  if (opaque(style.color)) cachedInk = style.color;
  if (cachedInk) mirror.style.color = cachedInk;
  if (parent) {
    mirror.style.left = `${box.left - parent.left}px`;
    mirror.style.top = `${box.top - parent.top}px`;
    mirror.style.width = `${box.width}px`;
    mirror.style.height = `${box.height}px`;
  }
  if (!/jsdom/i.test(navigator.userAgent)) {
    const placeholder = getComputedStyle(field, "::placeholder").color;
    if (opaque(placeholder)) cachedPlaceholder = placeholder;
  }
  if (cachedPlaceholder) mirror.style.setProperty("--composer-flow-placeholder", cachedPlaceholder);
}

function paint(
  mirror: HTMLElement,
  field: HTMLTextAreaElement,
  fresh: FreshGlyph[],
  now: number,
): void {
  const text = field.value;
  const start = field.selectionStart ?? text.length;
  const end = field.selectionEnd ?? start;
  const placeholder = field.placeholder;
  mirror.replaceChildren();
  if (!text && placeholder) {
    const hint = document.createElement("span");
    hint.className = "composer-flow-placeholder";
    hint.textContent = placeholder;
    mirror.append(hint);
  } else {
    const live = fresh.filter((glyph) => now - glyph.born < FRESH_MS);
    const glyphs = units(text);
    let cursorPlaced = false;
    let buffer = "";
    const flush = () => {
      if (!buffer) return;
      mirror.append(document.createTextNode(buffer));
      buffer = "";
    };
    const placeCaret = () => {
      if (cursorPlaced || start !== end) return;
      flush();
      const mark = document.createElement("span");
      mark.className = "composer-flow-mark";
      mirror.append(mark);
      cursorPlaced = true;
    };
    if (start === 0) placeCaret();
    for (const glyph of glyphs) {
      const selected = glyph.start < end && glyph.end > start && start !== end;
      const born = live.find((item) => glyph.start >= item.start && glyph.end <= item.end);
      if (!selected && !born) {
        buffer += glyph.text;
      } else {
        flush();
        const node = document.createElement("span");
        node.className = [
          "composer-flow-glyph",
          selected ? "is-selected" : "",
          born ? "is-fresh" : "",
        ]
          .filter(Boolean)
          .join(" ");
        node.textContent = glyph.text;
        if (born) node.style.animationDelay = `${-Math.max(0, now - born.born)}ms`;
        mirror.append(node);
      }
      if (glyph.end === start) placeCaret();
    }
    flush();
    if (!cursorPlaced && start === end) placeCaret();
  }
  if (!text) {
    const mark = document.createElement("span");
    mark.className = "composer-flow-mark";
    mirror.append(mark);
  }
  mirror.scrollTop = field.scrollTop;
  mirror.scrollLeft = field.scrollLeft;
}

export function ComposerFlow({ value, children }: { value: string; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLElement>(null);
  const syncRef = useRef<(animateInsert: boolean) => void>(() => {});

  useEffect(() => {
    const root = rootRef.current;
    const mirror = mirrorRef.current;
    const caret = caretRef.current;
    const field = root?.querySelector("textarea");
    if (!root || !mirror || !caret || !field) return;

    let alive = true;
    let frame = 0;
    let last = performance.now();
    let previous = field.value;
    let fresh: FreshGlyph[] = [];
    let composing = false;
    let x = 0;
    let y = 0;
    let placed = false;
    const motion = flowMotionEnabled();

    const live = () => motion && !composing && field.value.length <= MAX_FLOW_CHARS;
    const setLive = (on: boolean) => {
      root.classList.toggle("is-live", on);
      root.classList.toggle("is-composing", composing);
    };

    const sync = (animateInsert: boolean) => {
      if (!alive) return;
      const now = performance.now();
      const next = field.value;
      if (animateInsert && next !== previous) {
        const edit = textEdit(previous, next);
        if (live() && shouldFlowInsert(edit)) {
          fresh.push({ start: edit.index, end: edit.index + edit.inserted.length, born: now });
        } else {
          fresh = [];
        }
      }
      previous = next;
      fresh = fresh.filter((glyph) => now - glyph.born < FRESH_MS);
      const on = live();
      // Measure the real text color before the field turns transparent.
      setLive(false);
      if (!on) {
        setLive(false);
        caret.hidden = true;
        return;
      }
      copyMetrics(field, mirror);
      setLive(true);
      paint(mirror, field, fresh, now);
      const focused = document.activeElement === field;
      const collapsed = (field.selectionStart ?? 0) === (field.selectionEnd ?? 0);
      caret.hidden = !focused || !collapsed;
    };

    const tick = (now: number) => {
      if (!alive) return;
      const dt = Math.min(32, now - last);
      last = now;
      if (live()) {
        if (fresh.some((glyph) => now - glyph.born >= FRESH_MS)) sync(false);
        const mark = mirror.querySelector<HTMLElement>(".composer-flow-mark");
        if (mark && !caret.hidden) {
          const targetX = mark.offsetLeft - mirror.scrollLeft;
          const targetY = mark.offsetTop - mirror.scrollTop;
          if (!placed) {
            x = targetX;
            y = targetY;
            placed = true;
          } else {
            x = follow(x, targetX, dt);
            y = follow(y, targetY, dt);
          }
          const stretch = caretStretch(targetX - x);
          const height = mark.offsetHeight || 18;
          caret.style.height = `${height}px`;
          caret.style.width = `${2 + stretch}px`;
          caret.style.transform = `translate3d(${mirror.offsetLeft + x}px, ${mirror.offsetTop + y}px, 0)`;
          caret.classList.toggle("is-moving", Math.abs(targetX - x) > 0.4 || Math.abs(targetY - y) > 0.4);
        }
      }
      frame = requestAnimationFrame(tick);
    };

    const onInput = () => sync(true);
    const onSelect = () => sync(false);
    const onScroll = () => {
      mirror.scrollTop = field.scrollTop;
      mirror.scrollLeft = field.scrollLeft;
    };
    const onComposeStart = () => {
      composing = true;
      fresh = [];
      sync(false);
    };
    const onComposeEnd = () => {
      composing = false;
      previous = field.value;
      sync(false);
    };

    field.addEventListener("input", onInput);
    field.addEventListener("select", onSelect);
    field.addEventListener("keyup", onSelect);
    field.addEventListener("click", onSelect);
    field.addEventListener("scroll", onScroll);
    field.addEventListener("focus", onSelect);
    field.addEventListener("blur", onSelect);
    field.addEventListener("compositionstart", onComposeStart);
    field.addEventListener("compositionend", onComposeEnd);
    const resize =
      typeof ResizeObserver === "function" ? new ResizeObserver(() => sync(false)) : null;
    resize?.observe(field);
    syncRef.current = sync;
    sync(false);
    frame = requestAnimationFrame(tick);

    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      resize?.disconnect();
      field.removeEventListener("input", onInput);
      field.removeEventListener("select", onSelect);
      field.removeEventListener("keyup", onSelect);
      field.removeEventListener("click", onSelect);
      field.removeEventListener("scroll", onScroll);
      field.removeEventListener("focus", onSelect);
      field.removeEventListener("blur", onSelect);
      field.removeEventListener("compositionstart", onComposeStart);
      field.removeEventListener("compositionend", onComposeEnd);
      root.classList.remove("is-live", "is-composing");
    };
  }, []);

  useEffect(() => {
    syncRef.current(true);
  }, [value]);

  return (
    <div className="composer-flow" ref={rootRef}>
      <div className="composer-flow-mirror" ref={mirrorRef} aria-hidden="true" />
      <i className="composer-flow-caret" ref={caretRef} hidden aria-hidden="true" />
      {children}
    </div>
  );
}
