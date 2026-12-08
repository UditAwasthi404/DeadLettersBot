import { describe, expect, test } from "bun:test";
import {
  formatFormModelLines,
  looksLikeSubmitName,
  normalizeValue,
  redactFormModel,
  submitMismatch,
  valuesMatch,
  type FieldModel,
  type FormModel,
} from "./interaction-harness.ts";

function model(fields: Array<Partial<FieldModel> & Pick<FieldModel, "label" | "kind" | "value">>): FormModel {
  return {
    fields: fields.map((field, index) => ({ id: `f${index + 1}`, required: false, disabled: false, ...field })),
    regions: [],
    url: "https://example.com/form",
    title: "Form",
  };
}

describe("interaction-harness normalizeValue", () => {
  test("dates and times", () => {
    expect(normalizeValue("date", "15/12/2026")).toBe("2026-12-15");
    expect(normalizeValue("date", "2026-12-15")).toBe("2026-12-15");
    expect(normalizeValue("time", "6:30PM")).toBe("18:30");
    expect(normalizeValue("time", "18:30")).toBe("18:30");
  });

  test("checkbox yes/no and numbers with units", () => {
    expect(normalizeValue("checkbox", "yes")).toBe("true");
    expect(normalizeValue("toggle", "no")).toBe("false");
    expect(normalizeValue("number", "19 years")).toBe("19");
    expect(normalizeValue("slider", "4/10")).toBe("4");
  });

  test("fuzzy option match", () => {
    expect(
      normalizeValue("select", "intermediate", ["Beginner", "Intermediate", "Expert"]),
    ).toBe("Intermediate");
  });

  test("valuesMatch for groups", () => {
    expect(valuesMatch("checkbox-group", "Cursor, Git, Docker", "docker, cursor, git")).toBe(true);
    expect(valuesMatch("checkbox", "true", "yes")).toBe(true);
    expect(looksLikeSubmitName("Submit response")).toBe(true);
    expect(looksLikeSubmitName("Next")).toBe(false);
  });

  test("month-first, named, and weekday dates; no lenient Date.parse", () => {
    expect(normalizeValue("date", "12/15/2026")).toBe("2026-12-15");
    expect(normalizeValue("date", "Dec 15, 2026")).toBe("2026-12-15");
    expect(normalizeValue("date", "15 December 2026")).toBe("2026-12-15");
    expect(normalizeValue("date", "Tue, 15 Dec 2026")).toBe("2026-12-15");
    expect(normalizeValue("date", "2026/12/15")).toBe("2026-12-15");
    expect(normalizeValue("date", "31/02/2026")).toBe("31/02/2026");
    expect(normalizeValue("date", "1")).toBe("1");
  });

  test("times with seconds, datetimes, and months", () => {
    expect(normalizeValue("time", "6:30:00 PM")).toBe("18:30");
    expect(normalizeValue("time", "12:05 am")).toBe("00:05");
    expect(normalizeValue("time", "7 pm")).toBe("19:00");
    expect(normalizeValue("datetime", "2026-12-15 6:30 PM")).toBe("2026-12-15T18:30");
    expect(normalizeValue("datetime", "2026-12-15T18:30")).toBe("2026-12-15T18:30");
    expect(normalizeValue("month", "December 2026")).toBe("2026-12");
    expect(normalizeValue("month", "2026-3")).toBe("2026-03");
  });

  test("options: exact first, a unique word match second, ambiguity keeps the raw text", () => {
    expect(normalizeValue("select", "react", ["React Native", "React"])).toBe("React");
    expect(normalizeValue("select", "native", ["React", "React Native"])).toBe("React Native");
    expect(normalizeValue("select", "react", ["React Native", "React.js"])).toBe("react");
    expect(normalizeValue("rating", "4 stars", ["1", "2", "3", "4", "5"])).toBe("4");
    expect(normalizeValue("checkbox-group", "cursor, git", ["Cursor", "Git", "Docker"])).toBe(
      "Cursor, Git",
    );
  });
});

describe("interaction-harness valuesMatch is strict", () => {
  test("a partial or truncated value is not a match", () => {
    expect(valuesMatch("text", "Udit", "Udit Awasthi")).toBe(false);
    expect(valuesMatch("text", "Awasthi", "Udit Awasthi")).toBe(false);
    expect(valuesMatch("textarea", "Builds", "Builds agents.")).toBe(false);
  });

  test("case, spacing, and phone punctuation do not matter", () => {
    expect(valuesMatch("text", "  udit   AWASTHI ", "Udit Awasthi")).toBe(true);
    expect(valuesMatch("email", "ADA@example.com", "ada@example.com")).toBe(true);
    expect(valuesMatch("text", "+1 (555) 123-4567", "15551234567")).toBe(true);
    expect(valuesMatch("text", "+1 (555) 123-4568", "15551234567")).toBe(false);
  });

  test("a neighbouring option or a listbox's whole text is not the chosen option", () => {
    expect(valuesMatch("select", "React Native", "React")).toBe(false);
    expect(valuesMatch("custom-combobox", "Choose Beginner Intermediate Expert", "Intermediate")).toBe(
      false,
    );
    expect(valuesMatch("radio-group", "typescript", "TypeScript")).toBe(true);
  });

  test("numbers compare numerically", () => {
    expect(valuesMatch("number", "40", "4")).toBe(false);
    expect(valuesMatch("number", "4.0", "4")).toBe(true);
    expect(valuesMatch("slider", "4", "4/10")).toBe(true);
    expect(valuesMatch("number", "", "4")).toBe(false);
  });

  test("dates and times compare as calendar values", () => {
    expect(valuesMatch("date", "12/15/2026", "2026-12-15")).toBe(true);
    expect(valuesMatch("date", "Dec 15, 2026", "2026-12-15")).toBe(true);
    expect(valuesMatch("date", "2026-12-16", "2026-12-15")).toBe(false);
    expect(valuesMatch("date-picker", "Pick a date", "2026-12-15")).toBe(false);
    expect(valuesMatch("split-date", "2026-12", "2026-12-15")).toBe(false);
    expect(valuesMatch("time", "18:30:00", "6:30 PM")).toBe(true);
    expect(valuesMatch("time", "18:31", "18:30")).toBe(false);
  });

  test("an unchecked box never matches yes", () => {
    expect(valuesMatch("checkbox", "false", "yes")).toBe(false);
    expect(valuesMatch("toggle", "false", "no")).toBe(true);
    expect(valuesMatch("checkbox-group", "Cursor", "Cursor, Git")).toBe(false);
  });
});

describe("interaction-harness submit guard helpers", () => {
  test("submitMismatch is strict and marks fields that are not on the page", () => {
    const page = model([
      { label: "Full name", kind: "text", value: "Udit" },
      { label: "Experience level", kind: "select", value: "Expert", options: ["Beginner", "Expert"] },
      { label: "Agree to terms", kind: "checkbox", value: "true" },
    ]);
    const mismatches = submitMismatch(page, {
      "Full name": "Udit Awasthi",
      "Experience level": "expert",
      "Agree to terms": "yes",
      Email: "ada@example.com",
    });
    expect(mismatches).toEqual([
      { label: "Full name", expected: "Udit Awasthi", actual: "Udit" },
      { label: "Email", expected: "ada@example.com", actual: "", missing: true },
    ]);
  });

  test("password values never appear in mismatches, outlines, or redacted models", () => {
    const page = model([{ label: "Password", kind: "password", value: "hunter22" }]);
    const [mismatch] = submitMismatch(page, { Password: "hunter2" });
    expect(mismatch).toEqual({ label: "Password", expected: "••••", actual: "••••" });
    expect(formatFormModelLines(page)).not.toContain("hunter22");
    expect(redactFormModel(page).fields[0]!.value).toBe("••••");
  });

  test("looksLikeSubmitName covers checkout, publish, and sign-up wording", () => {
    for (const name of [
      "Place your order",
      "Place order",
      "Check out",
      "Checkout",
      "Complete purchase",
      "Confirm booking",
      "Proceed to checkout",
      "Continue to payment",
      "Book now",
      "Order now",
      "Pay now",
      "Post",
      "Publish",
      "Donate",
      "Sign up",
      "Register",
      "Create account",
      "Send message",
    ]) {
      expect(looksLikeSubmitName(name)).toBe(true);
    }
    for (const name of ["Next", "Back", "Save draft", "PayPal settings", "Postcode lookup", "Add to list"]) {
      expect(looksLikeSubmitName(name)).toBe(false);
    }
  });
});
