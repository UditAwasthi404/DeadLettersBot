import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXIT_MS, useDisclosure, usePresence, useRetained } from "../design/motion.ts";
import { ToastHost } from "../features/toast/ToastHost.tsx";
import type { ChatMessageData } from "./ChatMessage.tsx";
import { TranscriptView } from "./TranscriptView.tsx";

type FakeAnimation = { onfinish: (() => void) | null; cancel: () => void; target: Element };
let animations: FakeAnimation[] = [];
const noop = () => {};

function enableMotion() {
  document.documentElement.dataset.look = "obsidian";
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    writable: true,
    value(this: Element) {
      const animation = { onfinish: null, cancel: noop, target: this };
      animations.push(animation);
      return animation;
    },
  });
  Object.defineProperty(Element.prototype, "getAnimations", {
    configurable: true,
    writable: true,
    value: () => [],
  });
}

beforeEach(() => {
  animations = [];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete document.documentElement.dataset.look;
  Reflect.deleteProperty(Element.prototype, "animate");
  Reflect.deleteProperty(Element.prototype, "getAnimations");
});

function Fold({ open }: { open: boolean }) {
  const body = useDisclosure(open);
  return body.mounted ? <div ref={body.ref}>Body</div> : null;
}

function Thread({ items, run }: { items: ChatMessageData[]; run?: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={scrollRef}>
      <TranscriptView
        items={items}
        scrollRef={scrollRef}
        stickToBottom
        botName="Kitty"
        botId="b1"
        baseUrl=""
        token=""
        activeRunId={run}
        onDecide={noop}
        onError={noop}
      />
    </div>
  );
}

describe("motion", () => {
  it("unmounts at once when motion is off", () => {
    const { result, rerender } = renderHook(({ open }) => usePresence(open), {
      initialProps: { open: true },
    });
    rerender({ open: false });
    expect(result.current).toEqual({ mounted: false, closing: false });
  });

  it("holds closing content for the exit and can reopen midway", () => {
    enableMotion();
    vi.useFakeTimers();
    const view = (notice: string) => (
      <ToastHost error="" notice={notice} onDismissError={noop} onDismissNotice={noop} />
    );
    const { rerender } = render(view("Saved"));
    rerender(view(""));
    expect(screen.getByTestId("toast")).toHaveAttribute("data-closing");
    expect(screen.getByText("Saved")).toBeInTheDocument();
    rerender(view("Saved"));
    expect(screen.getByTestId("toast")).not.toHaveAttribute("data-closing");
    rerender(view(""));
    act(() => {
      vi.advanceTimersByTime(EXIT_MS);
    });
    expect(screen.queryByTestId("toast")).toBeNull();
  });

  it("keeps the last value after it clears", () => {
    const { result, rerender } = renderHook(({ value }) => useRetained(value), {
      initialProps: { value: "one" as string | null },
    });
    rerender({ value: null });
    expect(result.current).toBe("one");
  });

  it("removes a disclosure after its collapse finishes", () => {
    enableMotion();
    const { rerender } = render(<Fold open={false} />);
    rerender(<Fold open />);
    const body = screen.getByText("Body");
    expect(animations.at(-1)?.target).toBe(body);
    rerender(<Fold open={false} />);
    expect(body.inert).toBe(true);
    act(() => animations.at(-1)?.onfinish?.());
    expect(screen.queryByText("Body")).toBeNull();
  });

  it("animates only new rows and keeps one live row per run", () => {
    enableMotion();
    const first: ChatMessageData[] = [{ id: "u1", role: "user", content: "One" }];
    const { rerender, container } = render(<Thread items={first} />);
    animations = [];
    const next: ChatMessageData[] = [...first, { id: "u2", role: "user", content: "Two" }];
    rerender(<Thread items={next} run="pending" />);
    const live = container.querySelector(".live-activity");
    expect(animations.map((animation) => animation.target)).toEqual([
      container.querySelector('[data-message-id="u2"]'),
      live,
    ]);
    animations = [];
    rerender(<Thread items={next} run="r2" />);
    expect(container.querySelector(".live-activity")).toBe(live);
    expect(animations).toHaveLength(0);
  });
});
