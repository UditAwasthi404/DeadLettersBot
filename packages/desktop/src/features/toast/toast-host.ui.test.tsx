import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastHost } from "./ToastHost.tsx";

describe("ToastHost", () => {
  it("renders a quiet notice and runs an undo action", () => {
    const onUndo = vi.fn();
    const onDismissNotice = vi.fn();
    render(
      <ToastHost
        error=""
        notice="Deleted with Undo"
        noticeAction={{ label: "Undo", onClick: onUndo }}
        onDismissError={() => {}}
        onDismissNotice={onDismissNotice}
      />,
    );
    expect(screen.getByTestId("toast-host")).toBeInTheDocument();
    expect(screen.getByText("Deleted with Undo")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismissNotice).toHaveBeenCalledTimes(1);
  });
});
