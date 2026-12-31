import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EvidenceLinks } from "./EvidenceLinks.tsx";
import type { RedactedSourceRow } from "./evidence.ts";

const row: RedactedSourceRow = {
  id: "row-085",
  label: "INV-085",
  cells: [
    { header: "Invoice", value: "INV-085" },
    { header: "Balance", value: "$7" },
    { header: "Card", value: "4111", redacted: true },
  ],
};

describe("EvidenceLinks", () => {
  it("opens the source and the draft", async () => {
    const onViewSource = vi.fn();
    const onViewDraft = vi.fn();
    render(
      <EvidenceLinks
        source={{ id: "obs-1" }}
        draft={{ id: "obs-2" }}
        onViewSource={onViewSource}
        onViewDraft={onViewDraft}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "View source" }));
    await userEvent.click(screen.getByRole("button", { name: "View draft" }));
    expect(onViewSource).toHaveBeenCalledWith({ id: "obs-1" });
    expect(onViewDraft).toHaveBeenCalledWith({ id: "obs-2" });
  });

  it("can label the draft link Added to draft", () => {
    render(<EvidenceLinks draft={{ id: "obs-2" }} draftLabel="Added to draft" />);
    expect(screen.getByRole("button", { name: "Added to draft" })).toBeInTheDocument();
  });

  it("labels expired and unavailable evidence as unavailable", () => {
    render(
      <EvidenceLinks
        now={2000}
        source={{ id: "obs-1", expiresAt: 1000, row }}
        draft={{ id: "obs-2", status: "unavailable" }}
        values={[{ id: "balance", value: "$7" }]}
      />,
    );
    expect(screen.getByText("View source unavailable")).toHaveAttribute(
      "title",
      "This evidence has expired.",
    );
    expect(screen.getByText("View draft unavailable")).toBeInTheDocument();
    expect(screen.getByText("Source unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByTestId("evidence-source-row")).not.toBeInTheDocument();
  });

  it("reveals the redacted source row when a value is selected", async () => {
    const onSelectValue = vi.fn();
    const value = { id: "balance", label: "Balance", value: "$7", row };
    const source = { id: "obs-1" };
    render(<EvidenceLinks source={source} values={[value]} onSelectValue={onSelectValue} />);

    const button = screen.getByRole("button", { name: "Balance $7, show source row" });
    await userEvent.click(button);
    expect(onSelectValue).toHaveBeenCalledWith({ value, source, row });
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Redacted source row · INV-085")).toBeInTheDocument();
    expect(screen.getByText("Redacted")).toBeInTheDocument();
    expect(screen.queryByText("4111")).not.toBeInTheDocument();

    await userEvent.click(button);
    expect(screen.queryByTestId("evidence-source-row")).not.toBeInTheDocument();
  });

  it("reports an unresolved part of the result", () => {
    render(<EvidenceLinks unresolved="The draft could not be checked." />);
    expect(screen.getByText("The draft could not be checked.")).toBeInTheDocument();
  });
});
