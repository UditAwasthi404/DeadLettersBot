import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DestinationPicker } from "./DestinationPicker.tsx";

describe("DestinationPicker", () => {
  it("shows labeled Chat, Local VM, Cloud VM, On My PC and Auto choices and selects one directly", async () => {
    const onChange = vi.fn();
    render(<DestinationPicker value="chat" onChange={onChange} />);

    const group = screen.getByRole("group", { name: "Destination" });
    expect(Array.from(group.querySelectorAll("button")).map((b) => b.textContent)).toEqual([
      "Chat",
      "Local VM",
      "Cloud VM",
      "On My PC",
      "Auto",
    ]);
    expect(screen.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Chat" })).toHaveAccessibleDescription(
      /no computer input/,
    );

    await userEvent.click(screen.getByRole("button", { name: "On My PC" }));
    expect(onChange).toHaveBeenCalledWith("host");
    await userEvent.click(screen.getByRole("button", { name: "Local VM" }));
    expect(onChange).toHaveBeenLastCalledWith("vm");
  });

  it("explains unavailable choices in place and does not select them", async () => {
    const onChange = vi.fn();
    render(
      <DestinationPicker
        value="chat"
        onChange={onChange}
        hostReady={false}
        hostUnavailableReason="Host control: this bot is not the master"
        vmReady={false}
        cloudReady={false}
      />,
    );

    expect(screen.getByText("On My PC unavailable.")).toBeInTheDocument();
    expect(screen.getByText("Host control: this bot is not the master")).toBeInTheDocument();
    expect(screen.getByText("Local VM unavailable.")).toBeInTheDocument();

    const host = screen.getByRole("button", { name: "On My PC" });
    expect(host).toHaveAttribute("aria-disabled", "true");
    expect(host).toHaveAccessibleDescription(/not the master/);
    await userEvent.click(host);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("opens the reason for an unavailable choice in compact mode", async () => {
    render(<DestinationPicker compact value="chat" onChange={() => {}} hostReady={false} />);
    expect(screen.queryByText("On My PC unavailable.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "On My PC" }));
    expect(screen.getByText("On My PC unavailable.")).toBeInTheDocument();
  });

  it("moves focus between choices with the arrow keys", async () => {
    render(<DestinationPicker value="chat" onChange={() => {}} />);
    screen.getByRole("button", { name: "Chat" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Local VM" })).toHaveFocus();
  });
});
