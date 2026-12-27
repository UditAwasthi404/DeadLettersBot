import { createHmac, timingSafeEqual } from "node:crypto";
import {
  type Database,
  type RedisClient,
  type ServerFrame,
  bots,
  conversations,
  turns,
} from "@agentos/shared";
import { and, desc, eq, ne } from "drizzle-orm";
import type { Hono } from "hono";
import { loggedError, logger } from "../logger.ts";
import { enqueue } from "../scheduler.ts";
import { currentTraceParent } from "../telemetry.ts";
import type { WorkerDeps } from "../worker.ts";
import { drainAgent } from "../worker.ts";

export interface ChannelAdapterDeps extends WorkerDeps {
  db: Database;
  redis: RedisClient;
  fetchImpl?: typeof fetch;
}

export interface ChannelReplyTarget {
  provider: "slack" | "teams";
  channelId: string;
  threadTs?: string;
  serviceUrl?: string;
  activityId?: string;
}

/**
 * Verify Slack Events API `X-Slack-Signature` (`v0=<hex>`) over `v0:${timestamp}:${rawBody}`
 * within a 300-second replay window.
 */
export function verifySlackSignature(input: {
  signingSecret: string;
  rawBody: string;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  nowSec?: number;
}): boolean {
  const { signingSecret, rawBody, timestampHeader, signatureHeader } = input;
  if (!signingSecret || !timestampHeader || !signatureHeader) return false;
  const ts = Number.parseInt(timestampHeader, 10);
  if (!Number.isFinite(ts)) return false;
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > 300) return false;

  const encoder = new TextEncoder();
  const expected = `v0=${createHmac("sha256", signingSecret)
    .update(`v0:${ts}:${rawBody}`)
    .digest("hex")}`;
  const expectedBuf = encoder.encode(expected);
  const actualBuf = encoder.encode(signatureHeader);
  if (expectedBuf.byteLength !== actualBuf.byteLength) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Verify Microsoft Teams Outgoing Webhook / Bot Framework HMAC (`Authorization: HMAC <base64>`)
 * or shared bearer secret (`Authorization: Bearer <secret>`).
 */
export function verifyTeamsSignature(input: {
  webhookSecret: string;
  rawBody: string;
  authorizationHeader: string | undefined;
}): boolean {
  const { webhookSecret, rawBody, authorizationHeader } = input;
  if (!webhookSecret || !authorizationHeader) return false;
  const trimmed = authorizationHeader.trim();
  const encoder = new TextEncoder();

  if (trimmed.toLowerCase().startsWith("hmac ")) {
    const providedB64 = trimmed.slice(5).trim();
    let secretKey: Uint8Array;
    try {
      const decoded = Buffer.from(webhookSecret, "base64");
      secretKey =
        decoded.toString("base64") === webhookSecret && decoded.length >= 16
          ? Uint8Array.from(decoded)
          : encoder.encode(webhookSecret);
    } catch {
      secretKey = encoder.encode(webhookSecret);
    }
    const expectedB64 = createHmac("sha256", secretKey).update(rawBody, "utf8").digest("base64");
    const a = encoder.encode(expectedB64);
    const b = encoder.encode(providedB64);
    return a.byteLength === b.byteLength && timingSafeEqual(a, b);
  }

  if (trimmed.toLowerCase().startsWith("bearer ")) {
    const provided = trimmed.slice(7).trim();
    const a = encoder.encode(webhookSecret);
    const b = encoder.encode(provided);
    return a.byteLength === b.byteLength && timingSafeEqual(a, b);
  }

  return false;
}

export async function deliverChannelReply(
  target: ChannelReplyTarget,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const cleanText = text.trim();
  if (!cleanText) return false;

  if (target.provider === "slack") {
    const token = process.env.SLACK_BOT_TOKEN?.trim();
    if (!token) return false;
    const resp = await fetchImpl("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        channel: target.channelId,
        text: cleanText,
        ...(target.threadTs ? { thread_ts: target.threadTs } : {}),
      }),
    });
    return resp.ok;
  }

  const serviceUrl = (target.serviceUrl ?? "").replace(/\/$/, "");
  const token = process.env.TEAMS_BOT_TOKEN?.trim();
  if (!serviceUrl) return false;
  const url = `${serviceUrl}/v3/conversations/${encodeURIComponent(target.channelId)}/activities`;
  const resp = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      type: "message",
      text: cleanText,
      ...(target.activityId ? { replyToId: target.activityId } : {}),
    }),
  });
  return resp.ok;
}

interface QueuedChannelTurn {
  provider: "slack" | "teams";
  eventId: string;
  requestedBotId?: string;
  threadKey: string;
  threadTitle: string;
  prompt: string;
  replyTarget: ChannelReplyTarget;
}

async function resolveChannelBot(
  db: Database,
  requestedBotId?: string,
  provider?: "slack" | "teams",
): Promise<{ id: string; accountId: string } | null> {
  const configuredId =
    requestedBotId?.trim() ||
    (provider === "slack"
      ? process.env.SLACK_DEFAULT_BOT_ID?.trim()
      : process.env.TEAMS_DEFAULT_BOT_ID?.trim()) ||
    "";
  if (configuredId) {
    const [bot] = await db
      .select({ id: bots.id, accountId: bots.accountId })
      .from(bots)
      .where(and(eq(bots.id, configuredId), ne(bots.role, "subagent")))
      .limit(1);
    if (bot) return bot;
  }
  const [fallback] = await db
    .select({ id: bots.id, accountId: bots.accountId })
    .from(bots)
    .where(ne(bots.role, "subagent"))
    .orderBy(desc(bots.hostMaster), desc(bots.createdAt))
    .limit(1);
  return fallback ?? null;
}

async function ensureThreadConversation(
  db: Database,
  redis: RedisClient,
  botId: string,
  threadKey: string,
  title: string,
): Promise<string> {
  const redisKey = `channel-conv:${botId}:${threadKey}`;
  const cachedId = await redis.get(redisKey);
  if (cachedId) {
    const [existing] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, cachedId), eq(conversations.botId, botId)))
      .limit(1);
    if (existing) return existing.id;
  }
  const [created] = await db
    .insert(conversations)
    .values({
      botId,
      title: title.slice(0, 60) || "Channel thread",
      titleSource: "user",
    })
    .returning({ id: conversations.id });
  if (!created) throw new Error("failed to create channel conversation");
  await redis.set(redisKey, created.id, "EX", 86_400 * 30);
  return created.id;
}

export async function processQueuedChannelTurn(
  deps: ChannelAdapterDeps,
  item: QueuedChannelTurn,
): Promise<void> {
  const bot = await resolveChannelBot(deps.db, item.requestedBotId, item.provider);
  if (!bot) {
    logger.warn(
      { provider: item.provider, eventId: item.eventId },
      "no bot available for channel turn",
    );
    return;
  }
  const conversationId = await ensureThreadConversation(
    deps.db,
    deps.redis,
    bot.id,
    item.threadKey,
    item.threadTitle,
  );

  // If the bot already has an active run on this thread/account, steer it live; otherwise start a new turn.
  const activeRunId = await deps.redis.get(`agent:${bot.id}:activeRun`);
  if (activeRunId && (await deps.redis.get(`run:${activeRunId}:state`)) === "running") {
    await deps.redis.rpush(`run:${activeRunId}:steer`, item.prompt.slice(0, 2_000));
    await deps.redis.expire(`run:${activeRunId}:steer`, 3600);
    return;
  }

  const turnId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  await deps.db.insert(turns).values({
    id: turnId,
    botId: bot.id,
    conversationId,
    runId,
    type: "user",
    input: {
      prompt: item.prompt,
      attachments: [],
      nonce: `${item.provider}:${item.eventId}`,
    },
    state: "pending",
  });
  await deps.db
    .update(conversations)
    .set({ updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));

  await deps.redis.set(`channel-reply:${runId}`, JSON.stringify(item.replyTarget), "EX", 3_600);

  await enqueue(deps.redis, bot.id, "user", {
    turnId,
    runId,
    botId: bot.id,
    accountId: bot.accountId,
    traceParent: currentTraceParent(),
  });
  await deps.redis.set(`run:${runId}:agentId`, bot.id, "EX", 86_400);

  const fetchImpl = deps.fetchImpl ?? fetch;
  const lastMessageByRun = new Map<string, string>();
  const channelSend = (frame: ServerFrame) => {
    if (frame.type === "message" && frame.content.trim()) {
      lastMessageByRun.set(frame.runId, frame.content);
    }
    if (frame.type === "settled" || frame.type === "error") {
      const text =
        frame.type === "error"
          ? `Task stopped: ${frame.message}`
          : (lastMessageByRun.get(frame.runId) ?? "");
      lastMessageByRun.delete(frame.runId);
      if (!text) return;
      void deps.redis
        .get(`channel-reply:${frame.runId}`)
        .then(async (raw) => {
          if (!raw) return;
          await deps.redis.del(`channel-reply:${frame.runId}`);
          const target = JSON.parse(raw) as ChannelReplyTarget;
          await deliverChannelReply(target, text, fetchImpl);
        })
        .catch((err) => logger.warn(loggedError(err), "channel thread reply failed"));
    }
  };

  void drainAgent(bot.id, deps, channelSend);
}

/**
 * Mount Slack Events API (`POST /v1/channels/slack/events`) and Microsoft Teams Bot
 * (`POST /v1/channels/teams/messages`) webhook routes with <50ms HTTP 200 ACK and
 * atomic Redis deduplication before any Postgres or LLM work.
 */
export function registerChatChannelRoutes(
  app: Hono,
  deps: ChannelAdapterDeps,
  options?: { enqueueAsync?: (item: QueuedChannelTurn) => void },
): void {
  const dispatchAsync =
    options?.enqueueAsync ??
    ((item: QueuedChannelTurn) => {
      queueMicrotask(() => {
        void processQueuedChannelTurn(deps, item).catch((err) =>
          logger.error(loggedError(err), "async channel intake failed"),
        );
      });
    });

  app.post("/v1/channels/slack/events", async (c) => {
    const signingSecret = process.env.SLACK_SIGNING_SECRET?.trim() ?? "";
    if (!signingSecret) {
      return c.json({ error: "SLACK_SIGNING_SECRET is not configured" }, 503);
    }
    const rawBody = await c.req.text();
    const okSig = verifySlackSignature({
      signingSecret,
      rawBody,
      timestampHeader: c.req.header("X-Slack-Request-Timestamp"),
      signatureHeader: c.req.header("X-Slack-Signature"),
    });
    if (!okSig) {
      return c.json({ error: "invalid Slack signature" }, 401);
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return c.json({ error: "invalid JSON payload" }, 400);
    }

    if (payload.type === "url_verification") {
      return c.json({ challenge: String(payload.challenge ?? "") }, 200);
    }

    const eventId = typeof payload.event_id === "string" ? payload.event_id.trim() : "";
    if (!eventId) {
      return c.json({ ok: true, ignored: "missing_event_id" }, 200);
    }

    // Atomic Redis deduplication (ignores Slack 3s timeout retries).
    const firstSeen = await deps.redis.set(`slack:evt:${eventId}`, "1", "EX", 300, "NX");
    if (firstSeen !== "OK") {
      return c.json({ ok: true, deduped: true }, 200);
    }

    const event =
      payload.event && typeof payload.event === "object"
        ? (payload.event as Record<string, unknown>)
        : null;
    if (
      !event ||
      (event.type !== "app_mention" && event.type !== "message") ||
      Boolean(event.bot_id) ||
      event.subtype === "bot_message"
    ) {
      return c.json({ ok: true, ignored: "non_user_event" }, 200);
    }

    const rawText = String(event.text ?? "")
      .replace(/<@[A-Z0-9]+>/g, "")
      .trim();
    const channelId = String(event.channel ?? "").trim();
    const threadTs = String(event.thread_ts ?? event.ts ?? "").trim();
    if (!rawText || !channelId) {
      return c.json({ ok: true, ignored: "empty_text" }, 200);
    }

    dispatchAsync({
      provider: "slack",
      eventId,
      requestedBotId: c.req.query("botId"),
      threadKey: `${channelId}:${threadTs || "root"}`,
      threadTitle: `Slack ${channelId}`,
      prompt: rawText,
      replyTarget: {
        provider: "slack",
        channelId,
        ...(threadTs ? { threadTs } : {}),
      },
    });

    return c.json({ ok: true, queued: true }, 200);
  });

  app.post("/v1/channels/teams/messages", async (c) => {
    const webhookSecret = process.env.TEAMS_WEBHOOK_SECRET?.trim() ?? "";
    if (!webhookSecret) {
      return c.json({ error: "TEAMS_WEBHOOK_SECRET is not configured" }, 503);
    }
    const rawBody = await c.req.text();
    const okSig = verifyTeamsSignature({
      webhookSecret,
      rawBody,
      authorizationHeader: c.req.header("Authorization"),
    });
    if (!okSig) {
      return c.json({ error: "invalid Teams authorization" }, 401);
    }

    let activity: Record<string, unknown>;
    try {
      activity = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return c.json({ error: "invalid JSON payload" }, 400);
    }

    if (activity.type !== "message") {
      return c.json({ ok: true, ignored: "non_message_activity" }, 200);
    }

    const activityId = typeof activity.id === "string" ? activity.id.trim() : "";
    if (!activityId) {
      return c.json({ ok: true, ignored: "missing_activity_id" }, 200);
    }

    const firstSeen = await deps.redis.set(`teams:evt:${activityId}`, "1", "EX", 300, "NX");
    if (firstSeen !== "OK") {
      return c.json({ ok: true, deduped: true }, 200);
    }

    const rawText = String(activity.text ?? "")
      .replace(/<at>[^<]*<\/at>/gi, "")
      .trim();
    const convObj =
      activity.conversation && typeof activity.conversation === "object"
        ? (activity.conversation as { id?: unknown; name?: unknown })
        : null;
    const channelId = String(convObj?.id ?? "").trim();
    const serviceUrl = typeof activity.serviceUrl === "string" ? activity.serviceUrl.trim() : "";
    if (!rawText || !channelId) {
      return c.json({ ok: true, ignored: "empty_text" }, 200);
    }

    dispatchAsync({
      provider: "teams",
      eventId: activityId,
      requestedBotId: c.req.query("botId"),
      threadKey: channelId,
      threadTitle: `Teams ${String(convObj?.name ?? channelId).slice(0, 40)}`,
      prompt: rawText,
      replyTarget: {
        provider: "teams",
        channelId,
        serviceUrl,
        activityId,
      },
    });

    return c.json({ ok: true, queued: true }, 200);
  });
}
