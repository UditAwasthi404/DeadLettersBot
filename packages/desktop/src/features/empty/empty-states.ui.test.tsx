import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChatEmptyState } from "./ChatEmptyState.tsx";
import { CraftedEmptyState } from "./CraftedEmptyState.tsx";
import { ShimmerRows } from "./ShimmerRows.tsx";

describe("crafted empty states", () => {
  it("fills a starter prompt from the chat empty state", () => {
    const onPick = vi.fn();
    render(<ChatEmptyState botName="Ada" onPick={onPick} />);
    expect(
      screen.getByRole("heading", { name: "What should we take care of?" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Organize my Downloads folder" }));
    expect(onPick).toHaveBeenCalledWith("Organize my Downloads folder");
    fireEvent.click(screen.getByRole("button", { name: "Check my system health" }));
    expect(onPick).toHaveBeenCalledWith("Check my system health");
    fireEvent.click(screen.getByRole("button", { name: "Draft a quick note in Notepad" }));
    expect(onPick).toHaveBeenCalledWith("Draft a quick note in Notepad");
  });

  it("renders library empty copy and shimmer rows", () => {
    render(
      <>
        <CraftedEmptyState
          title="Your files will land here"
          description="Drop or paste files to start the library"
        />
        <ShimmerRows label="Loading files" />
      </>,
    );
    expect(screen.getByText("Drop or paste files to start the library")).toBeInTheDocument();
    expect(screen.getByTestId("shimmer-rows")).toHaveAttribute("aria-label", "Loading files");
  });
});
