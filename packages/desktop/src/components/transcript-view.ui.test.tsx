import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessageData } from "./ChatMessage.tsx";
import { TranscriptView } from "./TranscriptView.tsx";

afterEach(() => {
  cleanup();
});

const scrollRef = createRef<HTMLDivElement>();
const noop = () => {};

function view(items: ChatMessageData[], onRetry: (text: string) => void, onRoutine = noop) {
  return (
    <TranscriptView
      items={items}
      scrollRef={scrollRef}
      stickToBottom
      botName="Kitty"
      botId="b1"
      baseUrl="http://127.0.0.1:8787"
      token="t"
      activeRunId="r2"
      onDecide={noop}
      onRetry={onRetry}
      onRoutine={onRoutine}
      onError={noop}
    />
  );
}

describe("TranscriptView", () => {
  it("leaves finished messages alone while a reply streams", () => {
    let reads = 0;
    const done = {
      id: "a1",
      role: "assistant",
      runId: "r1",
      endTurn: true,
      get content() {
        reads += 1;
        return "Earlier answer";
      },
    } as ChatMessageData;
    const base: ChatMessageData[] = [
      { id: "u1", role: "user", content: "First", runId: "r1" },
      done,
      { id: "u2", role: "user", content: "Second", runId: "r2" },
    ];
    const live: ChatMessageData = { id: "a2", role: "assistant", content: "Wor", runId: "r2" };
    const { rerender } = render(view([...base, live], noop));
    const article = document.querySelector('[data-message-id="a1"]');
    reads = 0;
    rerender(view([...base, { ...live, content: "Working on it" }], noop));
    expect(screen.getByText("Working on it")).toBeInTheDocument();
    expect(document.querySelector('[data-message-id="a1"]')).toBe(article);
    // Only transcript grouping may look at the finished reply.
    expect(reads).toBeLessThanOrEqual(2);
  });

  it("sends retry and routine actions to the latest handlers", () => {
    const items: ChatMessageData[] = [
      { id: "u1", role: "user", content: "Find the score", runId: "r1" },
      { id: "a1", role: "assistant", content: "2-1", runId: "r1", endTurn: true },
    ];
    const stale = vi.fn();
    const retry = vi.fn();
    const routine = vi.fn();
    const { rerender } = render(view(items, stale));
    rerender(view(items, retry, routine));
    const reply = within(document.querySelector('[data-message-id="a1"]') as HTMLElement);
    fireEvent.click(reply.getByRole("button", { name: "Retry" }));
    fireEvent.click(reply.getByRole("button", { name: "Turn into routine" }));
    expect(stale).not.toHaveBeenCalled();
    expect(retry).toHaveBeenCalledWith("Find the score");
    expect(routine).toHaveBeenCalledWith("Find the score");
  });

  it("keeps citation links mounted when a source is hovered", () => {
    const items: ChatMessageData[] = [
      { id: "u1", role: "user", content: "Score?", runId: "r1" },
      {
        id: "t1",
        role: "tool",
        toolName: "SearchWeb result",
        runId: "r1",
        content: JSON.stringify({ results: [{ title: "Live", url: "https://example.com/s" }] }),
      },
      { id: "a1", role: "assistant", content: "Ahead [1].", runId: "r1", endTurn: true },
    ];
    render(view(items, noop));
    const citation = screen.getByRole("button", { name: "Source 1" });
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Source 1: Live" }));
    expect(screen.getByRole("button", { name: "Source 1" })).toBe(citation);
    expect(citation).toHaveClass("is-active");
  });
});
