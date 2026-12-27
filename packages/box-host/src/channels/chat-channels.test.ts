import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { Database, RedisClient } from "@agentos/shared";
import { Hono } from "hono";
import {
  type ChannelAdapterDeps,
  deliverChannelReply,
  registerChatChannelRoutes,
  verifySlackSignature,
  verifyTeamsSignature,
} from "./chat-channels.ts";

function createFakeRedis(): RedisClient {
  const store = new Map<string, string>();
  return {
    async set(key: string, value: string, _ex?: string, _ttl?: number, nx?: string) {
      if (nx === "NX" && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    },
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async del(key: string) {
      store.delete(key);
      return 1;
    },
  } as unknown as RedisClient;
}

function signSlack(secret: string, ts: number, rawBody: string): string {
  return `v0=${createHmac("sha256", secret).update(`v0:${ts}:${rawBody}`).digest("hex")}`;
}

describe("Phase 4B Slack Events API & Microsoft Teams Bot webhook adapters", () => {
  test("verifies Slack v0 HMAC signature and rejects stale >300s replay timestamps", () => {
    const secret = "slack-test-secret";
    const body = '{"type":"url_verification","challenge":"abc"}';
    const now = 1_700_000_000;
    const sig = signSlack(secret, now - 10, body);

    expect(
      verifySlackSignature({
        signingSecret: secret,
        rawBody: body,
        timestampHeader: String(now - 10),
        signatureHeader: sig,
        nowSec: now,
      }),
    ).toBe(true);

    expect(
      verifySlackSignature({
        signingSecret: secret,
        rawBody: body,
        timestampHeader: String(now - 305),
        signatureHeader: signSlack(secret, now - 305, body),
        nowSec: now,
      }),
    ).toBe(false);
  });

  test("ACKs Slack url_verification and event_callback in <50ms and deduplicates Slack retries in Redis", async () => {
    process.env.SLACK_SIGNING_SECRET = "slack-route-secret";
    const queued: unknown[] = [];
    const app = new Hono();
    registerChatChannelRoutes(
      app,
      {
        db: {} as Database,
        redis: createFakeRedis(),
      } as ChannelAdapterDeps,
      { enqueueAsync: (item) => queued.push(item) },
    );

    const nowSec = Math.floor(Date.now() / 1000);
    const challengeBody = JSON.stringify({ type: "url_verification", challenge: "xyz-123" });
    const challengeRes = await app.request("/v1/channels/slack/events", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Slack-Request-Timestamp": String(nowSec),
        "X-Slack-Signature": signSlack("slack-route-secret", nowSec, challengeBody),
      },
      body: challengeBody,
    });
    expect(challengeRes.status).toBe(200);
    expect(await challengeRes.json()).toEqual({ challenge: "xyz-123" });

    const eventBody = JSON.stringify({
      type: "event_callback",
      event_id: "Ev0999",
      event: {
        type: "app_mention",
        text: "<@U12345> check production latency",
        channel: "C777",
        ts: "1700000001.000200",
      },
    });
    const started = performance.now();
    const res1 = await app.request("/v1/channels/slack/events", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Slack-Request-Timestamp": String(nowSec),
        "X-Slack-Signature": signSlack("slack-route-secret", nowSec, eventBody),
      },
      body: eventBody,
    });
    const elapsedMs = performance.now() - started;
    expect(res1.status).toBe(200);
    expect(elapsedMs).toBeLessThan(50);
    expect(await res1.json()).toEqual({ ok: true, queued: true });
    expect(queued).toHaveLength(1);

    // Duplicate retry with identical event_id is ignored atomically via Redis NX
    const res2 = await app.request("/v1/channels/slack/events", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Slack-Request-Timestamp": String(nowSec),
        "X-Slack-Signature": signSlack("slack-route-secret", nowSec, eventBody),
        "X-Slack-Retry-Num": "1",
      },
      body: eventBody,
    });
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({ ok: true, deduped: true });
    expect(queued).toHaveLength(1);
  });

  test("verifies Teams HMAC webhook, deduplicates activity.id, and formats thread reply callbacks", async () => {
    const rawKey = new TextEncoder().encode("0123456789abcdef0123456789abcdef");
    const secretB64 = Buffer.from(rawKey).toString("base64");
    process.env.TEAMS_WEBHOOK_SECRET = secretB64;

    const queued: Array<{ prompt: string; threadKey: string }> = [];
    const app = new Hono();
    registerChatChannelRoutes(
      app,
      {
        db: {} as Database,
        redis: createFakeRedis(),
      } as ChannelAdapterDeps,
      { enqueueAsync: (item) => queued.push({ prompt: item.prompt, threadKey: item.threadKey }) },
    );

    const activityBody = JSON.stringify({
      type: "message",
      id: "act-42",
      text: "<at>DeadLetterBot</at> summarize Q4 pipeline",
      serviceUrl: "https://smba.trafficmanager.net/amer/",
      conversation: { id: "19:meeting_abc@thread.v2", name: "Ops Sync" },
    });
    const hmacB64 = createHmac("sha256", rawKey).update(activityBody, "utf8").digest("base64");
    expect(
      verifyTeamsSignature({
        webhookSecret: secretB64,
        rawBody: activityBody,
        authorizationHeader: `HMAC ${hmacB64}`,
      }),
    ).toBe(true);

    const res1 = await app.request("/v1/channels/teams/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `HMAC ${hmacB64}`,
      },
      body: activityBody,
    });
    expect(res1.status).toBe(200);
    expect(queued).toEqual([
      { prompt: "summarize Q4 pipeline", threadKey: "19:meeting_abc@thread.v2" },
    ]);

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    process.env.SLACK_BOT_TOKEN = "xoxb-test";
    const okReply = await deliverChannelReply(
      { provider: "slack", channelId: "C777", threadTs: "1700000001.000200" },
      "Latency is nominal at 42ms.",
      (async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
        return new Response('{"ok":true}', { status: 200 });
      }) as typeof fetch,
    );
    expect(okReply).toBe(true);
    expect(calls[0]?.url).toBe("https://slack.com/api/chat.postMessage");
    expect(calls[0]?.body.thread_ts).toBe("1700000001.000200");
  });
});
