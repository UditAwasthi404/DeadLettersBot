import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatMessage } from "./ChatMessage.tsx";
import { Onboarding } from "./Onboarding.tsx";
import { TurnErrorCard } from "./ThreadStatus.tsx";

afterEach(() => {
  cleanup();
});

const onboardingProps = {
  gatewayLabel: "127.0.0.1",
  connected: true,
  agentName: "Kitty",
  busy: false,
  onAgentName: () => {},
  onContinue: () => {},
  onCreateAgent: () => {},
  onPickTask: () => {},
  onSkip: () => {},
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
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message Kitty" })).toHaveFocus());
  });

  it("focuses Dismiss when the error cannot be retried", () => {
    render(<TurnErrorCard message="The gateway timed out." onDismiss={() => {}} />);
    expect(screen.getByRole("button", { name: "Dismiss" })).toHaveFocus();
  });

  it("moves focus to the control for each onboarding step", () => {
    const view = render(<Onboarding step={1} {...onboardingProps} />);
    expect(screen.getByRole("button", { name: "Continue" })).toHaveFocus();

    view.rerender(<Onboarding step={2} {...onboardingProps} />);
    expect(screen.getByRole("textbox", { name: "Agent name" })).toHaveFocus();

    view.rerender(<Onboarding step={3} {...onboardingProps} />);
    expect(screen.getByRole("button", { name: "What can you help me with?" })).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Try a first task" })).toBeInTheDocument();
  });

  it("keeps Tab inside the onboarding dialog", () => {
    render(<Onboarding step={1} {...onboardingProps} />);
    const skip = screen.getByRole("button", { name: "Skip for now" });
    skip.focus();
    fireEvent.keyDown(skip, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Continue" })).toHaveFocus();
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
    expect(screen.getByRole("button", { name: "Source 1: India vs Sri Lanka" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Source 1" })).toBeInTheDocument();
  });
});
