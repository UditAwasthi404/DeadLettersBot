import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HostApprovalCard } from "./HostApprovalCard.tsx";

describe("HostApprovalCard", () => {
  it("names the action, destination and affected item with Allow once and Deny", async () => {
    const onAllowOnce = vi.fn();
    const onDeny = vi.fn();
    render(
      <HostApprovalCard
        action="Append to draft"
        destination="host"
        affectedItem="Notepad draft"
        consequence="Adds one line and leaves the draft unsaved."
        onAllowOnce={onAllowOnce}
        onDeny={onDeny}
      />,
    );
    expect(screen.getByRole("region", { name: "Append to draft" })).toBeInTheDocument();
    expect(screen.getByText("On My PC")).toBeInTheDocument();
    expect(screen.getByText("Notepad draft")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Allow once" }));
    await userEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onAllowOnce).toHaveBeenCalledOnce();
    expect(onDeny).toHaveBeenCalledOnce();
  });

  it("hides the preview and offers Take over for a sensitive step", async () => {
    const onTakeOver = vi.fn();
    render(
      <HostApprovalCard
        action="Enter password"
        destination="host"
        affectedItem="Sign-in form"
        sensitive
        preview={<span>secret preview</span>}
        onAllowOnce={() => {}}
        onDeny={() => {}}
        onTakeOver={onTakeOver}
      />,
    );
    expect(screen.queryByText("secret preview")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow once" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Take over" }));
    expect(onTakeOver).toHaveBeenCalledOnce();
  });
});
