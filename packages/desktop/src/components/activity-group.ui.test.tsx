import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ActivityGroup } from "./ActivityGroup.tsx";
import { LiveActivity } from "./LiveActivity.tsx";

describe("ActivityGroup", () => {
  it("shows a muted summary line and hides the raw payload until details are opened", async () => {
    const raw = JSON.stringify({ action: "click", query: "Save", token: "secret" }, null, 2);
    render(
      <ActivityGroup
        status="done"
        durationMs={12_000}
        steps={[
          { id: "1", role: "tool", toolName: "Computer", content: raw },
          { id: "2", role: "tool", toolName: "Computer result", content: '{"ok":true}' },
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: /Worked for 12s · 2 steps/ })).toBeInTheDocument();
    expect(screen.queryByText(/secret/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Worked for 12s/ }));
    expect(screen.getByText(/Clicking “Save”/)).toBeInTheDocument();
    expect(screen.queryByText(/secret/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Technical details" }));
    expect(screen.getByText(/secret/)).toBeInTheDocument();
  });

  it("shows stopped summary and keeps screenshots behind expand", async () => {
    const view = render(
      <ActivityGroup
        status="stopped"
        steps={[
          {
            id: "1",
            role: "tool",
            toolName: "Computer",
            content: JSON.stringify({ action: "navigate", url: "https://example.com" }),
            thumbnail: "/9j/4AAQSkZJRgABAQAAAQABAAD/2w==",
            modality: "text",
          },
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: /Stopped after 1 step/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Stopped after/ }));
    expect(view.container.querySelector(".activity-shot")).toHaveAttribute(
      "src",
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w==",
    );
    expect(screen.getByText(/Opening example.com/)).toBeInTheDocument();
  });
});

describe("LiveActivity", () => {
  it("exposes a polite live region with the current label", () => {
    render(<LiveActivity label="Opening github.com…" stepCount={3} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent(/Opening github.com/);
    expect(status).toHaveTextContent(/3 steps/);
  });
});
