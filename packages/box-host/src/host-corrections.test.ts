import { describe, expect, test } from "bun:test";
import type { ModelMessage } from "@agentos/shared";
import {
  PendingHostWork,
  correctedPlanText,
  hostCorrectionConstraints,
  rejectedHostAction,
} from "./host-corrections.ts";

const history: ModelMessage[] = [
  {
    role: "user",
    content:
      "On this PC, open https://www.linkedin.com/in/wrong-profile-404/ and read the comments.",
  },
  {
    role: "assistant",
    content: "",
    toolCalls: [
      {
        id: "1",
        name: "HostComputer",
        args: {
          action: "run",
          command: "Start-Process msedge 'https://www.linkedin.com/in/wrong-profile-404/'",
        },
      },
    ],
  },
  {
    role: "user",
    content:
      "That is the wrong profile. Open https://www.linkedin.com/in/real-profile-123/ instead.",
  },
];

describe("host corrections", () => {
  test("keeps a rejected profile URL and username from being reused", () => {
    const constraints = hostCorrectionConstraints(history, "Read the comments on my profile.");
    expect(constraints.rejected).toContain("https://www.linkedin.com/in/wrong-profile-404/");
    expect(constraints.rejected).toContain("wrong-profile-404");
    expect(constraints.rejected).not.toContain("real-profile-123");
    expect(constraints.note).toContain("wrong-profile-404");
    expect(
      rejectedHostAction(
        {
          action: "run",
          command: "Start-Process msedge 'https://www.linkedin.com/in/wrong-profile-404/'",
        },
        constraints.rejected,
      ),
    ).toContain("already rejected");
    expect(
      rejectedHostAction(
        {
          action: "run",
          command: "Start-Process msedge 'https://www.linkedin.com/in/real-profile-123/'",
        },
        constraints.rejected,
      ),
    ).toBeNull();
  });

  test("does not reject a URL the user never contradicted", () => {
    const constraints = hostCorrectionConstraints(
      [{ role: "user", content: "Open https://en.wikipedia.org" }],
      "Search for Alan Turing",
    );
    expect(constraints.rejected).toEqual([]);
  });

  test("rejects a URL the user supplied and later called wrong", () => {
    const constraints = hostCorrectionConstraints(
      [
        {
          role: "user",
          content: "Open https://www.linkedin.com/in/wrong-profile-404/ and read the comments.",
        },
        {
          role: "user",
          content: "That is the wrong profile. Read the one already open.",
        },
      ],
      "Read the comments on my profile.",
    );
    expect(constraints.rejected).toContain("https://www.linkedin.com/in/wrong-profile-404/");
    expect(constraints.rejected).toContain("wrong-profile-404");
  });
});

const invoicePrompt =
  "On this PC, find INV-084 in the open invoices tab. Add its balance and due date to my open Notepad draft. Leave it unsaved.";

describe("invoice and destination corrections", () => {
  test("rejects INV-084 after the user switches to INV-085", () => {
    const constraints = hostCorrectionConstraints(
      [{ role: "user", content: invoicePrompt }],
      "Actually, use INV-085.",
    );
    expect(constraints.rejected).toContain("INV-084");
    expect(constraints.rejected).not.toContain("INV-085");
    expect(constraints.replacement).toBe("INV-085");
    expect(
      rejectedHostAction(
        { action: "click", element: "INV-084" },
        constraints.rejected,
        invoicePrompt,
      ),
    ).toContain("already rejected");
    expect(
      rejectedHostAction({ action: "click", element: "INV-085" }, constraints.rejected),
    ).toBeNull();
    expect(correctedPlanText("Find INV-084", constraints)).toBe("Find INV-085");
  });

  test("refuses queued draft text for the rejected invoice", () => {
    const draft = { action: "type", text: "INV-084 · $48 due 4 May", expectWindow: "Notepad" };
    const constraints = hostCorrectionConstraints(
      [
        { role: "user", content: invoicePrompt },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "queued", name: "HostComputer", args: draft }],
        },
      ],
      "Actually, use INV-085.",
    );
    expect(constraints.rejectedDrafts?.[0]).toMatchObject({
      target: "INV-084",
      destination: "Notepad",
    });
    expect(rejectedHostAction(draft, constraints.rejected)).toContain("draft text");
    expect(
      rejectedHostAction({ action: "batch", actions: [draft] }, constraints.rejected),
    ).toContain("INV-084");
    expect(
      rejectedHostAction({ action: "type", text: "$48 due 4 May" }, constraints.rejected),
    ).toContain("already rejected");
    expect(
      rejectedHostAction({ action: "type", text: "INV-085 · $7 due 9 May" }, constraints.rejected),
    ).toBeNull();
  });

  test("does not reject other invoices seen on screen", () => {
    const constraints = hostCorrectionConstraints(
      [
        { role: "user", content: invoicePrompt },
        { role: "tool", content: "INV-070 $120 1 April\nINV-084 $48 4 May", toolCallId: "1" },
      ],
      "Actually, use INV-085.",
    );
    expect(constraints.rejected).toEqual(["INV-084"]);
  });

  test("handles a correction that names the rejected invoice", () => {
    const constraints = hostCorrectionConstraints(
      [{ role: "user", content: invoicePrompt }],
      "Use INV-085 instead of INV-084.",
    );
    expect(constraints.rejected).toEqual(["INV-084"]);
    expect(constraints.replacement).toBe("INV-085");
  });

  test("rejects a destination the user replaced", () => {
    const constraints = hostCorrectionConstraints(
      [{ role: "user", content: invoicePrompt }],
      "Actually, put it in Word instead of Notepad.",
    );
    expect(constraints.rejected).toContain("notepad");
    expect(constraints.rejected).not.toContain("INV-084");
    expect(
      rejectedHostAction({ action: "focus", target: "Notepad" }, constraints.rejected),
    ).toContain("already rejected");
    expect(
      rejectedHostAction({ action: "focus", target: "Word" }, constraints.rejected),
    ).toBeNull();
  });

  test("cancels incompatible cached choices and queued drafts", () => {
    const work = new PendingHostWork();
    work.queueDraft(1, "INV-084 · $48 due 4 May", "Notepad");
    work.cacheChoice(1, { action: "click", mark: 3 }, "INV-084");
    work.cacheChoice(1, { action: "screenshot" });
    const constraints = hostCorrectionConstraints(
      [{ role: "user", content: invoicePrompt }],
      "Actually, use INV-085.",
    );
    expect(work.applyCorrection(constraints, 2)).toHaveLength(2);
    expect(work.pending).toHaveLength(1);
    expect(work.take(2)?.args.action).toBe("screenshot");
  });
});
