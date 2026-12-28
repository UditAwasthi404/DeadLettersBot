import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Onboarding } from "../Onboarding.tsx";
import { ChatMessage } from "./ChatMessage.tsx";
import { TurnErrorCard } from "./ThreadStatus.tsx";

afterEach(() => {
  cleanup();
});

const onboardingProps = {
  detectLocal: async () => ({ ok: true as const, model: "llama3.2" }),
  probeKey: async () => ({ ok: true as const, provider: "openai", model: "gpt-4.1-mini" }),
  onSkip: () => {},
  onComplete: () => {},
};

describe("chat accessibility", () => {
  it("focuses Retry when a turn error appears and Escape dismisses it", async () => {
    const onDismiss = vi.fn();
    render(
      <div>
        <form className="composer">
          <textarea aria-label="Message Kitty" />
        </form>
        <TurnErrorCard message="The gateway timed out." onRetry={() => {}} onDismiss={onDismiss} />
      </div>,
    );
    const retry = screen.getByRole("button", { name: "Retry" });
    expect(retry).toHaveFocus();
    fireEvent.keyDown(retry, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Message Kitty" })).toHaveFocus(),
    );
  });

  it("focuses Dismiss when the error cannot be retried", () => {
    render(<TurnErrorCard message="The gateway timed out." onDismiss={() => {}} />);
    expect(screen.getByRole("button", { name: "Dismiss" })).toHaveFocus();
  });

  it("moves focus to the control for each onboarding step", async () => {
    render(<Onboarding {...onboardingProps} />);
    const useModel = await screen.findByRole("button", { name: "Use this model" });
    await waitFor(() => expect(useModel).toHaveFocus());
    expect(screen.getByRole("dialog", { name: "Connect a brain" })).toBeInTheDocument();
  });

  it("keeps Tab inside the onboarding dialog", async () => {
    render(<Onboarding {...onboardingProps} />);
    const skip = await screen.findByRole("button", { name: "Skip for now" });
    skip.focus();
    fireEvent.keyDown(skip, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Use this model" })).toHaveFocus();
  });

  it("names source chips and citation markers", () => {
    render(
      <ChatMessage
        item={{ id: "a1", role: "assistant", content: "India are ahead [1]." }}
        index={0}
        botName="Kitty"
        heading
        sources={[
          {
            title: "India vs Sri Lanka",
            url: "https://www.espncricinfo.com/score",
            host: "espncricinfo.com",
          },
        ]}
        onDecide={() => {}}
        onError={() => {}}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Source 1: India vs Sri Lanka" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Source 1" })).toBeInTheDocument();
  });
});
