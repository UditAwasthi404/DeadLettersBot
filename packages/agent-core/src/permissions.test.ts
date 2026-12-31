import { describe, expect, test } from "bun:test";
import { PermissionDeniedError, type PermissionPolicy, checkPermission } from "./permissions.ts";
import { STATIC_CATALOG } from "./tools/catalog.ts";

const basePolicy = (overrides: Partial<PermissionPolicy> = {}): PermissionPolicy => ({
  autoReviewRules: [],
  defaultLevel: 0,
  ...overrides,
});

describe("checkPermission", () => {
  test("unadvertised tool throws", () => {
    expect(() => checkPermission("NotATool", STATIC_CATALOG, basePolicy())).toThrow(
      PermissionDeniedError,
    );
    expect(() => checkPermission("NotATool", STATIC_CATALOG, basePolicy())).toThrow(
      "unadvertised tool",
    );
  });

  test('autoReviewRule "require" overrides catalog level', () => {
    const level = checkPermission(
      "ReadFile",
      STATIC_CATALOG,
      basePolicy({
        autoReviewRules: [{ actionPattern: "^ReadFile$", mode: "require" }],
      }),
    );
    expect(level).toBe(2);
  });

  test('autoReviewRule "always_allow" returns 0', () => {
    const level = checkPermission(
      "RunShell",
      STATIC_CATALOG,
      basePolicy({
        autoReviewRules: [{ actionPattern: "^RunShell$", mode: "always_allow" }],
        defaultLevel: 2,
      }),
    );
    expect(level).toBe(0);
  });

  test("takes max of catalog level and policy.defaultLevel", () => {
    const level = checkPermission("ReadFile", STATIC_CATALOG, basePolicy({ defaultLevel: 2 }));
    expect(level).toBe(2);
  });

  test("L3 DeleteFile cannot be always-allowed", () => {
    const level = checkPermission(
      "DeleteFile",
      STATIC_CATALOG,
      basePolicy({
        autoReviewRules: [{ actionPattern: "^DeleteFile$", mode: "always_allow" }],
      }),
    );
    expect(level).toBe(3);
  });

  test("forwards the observation to the policy gateway", () => {
    const policy = basePolicy({
      policyRules: [{ effect: "allow", tool: "RunShell", domain: "example.com", app: "Terminal" }],
    });
    expect(checkPermission("RunShell", STATIC_CATALOG, policy)).toBe(2);
    expect(
      checkPermission("RunShell", STATIC_CATALOG, policy, {
        observation: { domain: "example.com", app: "Terminal" },
      }),
    ).toBe(0);
    expect(
      checkPermission("RunShell", STATIC_CATALOG, policy, {
        observation: { domain: "other.test", app: "Terminal" },
      }),
    ).toBe(2);
    expect(
      checkPermission("HostComputer", STATIC_CATALOG, basePolicy(), {
        executionMode: "protected_pc",
        args: { action: "type", text: "123456" },
        observation: { isPassword: true, windowTitle: "Sign in" },
      }),
    ).toBe(3);
  });

  test("ignores expired rules on the policy object", () => {
    const now = Date.parse("2026-12-29T12:00:00Z");
    const expired = "2026-12-29T11:00:00Z";
    const live = "2026-12-29T13:00:00Z";

    for (const field of ["policyRules", "rules"] as const) {
      const deny = (expiresAt: string) =>
        basePolicy({ [field]: [{ effect: "deny", tool: "ReadFile", expiresAt }] });
      expect(checkPermission("ReadFile", STATIC_CATALOG, deny(expired), { now })).toBe(0);
      expect(() => checkPermission("ReadFile", STATIC_CATALOG, deny(live), { now })).toThrow(
        PermissionDeniedError,
      );

      const allow = (expiresAt: string) =>
        basePolicy({ [field]: [{ effect: "allow", tool: "RunShell", expiresAt }] });
      expect(checkPermission("RunShell", STATIC_CATALOG, allow(expired), { now })).toBe(2);
      expect(checkPermission("RunShell", STATIC_CATALOG, allow(live), { now })).toBe(0);
    }
  });

  test("a scoped allow rule cannot always-allow L3", () => {
    const level = checkPermission(
      "DeleteFile",
      STATIC_CATALOG,
      basePolicy({
        rules: [{ effect: "allow", tool: "DeleteFile", app: "Files" }],
      }),
      { observation: { app: "Files" } },
    );
    expect(level).toBe(3);
  });

  test("sandbox mode denies HostComputer", () => {
    expect(() =>
      checkPermission("HostComputer", STATIC_CATALOG, basePolicy(), {
        executionMode: "sandbox",
        args: { action: "click" },
      }),
    ).toThrow(PermissionDeniedError);
  });
});
