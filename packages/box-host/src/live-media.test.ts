import { describe, expect, test } from "bun:test";
import { LiveMediaHub, type LiveSocket, liveTrafficBudget } from "./live-media.ts";

function fakeSocket() {
  const sent: string[] = [];
  let message: ((data: string) => void) | null = null;
  let open: (() => void) | null = null;
  let close: (() => void) | null = null;
  const messages: Array<(data: string) => void> = [];
  const socket: LiveSocket = {
    send: (data) => sent.push(data),
    close: () => close?.(),
    onMessage: (handler) => {
      messages.push(handler);
      message = handler;
    },
    onOpen: (handler) => {
      open = handler;
    },
    onClose: (handler) => {
      close = handler;
    },
  };
  return {
    socket,
    sent,
    open: () => open?.(),
    message: (data: string) => {
      for (const handler of messages) handler(data);
    },
  };
}

describe("live media hub", () => {
  test("Live Control binds every proposal to one account, call and fresh screen", async () => {
    const fake = fakeSocket();
    let now = 10000;
    const env = {
      AGENTOS_GEMINI_LIVE: "1",
      GEMINI_API_KEY: "test",
      AGENTOS_GEMINI_LIVE_CONTROL: "1",
    };
    const hub = new LiveMediaHub(
      env,
      () => fake.socket,
      () => now,
    );
    const ready = hub.attach("id", "owner", true);
    fake.open();
    fake.message(JSON.stringify({ event_type: "interaction.connected" }));
    expect(await ready).toEqual({ ok: true });
    const frame = () =>
      hub.accept(
        "id",
        { kind: "video", source: "screen", masked: true, data: "frame" },
        "owner",
        "f",
      );
    const propose = (id: string, extra = {}) =>
      fake.message(
        JSON.stringify({
          event_type: "function_call",
          call_id: id,
          name: "desktop_action",
          arguments: { action: "click", x: 150, y: 750 },
          ...extra,
        }),
      );
    propose("no-frame");
    frame();
    propose("partial", { status: "partial" });
    propose("wrong", { name: "run" });
    expect(hub.drain("id", "owner")).toEqual([]);
    propose("first");
    propose("first");
    propose("parallel");
    expect(hub.drain("id", "other")).toHaveLength(0);
    const replies = hub.drain("id", "owner");
    expect(replies).toHaveLength(1);
    expect(replies[0]?.proposal).toMatchObject({
      callId: "first",
      frameId: "f",
      args: { action: "click" },
    });
    expect(hub.result("id", "other", "first", "verified")).toBe(false);
    expect(hub.result("id", "owner", "first", "verified")).toBe(true);
    expect(hub.result("id", "owner", "first", "verified")).toBe(false);
    now += 1200;
    frame();
    propose("first");
    propose("interrupted");
    fake.message(JSON.stringify({ event_type: "output.interrupted" }));
    expect(hub.drain("id", "owner").some((e) => e.proposal)).toBe(false);
    now += 1200;
    frame();
    now += 5000;
    propose("stale");
    expect(hub.drain("id", "owner")).toEqual([]);
    hub.end("id", "owner");
  });
  test("a minute of audio, video and polling cannot starve restart or teardown", () => {
    const counts = new Map<string, number>();
    function send(path: string, n: number) {
      const { bucket, limit } = liveTrafficBudget("POST", "/v1/live/" + path) ?? {
        bucket: "api-rate",
        limit: 120,
      };
      const total = (counts.get(bucket) ?? 0) + n;
      counts.set(bucket, total);
      return total <= limit;
    }
    expect(send("guide", 1)).toBe(true);
    expect(send("media", Math.ceil((96000 / 4096) * 60) + 60)).toBe(true);
    expect(send("events", 334)).toBe(true);
    expect(send("media", 1800)).toBe(false);
    expect(send("end", 1)).toBe(true);
    expect(send("guide", 1)).toBe(true);
    expect(liveTrafficBudget("GET", "/v1/live/media")).toBeUndefined();
    expect(liveTrafficBudget("POST", "/v1/live/guide")).toBeUndefined();
  });

  test("server close invalidates a call, and a new socket can connect", async () => {
    let fake = fakeSocket();
    const hub = new LiveMediaHub(
      { AGENTOS_GEMINI_LIVE: "1", GEMINI_API_KEY: "test" },
      () => fake.socket,
    );
    for (const id of ["first", "retry"]) {
      fake = fakeSocket();
      const ready = hub.attach(id, "owner");
      fake.open();
      fake.message(JSON.stringify({ event_type: "interaction.connected" }));
      expect(await ready).toEqual({ ok: true });
      expect(hub.connected(id, "other")).toBe(false);
      expect(hub.connected(id, "owner")).toBe(true);
      fake.socket.close();
      expect(hub.connected(id, "owner")).toBe(false);
      expect(hub.accept(id, { kind: "audio", source: "mic", data: "abc" }, "owner")).toMatchObject({
        status: 409,
      });
    }
  });
  test("stays off unless the flag is exactly 1", async () => {
    const hub = new LiveMediaHub({}, () => {
      throw new Error("should not open");
    });
    const result = await hub.attach("interactions/demo");
    expect(result).toEqual({ ok: false, status: 404, error: "live mode is off" });
  });

  test("rejects an unmasked screen frame and drops video faster than 1 FPS", async () => {
    const fake = fakeSocket();
    let now = 1_000;
    const hub = new LiveMediaHub(
      { AGENTOS_GEMINI_LIVE: "1", GEMINI_API_KEY: "secret-live-key" },
      (_url, key) => {
        expect(key).toBe("secret-live-key");
        return fake.socket;
      },
      () => now,
    );
    const attaching = hub.attach("interactions/demo");
    fake.open();
    fake.message(JSON.stringify({ event_type: "interaction.connected" }));
    expect(await attaching).toEqual({ ok: true });
    expect(fake.sent.join("")).not.toContain("secret-live-key");

    expect(
      hub.accept("interactions/demo", {
        kind: "video",
        source: "screen",
        data: "abc",
        masked: false,
      }),
    ).toMatchObject({ ok: false, status: 400 });

    expect(
      hub.accept("interactions/demo", {
        kind: "video",
        source: "screen",
        data: "frame-1",
        masked: true,
      }),
    ).toEqual({ ok: true });
    now = 1_200;
    expect(
      hub.accept("interactions/demo", {
        kind: "video",
        source: "screen",
        data: "frame-2",
        masked: true,
      }),
    ).toEqual({ ok: true });
    const videos = fake.sent.filter((item) => item.includes("input.video.append"));
    expect(videos).toHaveLength(1);
    expect(videos[0]).toContain("frame-1");
    expect(videos[0]).not.toContain("frame-2");
  });

  test("returns spoken audio and captions only to the owning account", async () => {
    const fake = fakeSocket();
    const hub = new LiveMediaHub(
      { AGENTOS_GEMINI_LIVE: "1", GEMINI_API_KEY: "secret-live-key" },
      () => fake.socket,
    );
    const attaching = hub.attach("interactions/demo", "account-a");
    fake.open();
    fake.message(JSON.stringify({ event_type: "interaction.connected" }));
    await attaching;
    fake.message(JSON.stringify({ event_type: "output.audio.append", data: "pcm-out" }));
    fake.message(
      JSON.stringify({ event_type: "output.transcript.delta", text: "hello", source: "model" }),
    );
    expect(hub.drain("interactions/demo", "account-b")).toEqual([]);
    expect(hub.drain("interactions/demo", "account-a")).toEqual([
      { eventType: "output.audio.append", data: "pcm-out" },
      { eventType: "output.transcript.delta", text: "hello", source: "model", status: "interim" },
    ]);
    expect(
      hub.accept(
        "interactions/demo",
        { kind: "audio", source: "mic", data: "pcm-in" },
        "account-b",
      ),
    ).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  test("guide refuses a function call without dispatching", async () => {
    const fake = fakeSocket();
    const hub = new LiveMediaHub(
      { AGENTOS_GEMINI_LIVE: "1", GEMINI_API_KEY: "secret-live-key" },
      () => fake.socket,
    );
    const attaching = hub.attach("interactions/demo");
    fake.open();
    fake.message(JSON.stringify({ event_type: "interaction.connected" }));
    await attaching;
    fake.message(JSON.stringify({ event_type: "function_call", call_id: "call-1", name: "click" }));
    expect(hub.refusedTools("interactions/demo")).toBe(1);
    expect(fake.sent.some((item) => item.includes("guide mode does not dispatch"))).toBe(true);
  });

  test("records interruption and transcript ids without dispatching a partial reply", async () => {
    const fake = fakeSocket();
    const hub = new LiveMediaHub(
      { AGENTOS_GEMINI_LIVE: "1", GEMINI_API_KEY: "secret-live-key" },
      () => fake.socket,
    );
    const attaching = hub.attach("interactions/demo");
    fake.open();
    fake.message(JSON.stringify({ event_type: "interaction.connected" }));
    await attaching;
    fake.message(
      JSON.stringify({
        event_type: "output.transcript.delta",
        text: "The button says LEM",
        source: "model",
        transcript_id: "t-partial",
      }),
    );
    fake.message(JSON.stringify({ event_type: "output.interrupted", transcript_id: "t-partial" }));
    fake.message(
      JSON.stringify({
        event_type: "function_call",
        call_id: "call-partial",
        name: "click",
        interrupted: true,
      }),
    );
    const events = hub.drain("interactions/demo");
    expect(events.some((event) => event.interrupted && event.transcriptId === "t-partial")).toBe(
      true,
    );
    expect(hub.refusedTools("interactions/demo")).toBe(1);
  });
});
