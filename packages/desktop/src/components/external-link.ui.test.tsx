import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messageLinks, splitLinks, stepLink, webUrl } from "../links.ts";
import { ActivityGroup } from "./ActivityGroup.tsx";
import { ChatMessage, type ChatMessageData } from "./ChatMessage.tsx";

const openExternal = vi.fn(async (_url: string) => {});

beforeEach(() => {
  openExternal.mockClear();
  Object.defineProperty(window, "agentOS", { value: { openExternal }, configurable: true });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "agentOS");
});

function show(role: ChatMessageData["role"], content: string) {
  return render(
    <ChatMessage
      item={{ id: "m1", role, content }}
      index={0}
      botName="Kitty"
      onDecide={() => {}}
      onError={() => {}}
    />,
  );
}

describe("web links", () => {
  it("finds links without trailing punctuation", () => {
    expect(messageLinks("See https://example.com/a_(b). Then (https://example.org).")).toEqual([
      "https://example.com/a_(b)",
      "https://example.org/",
    ]);
    expect(splitLinks("go to www.example.com!")[1]?.url).toBe("https://www.example.com/");
    expect(messageLinks("```\nhttps://example.com\n```")).toEqual([]);
    expect(webUrl("javascript:alert(1)")).toBeUndefined();
    expect(webUrl("https://user:pass@example.com")).toBeUndefined();
  });

  it("opens links in user messages", () => {
    show("user", "Open https://news.ycombinator.com now");
    fireEvent.click(screen.getByRole("link", { name: "https://news.ycombinator.com" }));
    fireEvent.click(screen.getByRole("button", { name: "Open news.ycombinator.com in browser" }));
    expect(openExternal).toHaveBeenCalledTimes(2);
    expect(openExternal).toHaveBeenCalledWith("https://news.ycombinator.com/");
  });

  it("opens markdown and inline-code links in replies", () => {
    show("assistant", "[Docs](https://example.com/docs) and `https://example.org/ref`");
    fireEvent.click(screen.getByRole("link", { name: "Docs" }));
    fireEvent.click(screen.getByRole("link", { name: "https://example.org/ref" }));
    expect(openExternal.mock.calls.map(([url]) => url)).toEqual([
      "https://example.com/docs",
      "https://example.org/ref",
    ]);
  });

  it("offers Open in browser from the link menu", () => {
    show("user", "https://example.com");
    fireEvent.contextMenu(screen.getByRole("link"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in browser" }));
    expect(openExternal).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens the page a step visited", () => {
    const content = JSON.stringify({
      action: "run",
      command: "Start-Process chrome 'https://example.com/page'",
    });
    expect(stepLink("HostComputer result", content)).toBeUndefined();
    render(
      <ActivityGroup
        defaultOpen
        steps={[{ id: "s1", role: "tool", toolName: "HostComputer", content }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open example.com in browser" }));
    expect(openExternal).toHaveBeenCalledWith("https://example.com/page");
  });
});
