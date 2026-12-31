import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BotRail } from "../../components/BotRail.tsx";
import { WorkspaceSettings, type WorkspaceSettingsProps } from "./WorkspaceSettings.tsx";

const bots = [
  { id: "a", name: "Thor", role: "main", hostMaster: true },
  { id: "b", name: "Ada", role: "peer", running: true },
];

function setup(overrides: Partial<WorkspaceSettingsProps> = {}, filter = "") {
  const props: WorkspaceSettingsProps = {
    pages: [{ id: "memory", label: "Memory", hint: "Facts", icon: null, onOpen: vi.fn() }],
    bots,
    selectedBotId: "a",
    canManageBots: true,
    onSelectBot: vi.fn(),
    onNewBot: vi.fn(),
    onRenameBot: vi.fn(),
    onSetMaster: vi.fn(),
    onDeleteBot: vi.fn(),
    onTogglePin: vi.fn(),
    onReorder: vi.fn(),
    onClearHistory: vi.fn(),
    messages: [{ id: "m2", role: "user", content: "Book a table", runId: "r2" }],
    onOpenMessage: vi.fn(),
    accountName: "Udit",
    connected: true,
    gatewayLabel: "127.0.0.1:8787",
    connection: <button type="button">Disconnect</button>,
    ...overrides,
  };
  render(
    <>
      <WorkspaceSettings {...props} filter={filter} placement="top" />
      <WorkspaceSettings {...props} filter={filter} placement="bottom" />
    </>,
  );
  return props;
}

describe("bot rail", () => {
  it("holds only the bots and a create button", () => {
    const onSelectBot = vi.fn();
    const onNewBot = vi.fn();
    const onManageBot = vi.fn();
    render(
      <BotRail
        bots={bots}
        selectedBotId="a"
        shortcutMod="Ctrl+"
        canCreateBot
        onSelectBot={onSelectBot}
        onNewBot={onNewBot}
        onManageBot={onManageBot}
      />,
    );
    const buttons = within(screen.getByRole("navigation", { name: "Bots" })).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Thor · Master",
      "Ada · Working",
      "Create a new bot",
    ]);
    expect(buttons[0]).toHaveAttribute("aria-current", "page");
    fireEvent.click(buttons[1] as HTMLElement);
    fireEvent.click(buttons[2] as HTMLElement);
    fireEvent.contextMenu(buttons[0] as HTMLElement);
    expect(onSelectBot).toHaveBeenCalledWith("b");
    expect(onNewBot).toHaveBeenCalled();
    expect(onManageBot).toHaveBeenCalledWith("a");
  });


});

describe("workspace settings", () => {
  it("opens pages and manages bots", () => {
    const props = setup();
    fireEvent.click(screen.getByRole("button", { name: /Memory/ }));
    expect(props.pages[0]?.onOpen).toHaveBeenCalled();

    const options = () => fireEvent.click(screen.getByRole("button", { name: "Options for Thor" }));
    options();
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("New name for Thor"), { target: { value: "Odin" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(props.onRenameBot).toHaveBeenCalledWith("a", "Odin");

    options();
    fireEvent.click(screen.getByRole("button", { name: "Remove master" }));
    fireEvent.click(screen.getByRole("button", { name: "Move down" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    expect(props.onSetMaster).toHaveBeenCalledWith("a", false);
    expect(props.onReorder).toHaveBeenCalledWith("a", "b");
    expect(props.onClearHistory).toHaveBeenCalledWith("a");

    fireEvent.click(screen.getByRole("button", { name: "Running (1)" }));
    expect(screen.queryByRole("button", { name: "Open Thor" })).toBeNull();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
  });

  it("searches older messages and opens a hit", async () => {
    const old = { id: "m1", role: "assistant", content: "Invoice paid", runId: "r1" };
    const props = setup({
      loadMessages: async () => [old],
      focus: { group: "search", nonce: 1 },
    });
    const input = screen.getByLabelText("Search messages");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "invoice" } });
    const hit = await waitFor(() => screen.getByRole("button", { name: /Invoice paid/ }));
    fireEvent.click(hit);
    expect(props.onOpenMessage).toHaveBeenCalledWith(old);
  });

  it("follows the settings filter", () => {
    setup({}, "connection");
    expect(screen.getByRole("heading", { name: "Account & Connection" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Bots" })).toBeNull();
  });
});
