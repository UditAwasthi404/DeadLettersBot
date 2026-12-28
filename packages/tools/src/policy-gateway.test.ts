import { describe, expect, test } from "bun:test";
import { classifyToolTier, decideToolPolicy } from "./policy-gateway.ts";

describe("L0–L3 policy gateway", () => {
  test("classifies read-only tools as L0 and auto-allows them", () => {
    expect(classifyToolTier("ReadFile").tier).toBe(0);
    expect(classifyToolTier("HostComputer", { action: "screenshot" }).tier).toBe(0);
    expect(decideToolPolicy("ReadFile").decision).toBe("allow");
    expect(decideToolPolicy("HostComputer", { action: "elements" }).decision).toBe("allow");
  });

  test("classifies reversible local actions as L1 and auto-allows them", () => {
    expect(classifyToolTier("WriteFile").tier).toBe(1);
    expect(classifyToolTier("HostComputer", { action: "launch", target: "Notepad" }).tier).toBe(1);
    expect(
      decideToolPolicy(
        "HostComputer",
        { action: "type", text: "hello" },
        {},
        { executionMode: "protected_pc" },
      ).decision,
    ).toBe("allow");
  });

  test("classifies external side effects as L2 and requires confirmation", () => {
    expect(classifyToolTier("ConnectorCall", { action: "SendEmail" }).tier).toBe(2);
    expect(classifyToolTier("HostComputer", { action: "click", element: "Send" }).tier).toBe(2);
    expect(decideToolPolicy("ConnectorCall", { action: "SendEmail" }).decision).toBe("confirm");
  });

  test("classifies destructive, credential, and payment actions as L3 pause", () => {
    expect(classifyToolTier("DeleteFile").tier).toBe(3);
    expect(
      classifyToolTier("HostComputer", { action: "run", command: "rm -rf /tmp/x" }).sensitiveReason,
    ).toBe("destructive");
    expect(
      decideToolPolicy(
        "HostComputer",
        { action: "type", text: "123456" },
        { isPassword: true, windowTitle: "Sign in" },
      ).decision,
    ).toBe("pause");
  });

  test("custom allow rules skip L2 confirm and deny rules block the tool", () => {
    expect(
      decideToolPolicy(
        "ConnectorCall",
        { action: "SendEmail" },
        { domain: "mail.example.com" },
        { rules: [{ effect: "allow", tool: "ConnectorCall", domain: "mail.example.com" }] },
      ).decision,
    ).toBe("allow");
    expect(
      decideToolPolicy("WriteFile", {}, {}, { rules: [{ effect: "deny", tool: "WriteFile" }] })
        .decision,
    ).toBe("deny");
  });

  test("an L3 allow rule cannot skip the pause", () => {
    expect(
      decideToolPolicy(
        "DeleteFile",
        {},
        {},
        { rules: [{ effect: "allow", tool: "DeleteFile", tier: 3 }] },
      ).decision,
    ).toBe("pause");
  });

  test("sandbox mode denies HostComputer", () => {
    expect(
      decideToolPolicy("HostComputer", { action: "click" }, {}, { executionMode: "sandbox" })
        .decision,
    ).toBe("deny");
  });
});
