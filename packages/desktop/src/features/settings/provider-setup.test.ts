import { describe, expect, test } from "bun:test";
import { providerSetupView } from "./provider-setup.ts";

describe("provider setup", () => {
  test("a strict pin names the requested model and does not print a key", () => {
    const view = providerSetupView({
      providerId: "xai",
      model: "grok-4.7",
      keyDraft: "secret-value",
      ollamaDetected: false,
      effectiveProviderId: "xai",
      effectiveModel: "grok-4.7",
    });
    expect(view.strict).toBe(true);
    expect(view.requested).toBe("xai / grok-4.7");
    expect(view.effective).toBe("xai / grok-4.7");
    expect(JSON.stringify(view)).not.toContain("secret-value");
  });

  test("a strict pin without a typed key stays on that provider", () => {
    const view = providerSetupView({
      providerId: "xai",
      model: "grok-4.7",
      keyDraft: "",
      ollamaDetected: false,
    });
    expect(view.ready).toBe(false);
    expect(view.reason).toContain("strict pin stays on this provider");
  });
});
