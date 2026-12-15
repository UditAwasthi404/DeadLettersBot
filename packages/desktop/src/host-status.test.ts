import { describe, expect, test } from "bun:test";
import { hostControlStatus } from "./host-status.ts";

const ready = {
  hostMaster: true,
  optedIn: true,
  socketConnected: true,
  gateway: "accepted" as const,
  helper: "running" as const,
  phase: "idle" as const,
};

describe("host control status", () => {
  test("says the line the owner should see when it is working", () => {
    expect(hostControlStatus(ready).line).toBe("Host control: on, connected, helper running");
    expect(hostControlStatus(ready).ready).toBe(true);
    expect(hostControlStatus(ready).fix).toBeNull();
  });

  test("names the missing requirement", () => {
    expect(hostControlStatus({ ...ready, hostMaster: false, scope: "bot" }).line).toMatch(
      /this bot is not the master/,
    );
    expect(hostControlStatus({ ...ready, hostMaster: false, scope: "account" }).line).toMatch(
      /no bot is the master/,
    );
    expect(hostControlStatus({ ...ready, hostMaster: false }).fix).toBe("master");
    expect(hostControlStatus({ ...ready, optedIn: false }).line).toMatch(/Control this computer/);
    expect(hostControlStatus({ ...ready, optedIn: false }).fix).toBe("opt-in");
    expect(hostControlStatus({ ...ready, socketConnected: false }).line).toMatch(/not connected/);
    expect(hostControlStatus({ ...ready, gateway: "offline" }).fix).toBe("connect");
    expect(hostControlStatus({ ...ready, gateway: "pending" }).line).toMatch(
      /waiting for the gateway/,
    );
    expect(
      hostControlStatus({ ...ready, helper: "failed", helperError: "Add-Type failed" }).line,
    ).toMatch(/Add-Type failed/);
  });

  test("controlling and paused stay on", () => {
    expect(hostControlStatus({ ...ready, phase: "controlling" }).line).toMatch(
      /controlling this PC/,
    );
    expect(hostControlStatus({ ...ready, phase: "paused" }).line).toMatch(/paused/);
    expect(hostControlStatus({ ...ready, phase: "paused" }).fix).toBe("resume");
    expect(hostControlStatus({ ...ready, phase: "paused" }).fixLabel).toBe("Resume");
  });
});
