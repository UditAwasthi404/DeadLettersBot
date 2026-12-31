import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** Scripted motion for the Obsidian look. Mirrors the curves in obsidian-motion.css. */
export const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
export const EASE_GLIDE = "cubic-bezier(0.3, 0.6, 0.2, 1)";
export const EASE_IN = "cubic-bezier(0.4, 0, 1, 1)";
export const EXIT_MS = 160;

/** True when the Obsidian look is on and the user has not asked for less motion. */
export function motionEnabled(): boolean {
  if (typeof document === "undefined" || typeof Element === "undefined") return false;
  if (document.documentElement.dataset.look !== "obsidian") return false;
  if (typeof Element.prototype.animate !== "function") return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

/** Fade and lift an element into place. */
export function riseIn(
  node: Element | null | undefined,
  {
    x = 0,
    y = 10,
    duration = 340,
    delay = 0,
  }: { x?: number; y?: number; duration?: number; delay?: number } = {},
): void {
  if (!node || !motionEnabled()) return;
  node.animate(
    [
      { opacity: 0, translate: `${x}px ${y}px` },
      { opacity: 1, translate: "0 0" },
    ],
    { duration, delay, easing: EASE_OUT, fill: "backwards" },
  );
}

/**
 * Keeps content mounted for `ms` after it closes so an exit can play.
 * Without motion it follows `open` in the same render.
 */
export function usePresence(open: boolean, ms = EXIT_MS): { mounted: boolean; closing: boolean } {
  const [held, setHeld] = useState(open);
  if (open && !held) setHeld(true);
  const closing = !open && held && motionEnabled();
  useEffect(() => {
    if (open || !held) return;
    if (!closing) {
      setHeld(false);
      return;
    }
    const timer = window.setTimeout(() => setHeld(false), ms);
    return () => window.clearTimeout(timer);
  }, [open, held, closing, ms]);
  return { mounted: open || closing, closing };
}

/** The latest non-empty value, so closing content keeps its text. */
export function useRetained<T>(value: T): T {
  const last = useRef(value);
  if (value) last.current = value;
  return value || last.current;
}

const running = new WeakMap<Element, Animation>();

function stop(node: Element) {
  running.get(node)?.cancel();
  running.delete(node);
}

function track(node: Element, animation: Animation, done?: () => void) {
  running.set(node, animation);
  animation.onfinish = () => {
    if (running.get(node) !== animation) return;
    running.delete(node);
    done?.();
  };
}

const px = (value: string) => Number.parseFloat(value) || 0;

function boxOf(node: HTMLElement): Keyframe {
  const style = getComputedStyle(node);
  const border = px(style.borderTopWidth) + px(style.borderBottomWidth);
  const pad = px(style.paddingTop) + px(style.paddingBottom);
  const outer = node.getBoundingClientRect().height;
  return {
    height: `${style.boxSizing === "border-box" ? outer : Math.max(0, outer - pad - border)}px`,
    paddingTop: style.paddingTop,
    paddingBottom: style.paddingBottom,
    marginTop: style.marginTop,
    marginBottom: style.marginBottom,
    "--mo-fold": style.marginBottom,
    opacity: style.opacity,
  };
}

/**
 * Folds height and padding away. Whatever cannot fold (borders, `!important`
 * padding, margins, the parent's gap) goes into a negative bottom margin.
 * `--mo-fold` carries that margin through `!important` rules.
 */
function foldFrames(node: HTMLElement, open: Keyframe): [Keyframe, Keyframe] {
  const style = getComputedStyle(node);
  const top = px(style.marginTop);
  const bottom = px(style.marginBottom);
  const parent = node.parentElement ? getComputedStyle(node.parentElement) : null;
  const gap = parent && /flex|grid/.test(parent.display) ? px(parent.rowGap) : 0;
  const shared = { minHeight: "0px", flexShrink: 0, clipPath: "inset(0 -8px 0 -8px)" };
  const shut: Keyframe = { ...shared, height: "0px", paddingTop: "0px", paddingBottom: "0px" };
  const probe = node.animate([shut, shut], { duration: 1000 });
  const left = node.getBoundingClientRect().height;
  probe.cancel();
  const folded = `${-(top + gap + left)}px`;
  return [
    { ...shut, marginBottom: folded, "--mo-fold": folded, opacity: 0 },
    {
      ...shared,
      height: open.height,
      paddingTop: open.paddingTop,
      paddingBottom: open.paddingBottom,
      marginBottom: `${bottom}px`,
      "--mo-fold": `${bottom}px`,
      opacity: open.opacity,
    },
  ];
}

function durationFor(height: number) {
  return Math.round(Math.min(420, Math.max(240, 200 + height * 0.4)));
}

/**
 * Expands and collapses the element behind `ref`. Render the element while
 * `mounted` is true. Content that starts open does not animate.
 */
export function useDisclosure<T extends HTMLElement = HTMLDivElement>(open: boolean) {
  const ref = useRef<T | null>(null);
  const [held, setHeld] = useState(open);
  const previous = useRef(open);
  if (open && !held) setHeld(true);
  const closing = !open && held && motionEnabled();

  useLayoutEffect(() => {
    const node = ref.current;
    const changed = previous.current !== open;
    previous.current = open;
    if (!node || !motionEnabled()) {
      if (!open) setHeld(false);
      return;
    }
    if (!changed) return;
    const interrupted = running.has(node) ? boxOf(node) : null;
    stop(node);
    const full = boxOf(node);
    const [shut, shown] = foldFrames(node, full);
    const from = interrupted
      ? {
          ...shown,
          height: interrupted.height,
          paddingTop: interrupted.paddingTop,
          paddingBottom: interrupted.paddingBottom,
          "--mo-fold": interrupted.marginBottom,
          marginBottom: interrupted.marginBottom,
          opacity: interrupted.opacity,
        }
      : open
        ? shut
        : shown;
    const duration = durationFor(node.getBoundingClientRect().height);
    node.inert = !open;
    const animation = node.animate([from, open ? shown : shut], {
      duration: open ? duration : Math.round(duration * 0.8),
      easing: EASE_GLIDE,
      fill: open ? "none" : "forwards",
    });
    if (open) track(node, animation);
    else {
      running.set(node, animation);
      animation.onfinish = () => {
        if (running.get(node) === animation) setHeld(false);
      };
    }
  }, [open]);

  return { ref, mounted: open || closing };
}

/**
 * Eases an element between two heights around a state change. Call the
 * returned function just before changing the state that `key` reflects.
 */
export function useHeightTween<T extends HTMLElement = HTMLDivElement>(key: unknown) {
  const ref = useRef<T | null>(null);
  const before = useRef<number | null>(null);
  const capture = useCallback(() => {
    const node = ref.current;
    if (node && motionEnabled()) before.current = node.getBoundingClientRect().height;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the layout key changes.
  useLayoutEffect(() => {
    const node = ref.current;
    const from = before.current;
    before.current = null;
    if (!node || from === null || !motionEnabled()) return;
    stop(node);
    const to = node.getBoundingClientRect().height;
    if (Math.abs(to - from) < 2) return;
    const style = getComputedStyle(node);
    // A line clamp would cut the text off before the collapse plays.
    const unclamp: Keyframe =
      to < from && style.getPropertyValue("-webkit-line-clamp").match(/\d/)
        ? { display: "block" }
        : {};
    const inset =
      style.boxSizing === "border-box"
        ? 0
        : px(style.paddingTop) +
          px(style.paddingBottom) +
          px(style.borderTopWidth) +
          px(style.borderBottomWidth);
    const clip = "inset(0 -8px 0 -8px)";
    track(
      node,
      node.animate(
        [
          { ...unclamp, height: `${Math.max(0, from - inset)}px`, clipPath: clip },
          { ...unclamp, height: `${Math.max(0, to - inset)}px`, clipPath: clip },
        ],
        { duration: durationFor(Math.abs(to - from)), easing: EASE_GLIDE },
      ),
    );
  }, [key]);
  return { ref, capture };
}

/**
 * Eases an element between heights whenever `key` changes, without a capture
 * call. `attach` is a callback ref, so it can share a node with another ref.
 */
export function useAutoHeight<T extends HTMLElement = HTMLDivElement>(
  key: unknown,
  shared?: { current: T | null },
) {
  const own = useRef<T | null>(null);
  const ref = shared ?? own;
  const settled = useRef<number | null>(null);
  const previous = useRef(key);
  const attach = useCallback(
    (node: T | null) => {
      ref.current = node;
    },
    [ref],
  );

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!running.has(node)) settled.current = node.getBoundingClientRect().height;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);

  useLayoutEffect(() => {
    const node = ref.current;
    if (previous.current === key) return;
    previous.current = key;
    if (!node || !motionEnabled()) return;
    const from = running.has(node) ? node.getBoundingClientRect().height : settled.current;
    stop(node);
    const to = node.getBoundingClientRect().height;
    settled.current = to;
    if (from === null || Math.abs(to - from) < 2) return;
    const style = getComputedStyle(node);
    const inset =
      style.boxSizing === "border-box"
        ? 0
        : px(style.paddingTop) +
          px(style.paddingBottom) +
          px(style.borderTopWidth) +
          px(style.borderBottomWidth);
    const overflow = { overflow: "hidden" };
    track(
      node,
      node.animate(
        [
          { ...overflow, height: `${Math.max(0, from - inset)}px` },
          { ...overflow, height: `${Math.max(0, to - inset)}px` },
        ],
        { duration: durationFor(Math.abs(to - from)), easing: EASE_GLIDE },
      ),
    );
  }, [key, ref]);

  return attach;
}

/** Applies a height change to a text field and eases it from the old size. */
export function easeFieldHeight(node: HTMLElement, apply: () => void): void {
  if (!motionEnabled()) {
    apply();
    return;
  }
  const from = node.getBoundingClientRect().height;
  stop(node);
  apply();
  const to = node.getBoundingClientRect().height;
  if (!from || Math.abs(to - from) < 2) return;
  const style = getComputedStyle(node);
  const inset =
    style.boxSizing === "border-box"
      ? 0
      : px(style.paddingTop) +
        px(style.paddingBottom) +
        px(style.borderTopWidth) +
        px(style.borderBottomWidth);
  const grow = to > from;
  const frames: Keyframe[] = [
    { height: `${Math.max(0, from - inset)}px` },
    { height: `${Math.max(0, to - inset)}px` },
  ];
  // A growing field would flash a scrollbar on the way up.
  if (grow && node.scrollHeight <= node.clientHeight + 1)
    for (const frame of frames) frame.overflowY = "hidden";
  track(node, node.animate(frames, { duration: 200, easing: EASE_GLIDE }));
}

/** True while a height change inside `node` is already easing frame by frame. */
export function layoutEasing(node: Element): boolean {
  if (typeof node.getAnimations !== "function") return false;
  return node.getAnimations({ subtree: true }).some((animation) => {
    if (animation.playState !== "running") return false;
    const property = (animation as CSSTransition).transitionProperty;
    if (property) return property === "height" || property === "block-size";
    if ((animation as CSSAnimation).animationName) return false;
    const frames = (animation.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
    return frames.some((frame) => "height" in frame);
  });
}

const ACTIVE_SEGMENT = ':scope > :is(.is-active, .is-selected, [aria-checked="true"])';

/**
 * Measures the selected segment of a track so CSS can glide one shared pill
 * behind it. Attach the returned ref to the track.
 */
export function useSlidingPill<T extends HTMLElement = HTMLDivElement>(selected: unknown) {
  const ref = useRef<T | null>(null);
  const place = useRef<((glide: boolean) => void) | null>(null);

  useLayoutEffect(() => {
    const track = ref.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    let last = "";
    let frame = 0;
    place.current = (glide) => {
      const active = track.querySelector<HTMLElement>(ACTIVE_SEGMENT);
      if (document.documentElement.dataset.look !== "obsidian" || !active) {
        track.removeAttribute("data-pill");
        last = "";
        return;
      }
      const outer = track.getBoundingClientRect();
      const inner = active.getBoundingClientRect();
      if (!inner.width) return;
      const scale = track.offsetWidth ? outer.width / track.offsetWidth : 1;
      const ratio = Math.abs(scale - 1) < 0.02 ? 1 : scale;
      const box = [
        (inner.left - outer.left) / ratio - track.clientLeft,
        (inner.top - outer.top) / ratio - track.clientTop,
        inner.width / ratio,
        inner.height / ratio,
      ].map((value) => `${Math.round(value * 100) / 100}px`);
      const next = box.join();
      if (next === last) return;
      const slide = glide && last !== "";
      last = next;
      if (!slide) track.dataset.pill = "still";
      track.style.setProperty("--pill-x", box[0] ?? "0px");
      track.style.setProperty("--pill-y", box[1] ?? "0px");
      track.style.setProperty("--pill-w", box[2] ?? "0px");
      track.style.setProperty("--pill-h", box[3] ?? "0px");
      if (slide) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (track.dataset.pill) track.dataset.pill = "glide";
      });
    };
    const settle = () => place.current?.(false);
    const observer = new ResizeObserver(settle);
    observer.observe(track);
    for (const child of Array.from(track.children)) observer.observe(child);
    window.addEventListener("agentos:look", settle);
    // The observer's first callback places the pill before the first paint.
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("agentos:look", settle);
      track.removeAttribute("data-pill");
      place.current = null;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the selection.
  useLayoutEffect(() => {
    place.current?.(true);
  }, [selected]);

  return ref;
}

/** Crossfades the whole window while `apply` swaps the theme. */
export function crossfadeTheme(apply: () => void): void {
  if (!motionEnabled() || typeof document.startViewTransition !== "function" || document.hidden) {
    apply();
    return;
  }
  const root = document.documentElement;
  root.dataset.themeFading = "";
  const transition = document.startViewTransition(() => flushSync(apply));
  transition.ready.catch(() => {});
  void transition.finished.finally(() => {
    delete root.dataset.themeFading;
  });
}

export type FollowScroller = {
  /** Glide to the bottom. Returns false when the caller should jump instead. */
  follow: (node: HTMLElement, far?: boolean) => boolean;
  active: () => boolean;
  /** Run `swap`, keeping the distance from the end so a following glide can play. */
  holdGap: (swap: () => void) => void;
  cancel: () => void;
};

/** Eases a scroller toward its bottom edge, retargeting as content grows. */
let holdingGap = false;

/** True while a scroller is being prepared for a glide to its end. */
export function gapHeld(): boolean {
  return holdingGap;
}

export function createFollowScroller(
  onSettle: (node: HTMLElement) => void,
  onRelease?: () => void,
): FollowScroller {
  let frame = 0;
  let target: HTMLElement | null = null;
  let position = 0;
  let written = 0;
  let last = 0;

  const release = () => {
    cancel();
    onRelease?.();
  };
  const onWheel = (event: WheelEvent) => {
    if (event.deltaY < 0) release();
  };
  const onKey = (event: KeyboardEvent) => {
    if (["ArrowUp", "PageUp", "Home"].includes(event.key)) release();
  };
  // Grabbing the scrollbar takes over.
  const onPointer = (event: PointerEvent) => {
    if (event.target === target) cancel();
  };
  function cancel() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (!target) return;
    target.removeEventListener("wheel", onWheel);
    target.removeEventListener("pointerdown", onPointer);
    target.removeEventListener("touchstart", cancel);
    target.removeEventListener("keydown", onKey);
    target = null;
  }

  const step = (now: number) => {
    const node = target;
    if (!node) return;
    if (!node.isConnected) {
      cancel();
      return;
    }
    const end = node.scrollHeight - node.clientHeight;
    // Layout or scroll anchoring moved under the glide; carry on from there.
    if (Math.abs(node.scrollTop - written) > 2) position = node.scrollTop;
    if (end - position > node.clientHeight * 1.5) position = end - node.clientHeight * 1.5;
    const gap = end - position;
    if (gap <= 1) {
      cancel();
      onSettle(node);
      return;
    }
    const elapsed = Math.min(48, Math.max(1, now - last));
    last = now;
    position += Math.max(gap * (1 - Math.exp(-elapsed / 85)), Math.min(gap, elapsed * 0.12));
    node.scrollTop = position;
    written = node.scrollTop;
    frame = requestAnimationFrame(step);
  };

  return {
    active: () => target !== null,
    cancel,
    holdGap(swap) {
      holdingGap = true;
      try {
        swap();
      } finally {
        holdingGap = false;
      }
    },
    follow(node, far = false) {
      if (target === node) return true;
      cancel();
      if (!motionEnabled() || document.hidden || !node.clientHeight) return false;
      const end = node.scrollHeight - node.clientHeight;
      const gap = end - node.scrollTop;
      if (gap <= 2) return false;
      if (!far && gap > node.clientHeight * 1.5) return false;
      if (gap > node.clientHeight * 1.5) node.scrollTop = end - node.clientHeight * 1.5;
      target = node;
      position = node.scrollTop;
      written = position;
      last = performance.now();
      node.addEventListener("wheel", onWheel, { passive: true });
      node.addEventListener("pointerdown", onPointer, { passive: true });
      node.addEventListener("touchstart", cancel, { passive: true });
      node.addEventListener("keydown", onKey);
      frame = requestAnimationFrame(step);
      return true;
    },
  };
}
