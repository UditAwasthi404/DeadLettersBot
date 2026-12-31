import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CompanionPill } from "./CompanionPill.tsx";

describe("companion pill controls", () => {
  it("pauses, takes over, resumes, and stops a live run", () => {
    const onPause = vi.fn();
    const onResume = vi.fn();
    const onTakeOver = vi.fn();
    const onStop = vi.fn();
    const view = render(
      <CompanionPill
        state={{ narration: "Opening browser…", running: true, paused: false }}
        onPause={onPause}
        onResume={onResume}
        onTakeOver={onTakeOver}
        onStop={onStop}
      />,
    );
    expect(screen.getByTestId("companion-pill")).toHaveTextContent("Opening browser…");
    expect(view.container.querySelector(".kitty-progress")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(screen.getByRole("button", { name: "Take Over" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onPause).toHaveBeenCalledOnce();
    expect(onTakeOver).toHaveBeenCalledOnce();
    expect(onStop).toHaveBeenCalledOnce();

    view.rerender(
      <CompanionPill
        state={{ narration: "Paused. You can take over.", running: true, paused: true }}
        onPause={onPause}
        onResume={onResume}
        onTakeOver={onTakeOver}
        onStop={onStop}
      />,
    );
    expect(view.container.querySelector(".kitty-attention-badge")).toBeInTheDocument();
    expect(view.container.querySelector(".kitty-progress")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onResume).toHaveBeenCalledOnce();
  });
});
