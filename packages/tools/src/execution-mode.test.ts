import { describe, expect, test } from "bun:test";
import { resolveExecutionMode, routeExecutionMode } from "./execution-mode.ts";

describe("Sandbox vs Protected PC routing", () => {
  test("localMachineAccess never forces sandbox", () => {
    expect(
      resolveExecutionMode({
        hostControlEnabled: true,
        localMachineAccess: "never",
        explicit: "protected_pc",
      }),
    ).toBe("sandbox");
  });

  test("host control ready defaults to Protected PC", () => {
    expect(resolveExecutionMode({ hostControlEnabled: true })).toBe("protected_pc");
    expect(resolveExecutionMode({ hostControlEnabled: false })).toBe("sandbox");
  });

  test("sandbox routes to the VM and Protected PC routes to the host", () => {
    expect(routeExecutionMode({ mode: "sandbox" })).toMatchObject({
      backend: "vm",
      hostComputerAllowed: false,
      isolateUserInput: true,
    });
    expect(
      routeExecutionMode({
        mode: "protected_pc",
        hostControlEnabled: true,
        localMachineAccess: "always_allow",
      }),
    ).toMatchObject({
      backend: "host",
      hostComputerAllowed: true,
      isolateUserInput: false,
    });
  });
});
