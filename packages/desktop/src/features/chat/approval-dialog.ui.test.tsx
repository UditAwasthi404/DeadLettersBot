import { Theme } from "@radix-ui/themes";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApprovalDialog } from "./ApprovalDialog.tsx";
import {
  HANDOFF_APPROVAL_ID,
  closeApprovals,
  describeApproval,
  handoffApproval,
} from "./approval-prompt.ts";

const command = `Get-ChildItem "$HOME\\Downloads" | ForEach-Object { Move-Item $_.FullName "$HOME\\Downloads\\Sorted" }`;
const item = {
  id: "1",
  runId: "r1",
  content: "HostComputer: Running Get-ChildItem...",
  approval: {
    actionId: "a1",
    permissionLevel: 2,
    prompt: describeApproval("HostComputer: Running Get-ChildItem...", {
      toolName: "HostComputer",
      params: { action: "run", command },
    }),
  },
};

function setup(armMs = 0) {
  const props = { onDecide: vi.fn(), onStop: vi.fn(), onDismiss: vi.fn() };
  render(
    <Theme>
      <ApprovalDialog item={item} botName="Kitty" armMs={armMs} {...props} />
    </Theme>,
  );
  return props;
}

describe("describeApproval", () => {
  it("shows the whole command", () => {
    expect(item.approval.prompt).toEqual({
      title: "Run a command on this computer",
      detail: command,
      scope: "On this computer",
    });
  });

  it("keeps free-form requests as written", () => {
    expect(describeApproval("Skill checkpoint: Mail, step 2: Send").title).toBe(
      "Skill checkpoint: Mail, step 2: Send",
    );
    expect(describeApproval("Needs confirmation before delete: Clicking.").detail).toBe("");
  });

  it("names generic tools and connector actions", () => {
    expect(
      describeApproval("WriteFile: WriteFile", { toolName: "WriteFile", params: { path: "a" } }),
    ).toMatchObject({ title: "Use Write File", detail: '{\n  "path": "a"\n}' });
    expect(
      describeApproval("ConnectorCall: gmail.send", {
        toolName: "ConnectorCall",
        params: { service: "gmail", action: "send" },
      }),
    ).toEqual({ title: "Use gmail.send", detail: "", scope: "Connected app" });
  });

  it("keeps the other arguments beside the main one", () => {
    const typed = describeApproval("HostComputer: Typing", {
      toolName: "HostComputer",
      params: { action: "type", text: "hello", submit: true },
    });
    expect(typed.detail).toContain("hello");
    expect(typed.detail).toContain('"submit": true');
    const shell = describeApproval("RunShell: ls", {
      toolName: "RunShell",
      params: { command: "ls", cwd: "/tmp" },
    });
    expect(shell.detail).toContain("/tmp");
  });

  it("asks for approval on strict gates outside the agent screen", () => {
    const gate = handoffApproval("Secure handoff required before HostComputer", {
      toolName: "HostComputer",
      params: { action: "run", command: "Remove-Item old.txt" },
    });
    expect(gate?.prompt).toEqual({
      title: "Run a command on this computer",
      detail: "Remove-Item old.txt",
      scope: "On this computer · Sensitive action",
    });
    expect(handoffApproval("Secure handoff required before BrowserClick")).toBeNull();
    expect(handoffApproval("Sign in to continue")).toBeNull();
  });
});

describe("closeApprovals", () => {
  it("closes only matching requests", () => {
    const items = [item];
    expect(closeApprovals(items, { runId: "other" })).toBe(items);
    const [closed] = closeApprovals(items, { runId: "r1", actionId: "a1" }, "deny");
    expect(closed?.approval).toBeUndefined();
    expect(closed?.content).toContain("Denied");
  });
});

describe("ApprovalDialog", () => {
  it("opens with focus off the buttons and sends decisions", async () => {
    const props = setup();
    const dialog = screen.getByRole("dialog", { name: "Approval needed" });
    expect(dialog).toHaveTextContent("Kitty is waiting for your permission.");
    await waitFor(() => expect(dialog).toHaveFocus());
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(props.onDecide).toHaveBeenCalledWith(item, "allow_once");
    await waitFor(() => expect(screen.getByRole("button", { name: "Deny" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(props.onDecide).toHaveBeenCalledWith(item, "deny");
    await waitFor(() => expect(screen.getByRole("button", { name: "Stop task" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Stop task" }));
    expect(props.onStop).toHaveBeenCalledWith(item);
  });

  it("ignores an Allow click right after opening", () => {
    const props = setup(60_000);
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(props.onDecide).not.toHaveBeenCalled();
  });

  it("offers only stop or allow for strict gates", () => {
    const onDismiss = vi.fn();
    const strict = { ...item, approval: { ...item.approval, actionId: HANDOFF_APPROVAL_ID } };
    render(
      <Theme>
        <ApprovalDialog
          item={strict}
          botName="Kitty"
          onDecide={vi.fn()}
          onStop={vi.fn()}
          onDismiss={onDismiss}
        />
      </Theme>,
    );
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Stop task",
      "Allow",
    ]);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("keeps stray keystrokes from allowing", () => {
    setup();
    const allow = screen.getByRole("button", { name: "Allow" });
    allow.focus();
    expect(fireEvent.keyDown(allow, { key: "Enter" })).toBe(false);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Tab" });
    allow.focus();
    expect(allow).toHaveFocus();
    expect(fireEvent.keyDown(allow, { key: "Enter" })).toBe(true);
  });

  it("hides on Escape without reaching app shortcuts", () => {
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    const props = setup();
    fireEvent.keyDown(document.body, { key: "Escape" });
    window.removeEventListener("keydown", outer);
    expect(props.onDismiss).toHaveBeenCalledWith(item);
    expect(outer).not.toHaveBeenCalled();
  });
});
