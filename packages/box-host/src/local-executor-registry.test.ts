import { describe, expect, test } from "bun:test";
import { LocalExecutorRegistry } from "./local-executor-registry.ts";

describe("local executor registry", () => {
  test("pairs with a one-time code and rejects revoked heartbeats", () => {
    const registry = new LocalExecutorRegistry(() => 1_000);
    const offer = registry.offer("acct");
    const paired = registry.pair({
      code: offer.code,
      accountId: "acct",
      label: "Studio PC",
      capabilities: ["local_vm", "on_my_pc"],
      capacity: 1,
    });
    expect(paired.deviceId.startsWith("dev-")).toBe(true);
    expect(registry.online(paired.deviceId, "acct")).toBe(true);
    registry.revoke(paired.deviceId, "acct");
    expect(() => registry.heartbeat(paired.deviceId, paired.token, "acct")).toThrow(/revoked/);
    expect(registry.online(paired.deviceId, "acct")).toBe(false);
  });

  test("does not pair a code from another account", () => {
    const registry = new LocalExecutorRegistry(() => 1_000);
    const offer = registry.offer("acct-a");
    expect(() =>
      registry.pair({
        code: offer.code,
        accountId: "acct-b",
        label: "Other",
        capabilities: ["local_vm"],
        capacity: 1,
      }),
    ).toThrow(/pairing code/);
  });
});
