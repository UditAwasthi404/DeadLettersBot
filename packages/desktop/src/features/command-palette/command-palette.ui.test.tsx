import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { type Command, CommandPalette } from "./CommandPalette.tsx";

const commands: Command[] = [
  { id: "new-chat", label: "New Chat", group: "Actions", run: vi.fn() },
  { id: "settings", label: "Open Settings", group: "Actions", shortcut: "Ctrl+,", run: vi.fn() },
  { id: "files", label: "Open File Library", group: "Library", run: vi.fn() },
  { id: "theme", label: "Toggle theme", group: "Actions", run: vi.fn() },
];

function Harness({ onRun }: { onRun?: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const wired = commands.map((command) => ({
    ...command,
    run: () => {
      command.run();
      onRun?.(command.id);
    },
  }));
  return <CommandPalette open={open} onOpenChange={setOpen} commands={wired} />;
}

describe("command palette", () => {
  it("opens with Ctrl+K and Meta+K, filters, and runs the keyboard selection", async () => {
    const onRun = vi.fn();
    render(<Harness onRun={onRun} />);
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByTestId("command-palette")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Search workspace")).toHaveFocus());

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByTestId("command-palette")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search workspace"), { target: { value: "stng" } });
    expect(screen.getByRole("button", { name: /Open Settings/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New Chat/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search workspace"), { target: { value: "" } });
    fireEvent.keyDown(screen.getByLabelText("Search workspace"), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByLabelText("Search workspace"), { key: "Enter" });
    expect(onRun).toHaveBeenCalledWith("settings");
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
  });
});
