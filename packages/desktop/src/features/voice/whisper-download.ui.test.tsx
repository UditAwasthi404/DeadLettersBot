import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WhisperDownloadPanel } from "./WhisperDownloadPanel.tsx";

describe("whisper download panel", () => {
  it("asks before download and refuses an unpinned digest", () => {
    render(<WhisperDownloadPanel />);
    const download = screen.getByRole("button", { name: "Download speech model" });
    expect(download).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "I agree to download the local speech model" }));
    expect(download).toBeEnabled();
    fireEvent.click(download);
    expect(screen.getByText("download digest is not pinned")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel download" }));
    expect(screen.getByText("Download cancelled. Dictation is unchanged.")).toBeInTheDocument();
  });
});
