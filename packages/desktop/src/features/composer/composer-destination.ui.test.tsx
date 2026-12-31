import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Composer } from "./Composer.tsx";

function renderComposer(props: Partial<ComponentProps<typeof Composer>> = {}) {
  const onSurfaceChange = vi.fn();
  const onStop = vi.fn();
  const onSubmit = vi.fn();
  const view = (next: Partial<ComponentProps<typeof Composer>>) => (
    <Composer
      botId="bot-1"
      botName="Agent"
      connected
      token="token"
      baseUrl="http://127.0.0.1:8787"
      activeRun=""
      sendingPrompt={false}
      queuedFollowUp={null}
      composerSurface="chat"
      modelLabel="Default"
      mentionOptions={[]}
      lastUserText=""
      listening={false}
      voiceInterim=""
      voiceLevels={[]}
      onSurfaceChange={onSurfaceChange}
      onOpenModel={() => {}}
      onOpenAutomation={() => {}}
      onClearChat={() => {}}
      onSubmit={onSubmit}
      onStop={onStop}
      onQueueCancel={() => {}}
      onQueueSendNow={() => {}}
      onToggleVoice={() => {}}
      onError={() => {}}
      {...next}
    />
  );
  const { rerender, unmount } = render(view(props));
  return {
    onSurfaceChange,
    onStop,
    onSubmit,
    unmount,
    update: (next: Partial<ComponentProps<typeof Composer>>) => rerender(view(next)),
  };
}

describe("Composer destination and task updates", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a separate draft for each bot", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    });
    const { update, unmount } = renderComposer();
    await userEvent.type(screen.getByLabelText("Message Agent"), "for one");
    update({ botId: "bot-2" });
    expect(screen.getByLabelText("Message Agent")).toHaveValue("");
    await userEvent.type(screen.getByLabelText("Message Agent"), "for two");
    update({ botId: "bot-1" });
    expect(screen.getByLabelText("Message Agent")).toHaveValue("for one");
    unmount();
    renderComposer({ botId: "bot-2" });
    expect(screen.getByLabelText("Message Agent")).toHaveValue("for two");
  });

  it("shows the permission choices in the chat input", async () => {
    const onPermissionMode = vi.fn();
    renderComposer({ permissionMode: "full", onPermissionMode });
    await userEvent.click(screen.getByRole("button", { name: "Permission mode: Full control" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: /Ask each time/ }));
    expect(onPermissionMode).toHaveBeenCalledWith("each");
  });

  it("uses the labeled destination picker", async () => {
    const { onSurfaceChange } = renderComposer();
    await userEvent.click(screen.getByRole("button", { name: "Local VM" }));
    expect(onSurfaceChange).toHaveBeenCalledWith("vm");
    expect(screen.getByRole("button", { name: "On My PC" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cloud VM" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Auto" })).toBeInTheDocument();
  });

  it("labels input Update this task during a run and keeps Stop reachable", async () => {
    const { onStop, onSubmit } = renderComposer({ activeRun: "run-1", updateTask: true });
    const input = screen.getByLabelText("Update this task");
    expect(input).toBeEnabled();
    expect(input).toHaveAttribute("placeholder", "Update this task");
    expect(screen.getByRole("button", { name: "Stop run" })).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "Stop run" }));
    expect(onStop).toHaveBeenCalledOnce();

    await userEvent.type(input, "Actually, use INV-085.");
    await userEvent.click(screen.getByRole("button", { name: "Send update to this task" }));
    expect(onSubmit).toHaveBeenCalledWith("Actually, use INV-085.", []);
  });

  it("keeps the normal label when no run is active", () => {
    renderComposer({ updateTask: true });
    expect(screen.getByLabelText("Message Agent")).toBeInTheDocument();
  });
});
