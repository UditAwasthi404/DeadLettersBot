import { describe, expect, test } from "bun:test";
import { pairLocalExecutor } from "./local-executor-client.ts";

describe("local executor client", () => {
  test("pairs over an outbound request and does not expose a command URL", async () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Response.json({ ok: true, deviceId: "dev-1", token: "device-token" });
    }) as typeof fetch;
    try {
      const paired = await pairLocalExecutor({
        baseUrl: "http://127.0.0.1:8787",
        token: "session",
        pairingCode: "abcd",
      });
      expect(paired.deviceId).toBe("dev-1");
      expect(calls).toEqual(["http://127.0.0.1:8787/v1/devices/pair"]);
      expect(calls.join("")).not.toContain("/exec");
    } finally {
      globalThis.fetch = original;
    }
  });
});
