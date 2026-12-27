#!/usr/bin/env node
/**
 * Cgroup-safe VM stream & 1-frame JPEG ring-buffer sidecar (Phase 4.1).
 *
 * Guardrails for 2 GB container cgroup limit:
 *  - ffmpeg capped at `-threads 1 -preset ultrafast -tune zerolatency -b:v 800k -maxrate 1000k`
 *  - Dynamic FPS throttle: 20 fps during active X11 frame changes, 4 fps after >1s idle
 *  - Bounded 1-frame in-memory ring buffer stamped with monotonic `{ damageSeq, capturedAtMs }`
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const displayNum = Number.parseInt(process.argv[2] ?? "99", 10);
const port = Number.parseInt(process.argv[3] ?? String(7900 + displayNum), 10);
const botId = process.argv[4] ?? "default";
const display = `:${Number.isFinite(displayNum) ? displayNum : 99}`;

export const FFMPEG_CGROUP_SAFE_ARGS = [
  "-threads",
  "1",
  "-preset",
  "ultrafast",
  "-tune",
  "zerolatency",
  "-b:v",
  "800k",
  "-maxrate",
  "1000k",
  "-bufsize",
  "1000k",
];

export function selectTargetFps(nowMs, lastDamageAtMs) {
  return nowMs - lastDamageAtMs <= 1_000 ? 20 : 4;
}

export function isRingFrameFresh(ringFrame, preActionDamageSeq, actionDoneAtMs) {
  if (!ringFrame || typeof ringFrame.damageSeq !== "number") return false;
  return (
    ringFrame.damageSeq > preActionDamageSeq &&
    ringFrame.capturedAtMs >= actionDoneAtMs &&
    Boolean(ringFrame.jpegBase64)
  );
}

let damageSeq = 0;
let lastFrameHash = "";
let lastDamageAtMs = Date.now();
let currentFps = 20;
let latestFrame = null;
let ffmpegProc = null;

function ingestJpegFrame(jpegBuffer) {
  if (!jpegBuffer || jpegBuffer.length < 64 || jpegBuffer.length > 2_097_152) return;
  const now = Date.now();
  const digest = createHash("sha1").update(jpegBuffer).digest("hex");
  if (digest !== lastFrameHash) {
    lastFrameHash = digest;
    damageSeq += 1;
    lastDamageAtMs = now;
  }
  latestFrame = {
    damageSeq,
    capturedAtMs: now,
    bytes: jpegBuffer.length,
    jpegBase64: jpegBuffer.toString("base64"),
  };
  try {
    const tmpMeta = `/tmp/agentos-ring-${botId}.json.tmp`;
    const metaPath = `/tmp/agentos-ring-${botId}.json`;
    writeFileSync(
      tmpMeta,
      JSON.stringify({
        damageSeq: latestFrame.damageSeq,
        capturedAtMs: latestFrame.capturedAtMs,
        bytes: latestFrame.bytes,
        jpegBase64: latestFrame.jpegBase64,
      }),
    );
    renameSync(tmpMeta, metaPath);
  } catch {
    // Non-fatal if /tmp is read-only in unit tests.
  }
}

function startCapturePipeline(fps) {
  if (ffmpegProc) {
    try {
      ffmpegProc.kill("SIGTERM");
    } catch {}
    ffmpegProc = null;
  }
  currentFps = fps;
  const args = [
    "-loglevel",
    "error",
    "-f",
    "x11grab",
    "-framerate",
    String(fps),
    "-video_size",
    process.env.AGENTOS_DISPLAY_SIZE || "1280x720",
    "-i",
    display,
    "-threads",
    "1",
    "-f",
    "image2pipe",
    "-vcodec",
    "mjpeg",
    "-q:v",
    "6",
    "pipe:1",
  ];
  const child = spawn("ffmpeg", args, {
    env: { ...process.env, DISPLAY: display },
    stdio: ["ignore", "pipe", "ignore"],
  });
  ffmpegProc = child;

  let carry = Buffer.alloc(0);
  const SOI = Buffer.from([0xff, 0xd8]);
  const EOI = Buffer.from([0xff, 0xd9]);

  child.stdout?.on("data", (chunk) => {
    carry = carry.length === 0 ? chunk : Buffer.concat([carry, chunk]);
    if (carry.length > 4_194_304) {
      carry = carry.subarray(carry.length - 1_048_576);
    }
    while (true) {
      const start = carry.indexOf(SOI);
      if (start < 0) {
        carry = Buffer.alloc(0);
        break;
      }
      const end = carry.indexOf(EOI, start + 2);
      if (end < 0) {
        if (start > 0) carry = carry.subarray(start);
        break;
      }
      const frame = carry.subarray(start, end + 2);
      carry = carry.subarray(end + 2);
      ingestJpegFrame(frame);
    }
  });

  child.on("exit", () => {
    if (ffmpegProc === child) ffmpegProc = null;
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString("utf8");
      if (body.length > 131_072) {
        reject(new Error("payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("agentos-stream.mjs")
) {
  if (process.env.AGENTOS_STREAM_NO_CAPTURE !== "1") {
    startCapturePipeline(20);
    setInterval(() => {
      const desired = selectTargetFps(Date.now(), lastDamageAtMs);
      if (desired !== currentFps || !ffmpegProc) {
        startCapturePipeline(desired);
      }
    }, 1_000).unref();
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json; charset=utf-8");

    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200);
      res.end(
        JSON.stringify({
          ok: true,
          fps: currentFps,
          damageSeq,
          capturedAtMs: latestFrame?.capturedAtMs ?? null,
        }),
      );
      return;
    }

    if (req.method === "GET" && url.pathname === "/v1/frame/latest") {
      const afterSeq = Number.parseInt(url.searchParams.get("afterSeq") ?? "0", 10) || 0;
      const sinceMs = Number.parseInt(url.searchParams.get("sinceMs") ?? "0", 10) || 0;
      const fresh = isRingFrameFresh(latestFrame, afterSeq, sinceMs);
      res.writeHead(200);
      res.end(
        JSON.stringify({
          ok: true,
          fresh,
          damageSeq: latestFrame?.damageSeq ?? 0,
          capturedAtMs: latestFrame?.capturedAtMs ?? 0,
          ...(fresh && latestFrame ? { jpegBase64: latestFrame.jpegBase64 } : {}),
        }),
      );
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/rtc/offer") {
      try {
        const body = await readJsonBody(req);
        const upstream = process.env.AGENTOS_WEBRTC_UPSTREAM_URL;
        if (upstream) {
          const r = await fetch(`${upstream.replace(/\/$/, "")}/offer`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...body, ffmpegArgs: FFMPEG_CGROUP_SAFE_ARGS }),
          });
          if (r.ok) {
            const answer = await r.json();
            res.writeHead(200);
            res.end(JSON.stringify({ ok: true, sdp: answer.sdp }));
            return;
          }
        }
        res.writeHead(200);
        res.end(
          JSON.stringify({
            ok: false,
            fallback: "rfb",
            reason: "webrtc_media_bridge_unconfigured",
          }),
        );
      } catch (err) {
        res.writeHead(400);
        res.end(
          JSON.stringify({
            ok: false,
            fallback: "rfb",
            reason: err instanceof Error ? err.message : "bad_offer",
          }),
        );
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/rtc/ice") {
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ ok: false, error: "not_found" }));
  });

  server.listen(port, "0.0.0.0");
}
