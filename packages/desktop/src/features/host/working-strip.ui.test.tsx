import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WorkingStrip, type WorkingStripProps } from "./WorkingStrip.tsx";

function setup(props: Partial<WorkingStripProps> = {}) {
  const handlers = { onPause: vi.fn(), onTakeOver: vi.fn(), onResume: vi.fn(), onStop: vi.fn() };
  render(
    <WorkingStrip destination="host" action="Reading invoice INV-085" {...handlers} {...props} />,
  );
  return handlers;
}

describe("WorkingStrip", () => {
  it("shows the destination and current action with Pause, Take over and Stop", async () => {
    const handlers = setup();
    expect(screen.getByText("On My PC · Reading invoice INV-085")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    await userEvent.click(screen.getByRole("button", { name: "Take over" }));
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(handlers.onPause).toHaveBeenCalledOnce();
    expect(handlers.onTakeOver).toHaveBeenCalledOnce();
    expect(handlers.onStop).toHaveBeenCalledOnce();
  });

  it("says the user has control and keeps Resume and Stop visible", async () => {
    const handlers = setup({ owner: "user", paused: true });
    expect(screen.getByText("You have control · Automation paused")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Take over" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(handlers.onResume).toHaveBeenCalledOnce();
    expect(handlers.onStop).toHaveBeenCalledOnce();
  });

  it("treats a handoff as user control", () => {
    setup({ owner: "handoff" });
    expect(screen.getByText("You have control · Automation paused")).toBeInTheDocument();
  });

  it("offers Resume after an explicit pause", () => {
    setup({ destination: "vm", paused: true });
    expect(screen.getByText("Local VM · Automation paused")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("keeps Stop available while pausing or when Resume is blocked", async () => {
    const handlers = setup({ owner: "user", resumeBlockedReason: "Reconnect the helper first." });
    const resume = screen.getByRole("button", { name: "Resume" });
    expect(resume).toHaveAccessibleDescription("Reconnect the helper first.");
    await userEvent.click(resume);
    expect(handlers.onResume).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("shows Pausing until the helper confirms", () => {
    setup({ pausing: true });
    expect(screen.getByText("On My PC · Pausing…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });
});
