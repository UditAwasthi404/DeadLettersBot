import { describe, expect, test } from "bun:test";
import type { Database, RedisClient, ServerFrame } from "@agentos/shared";
import {
  binomial,
  computeEffectiveTurnCostUsd,
  evaluateTaskTrials,
  summarizeBenchmarkRows,
  unbiasedPassPowerK,
} from "./eval-benchmark.ts";
import { handleVoiceUtteranceFrame } from "./voice-gateway.ts";

describe("Phase 5B Realtime Voice Steering & Exact Combinatorial pass^k Benchmark", () => {
  test("handleVoiceUtteranceFrame injects live mid-run redirect into run:<runId>:steer without restarting run", async () => {
    const kv = new Map<string, string>([
      ["agent:bot-1:activeRun", "run-live-99"],
      ["run:run-live-99:state", "running"],
    ]);
    const lists = new Map<string, string[]>();
    const sentFrames: ServerFrame[] = [];

    const mockRedis = {
      async set(key: string, val: string, _ex?: string, _ttl?: number, nx?: string) {
        if (nx === "NX" && kv.has(key)) return null;
        kv.set(key, val);
        return "OK";
      },
      async get(key: string) {
        return kv.get(key) ?? null;
      },
      async rpush(key: string, val: string) {
        const arr = lists.get(key) ?? [];
        arr.push(val);
        lists.set(key, arr);
        return arr.length;
      },
      async expire() {
        return 1;
      },
    } as unknown as RedisClient;

    const mockDb = {
      select() {
        return {
          from() {
            return {
              where() {
                return {
                  async limit() {
                    return [{ id: "bot-1", accountId: "acc-1" }];
                  },
                };
              },
            };
          },
        };
      },
    } as unknown as Database;

    const res = await handleVoiceUtteranceFrame(
      {
        type: "voiceUtterance",
        agentId: "bot-1",
        utteranceId: "utt-1",
        transcript: "Actually filter under 8000 rupees instead",
      },
      {
        accountId: "acc-1",
        db: mockDb,
        redis: mockRedis,
        send: (f) => sentFrames.push(f),
      },
    );

    expect(res.applied).toBe("steered");
    expect(res.runId).toBe("run-live-99");
    expect(lists.get("run:run-live-99:steer")).toEqual([
      "[Voice] Actually filter under 8000 rupees instead",
    ]);
    expect(sentFrames.some((f) => f.type === "voiceSteerAck" && f.applied === "steered")).toBe(
      true,
    );
  });

  test("computes exact combinatorial pass^3 (0 on 2/3 flakes, 1 on 3/3) and discounts cached prompt tokens", async () => {
    expect(binomial(3, 3)).toBe(1);
    expect(binomial(2, 3)).toBe(0);
    expect(unbiasedPassPowerK(3, 3, 3)).toBe(1);
    expect(unbiasedPassPowerK(3, 2, 3)).toBe(0);
    expect(unbiasedPassPowerK(4, 3, 3)).toBe(0.25);

    const uncachedCost = computeEffectiveTurnCostUsd(
      { promptTokens: 100_000, completionTokens: 1_000, totalTokens: 101_000 },
      "xai",
    );
    const cachedCost = computeEffectiveTurnCostUsd(
      {
        promptTokens: 100_000,
        cachedPromptTokens: 90_000,
        completionTokens: 1_000,
        totalTokens: 101_000,
      },
      "xai",
    );
    expect(cachedCost).toBeLessThan(uncachedCost * 0.3);

    const deterministicTask = await evaluateTaskTrials({
      taskId: "task-det",
      trials: 3,
      k: 3,
      runTrial: async () => ({
        passed: true,
        usage: {
          promptTokens: 10_000,
          cachedPromptTokens: 8_000,
          completionTokens: 200,
          totalTokens: 10_200,
        },
      }),
    });
    const flakyTask = await evaluateTaskTrials({
      taskId: "task-flaky",
      trials: 3,
      k: 3,
      runTrial: async (idx) => ({
        passed: idx < 2, // 2/3 passes
        usage: {
          promptTokens: 10_000,
          cachedPromptTokens: 8_000,
          completionTokens: 200,
          totalTokens: 10_200,
        },
      }),
    });

    expect(flakyTask.passAt1).toBeCloseTo(2 / 3, 5);
    expect(flakyTask.passPowerK).toBe(0);
    const summary = summarizeBenchmarkRows([deterministicTask, flakyTask], 3, 3);
    expect(summary.passPowerK).toBe(0.5);
  });
});
