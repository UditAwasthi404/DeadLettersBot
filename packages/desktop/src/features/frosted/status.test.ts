import { describe, expect, test } from "bun:test";
import { frostedStatus } from "./status.ts";

describe("frostedStatus", () => {
  test("idle chat reads like the mockup", () => {
    expect(frostedStatus({ pcReady: true, surface: "chat", modelLabel: "Default model" })).toEqual({
      pc: "Connected",
      pcOn: true,
      vm: "Asleep",
      vmOn: false,
      model: "Default",
      mode: "Standard",
    });
  });

  test("a chosen model and VM surface keep their names", () => {
    const status = frostedStatus({
      pcReady: false,
      surface: "vm",
      modelLabel: "xai · grok-4",
    });
    expect(status.pc).toBe("Off");
    expect(status.vm).toBe("Awake");
    expect(status.model).toBe("xai · grok-4");
    expect(status.mode).toBe("Local VM");
  });
});
