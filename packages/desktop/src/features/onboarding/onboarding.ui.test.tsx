import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Onboarding } from "../../Onboarding.tsx";

afterEach(() => {
  cleanup();
  try {
    localStorage.clear();
  } catch {
    // jsdom may omit localStorage unless a memory mock is installed.
  }
});

describe("3-step onboarding", () => {
  it("walks brain, safety, and live test run state transitions", async () => {
    const onComplete = vi.fn();
    render(
      <Onboarding
        dockerAvailable
        detectLocal={async () => ({ ok: true, model: "llama3.2" })}
        probeKey={async () => ({ ok: true, provider: "openai", model: "gpt-4.1-mini" })}
        onSkip={() => {}}
        onComplete={onComplete}
      />,
    );

    expect(await screen.findByText("Local model found")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use this model" }));
    expect(await screen.findByRole("heading", { name: "Choose safety mode" })).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Allow control of this PC"));
    fireEvent.click(screen.getByRole("button", { name: "Try the stop key" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByText("Stopped.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("heading", { name: "Live test run" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Run the test" }));
    expect(screen.getByTestId("onboarding-test-run")).toHaveTextContent("Opening Notepad");
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.getByText("Paused. You can take over.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Take Over" }));
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(screen.getByText("Done.")).toBeInTheDocument(), { timeout: 4000 });
    fireEvent.click(screen.getByRole("button", { name: "Open workspace" }));
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("keeps an invalid key on step 1 and offers skip test run", async () => {
    render(
      <Onboarding
        detectLocal={async () => ({ ok: false, reason: "no_ollama" })}
        probeKey={async () => ({
          ok: false,
          errorClass: "auth",
          message: "That key was rejected. Check the key and the provider.",
        })}
        onSkip={() => {}}
        onComplete={() => {}}
      />,
    );
    expect(await screen.findByText("No local model detected.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "sk-bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this key" }));
    expect(
      await screen.findByText("That key was rejected. Check the key and the provider."),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Connect a brain" })).toBeInTheDocument();
  });
});
