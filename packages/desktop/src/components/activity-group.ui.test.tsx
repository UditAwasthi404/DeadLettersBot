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
});
