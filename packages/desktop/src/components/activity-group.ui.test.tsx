import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ActivityGroup } from "./ActivityGroup.tsx";

describe("ActivityGroup", () => {
  it("shows one summary and hides the raw payload until details are opened", async () => {
    const raw = JSON.stringify({ action: "click", query: "Save", token: "secret" }, null, 2);
    render(
      <ActivityGroup
        steps={[
          { id: "1", role: "tool", toolName: "Computer", content: raw },
          { id: "2", role: "tool", toolName: "Computer result", content: '{"ok":true}' },
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: /Clicking “Save” · 2 events/ })).toBeInTheDocument();
    expect(screen.queryByText(/secret/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Clicking “Save”/ }));
    expect(screen.getByText("Finished")).toBeInTheDocument();
    expect(screen.queryByText(/secret/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText(/secret/)).toBeInTheDocument();
  });

  it("shows the action screenshot and keeps the raw payload behind details", async () => {
    const view = render(
      <ActivityGroup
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
    expect(screen.getByText("text")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Opening https:\/\/example.com/ }));
    expect(view.container.querySelector(".activity-shot")).toHaveAttribute(
      "src",
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w==",
    );
    expect(screen.queryByText(/"action"/)).toBeNull();
  });
});
