import { describe, expect, test } from "bun:test";
import { classifyToolTier, decideToolPolicy } from "./policy-gateway.ts";

describe("L0–L3 policy gateway", () => {
  test("the strictest child wins even for an implicit batch or a broad allow", () => {
    const read = { action: "screenshot" };
    const send = { action: "click", element: "Send" };
    const remove = { action: "click", element: "Delete" };
    expect(decideToolPolicy("HostComputer", { actions: [read, send] }).decision).toBe("confirm");
    expect(decideToolPolicy("HostComputer", { action: "batch", actions: [read, remove] }, {}, {
      rules: [{ tool: "HostComputer", effect: "allow" }],
    }).decision).toBe("pause");
    expect(decideToolPolicy("HostComputer", { action: "batch", actions: [remove, read] }, {}, {
      rules: [{ tool: "HostComputer", action: "screenshot", effect: "deny" }],
    }).decision).toBe("deny");
    expect(decideToolPolicy("HostComputer", { actions: [{ actions: [read] }] }).decision).toBe("deny");
  });

  test("revoked PC permission overrides an allow rule and leaves the VM independent", () => {
    const context = { executionMode: "protected_pc" as const, hostControlEnabled: false,
      rules: [{ effect: "allow" as const, tool: "HostComputer" }] };
    expect(decideToolPolicy("HostComputer", { action: "screenshot" }, {}, context).decision).toBe("deny");
    expect(decideToolPolicy("Computer", { action: "click" }, {}, context).decision).toBe("allow");
  });

  test("grants do not match lookalike domains or invalid expiration times", () => {
    const grant = { effect: "allow" as const, domain: "example.com" };
    const check = (domain: string, expiresAt?: string) =>
      decideToolPolicy("ConnectorCall", { action: "SendEmail" }, { domain }, {
        rules: [{ ...grant, expiresAt }],
      }).decision;
    expect(check("mail.example.com")).toBe("allow");
    expect(check("example.com.invalid")).toBe("confirm");
    expect(check("notexample.com")).toBe("confirm");
    expect(check("example.com", "invalid")).toBe("confirm");
  });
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

  test("an expired rule is ignored", () => {
    const now = Date.parse("2026-12-29T12:00:00Z");
    const expiresAt = "2026-12-29T11:00:00Z";
    const allow = decideToolPolicy(
      "ConnectorCall",
      { action: "SendEmail" },
      { domain: "mail.example.com" },
      { now, rules: [{ effect: "allow", domain: "mail.example.com", expiresAt }] },
    );
    expect(allow.decision).toBe("confirm");
    expect(allow.scope).toBeUndefined();
    expect(allow.expiresAt).toBeUndefined();

    const deny = decideToolPolicy(
      "WriteFile",
      {},
      {},
      {
        now,
        approvalPolicy: {
          autoReviewRules: [],
          defaultLevel: 0,
          policyRules: [{ effect: "deny", tool: "WriteFile", expiresAt }],
        },
      },
    );
    expect(deny.decision).toBe("allow");
    expect(deny.scope).toBeUndefined();
  });

  test("a scoped rule puts its scope and expiry on the verdict", () => {
    const now = Date.parse("2026-12-29T12:00:00Z");
    const expiresAt = "2026-12-29T13:00:00Z";
    const scope = {
      app: "Mail",
      domain: "mail.example.com",
      action: "SendEmail",
      tool: "ConnectorCall",
    };
    const observation = { app: "Mail", domain: "mail.example.com" };
    const args = { action: "SendEmail" };

    const allow = decideToolPolicy("ConnectorCall", args, observation, {
      now,
      rules: [{ effect: "allow", ...scope, expiresAt }],
    });
    expect(allow.decision).toBe("allow");
    expect(allow.scope).toEqual(scope);
    expect(allow.expiresAt).toBe(expiresAt);

    const deny = decideToolPolicy("ConnectorCall", args, observation, {
      now,
      rules: [
        { effect: "allow", tool: "ConnectorCall" },
        { effect: "deny", app: "Mail", expiresAt },
      ],
    });
    expect(deny.decision).toBe("deny");
    expect(deny.scope).toEqual({ app: "Mail" });
    expect(deny.expiresAt).toBe(expiresAt);
  });

  test("unscoped and ignored rules leave the verdict unscoped", () => {
    const unscoped = decideToolPolicy(
      "RunShell",
      {},
      {},
      { rules: [{ effect: "allow", tier: 2 }] },
    );
    expect(unscoped.decision).toBe("allow");
    expect(unscoped.scope).toBeUndefined();
    expect(unscoped.expiresAt).toBeUndefined();

    const l3 = decideToolPolicy(
      "DeleteFile",
      {},
      { app: "Files" },
      {
        now: Date.parse("2026-12-29T12:00:00Z"),
        rules: [{ effect: "allow", app: "Files", expiresAt: "2026-12-29T13:00:00Z" }],
      },
    );
    expect(l3.decision).toBe("pause");
    expect(l3.scope).toBeUndefined();
    expect(l3.expiresAt).toBeUndefined();
  });

  test("the same inputs yield the same scoped decision", () => {
    const context = {
      now: Date.parse("2026-12-29T12:00:00Z"),
      rules: [
        {
          effect: "allow" as const,
          domain: "example.com",
          expiresAt: "2026-12-29T13:00:00Z",
        },
      ],
    };
    const first = decideToolPolicy("RunShell", {}, { domain: "example.com" }, context);
    const second = decideToolPolicy("RunShell", {}, { domain: "example.com" }, context);
    expect(second).toEqual(first);
  });

  test("sandbox mode denies HostComputer", () => {
    expect(
      decideToolPolicy("HostComputer", { action: "click" }, {}, { executionMode: "sandbox" })
        .decision,
    ).toBe("deny");
  });
});
