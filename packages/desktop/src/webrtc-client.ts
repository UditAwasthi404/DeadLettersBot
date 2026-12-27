import type { RtcAnswerFrame, RtcIceFrame } from "@agentos/shared";

export interface WebRtcVmClientOptions {
  agentId: string;
  sendFrame: (frame: unknown) => unknown;
  subscribeFrames: (handler: (frame: unknown) => void) => () => void;
  onStream: (stream: MediaStream) => void;
  onFallback: (reason: string) => void;
  timeoutMs?: number;
}

export interface WebRtcVmClient {
  close: () => void;
}

/**
 * Negotiates a low-latency WebRTC receive-only video session for a bot VM over the
 * gateway WebSocket (`rtcOffer` / `rtcAnswer` / `rtcIce`) and falls back cleanly to
 * the existing `rfb.ts` canvas path if WebRTC is disabled or ICE fails.
 */
export function connectWebRtcVmStream(options: WebRtcVmClientOptions): WebRtcVmClient {
  if (typeof RTCPeerConnection === "undefined") {
    options.onFallback("webrtc_unsupported");
    return { close: () => {} };
  }

  const sessionId = crypto.randomUUID();
  const pc = new RTCPeerConnection({ iceServers: [] });
  let closed = false;
  let settled = false;

  const failToRfb = (reason: string) => {
    if (closed || settled) return;
    settled = true;
    cleanup();
    options.onFallback(reason);
  };

  const timer = window.setTimeout(() => {
    failToRfb("negotiation_timeout");
  }, options.timeoutMs ?? 2_500);

  const stopFrames = options.subscribeFrames((raw) => {
    if (closed || !raw || typeof raw !== "object") return;
    const frame = raw as Partial<RtcAnswerFrame & RtcIceFrame>;
    if (frame.agentId !== options.agentId || frame.sessionId !== sessionId) return;

    if (frame.type === "rtcAnswer") {
      if (!frame.ok || !frame.sdp) {
        failToRfb(frame.reason || "server_requested_rfb_fallback");
        return;
      }
      void pc
        .setRemoteDescription({ type: "answer", sdp: frame.sdp })
        .catch(() => failToRfb("invalid_remote_sdp"));
    } else if (frame.type === "rtcIce" && frame.candidate) {
      void pc.addIceCandidate(frame.candidate).catch(() => {});
    }
  });

  pc.ontrack = (ev) => {
    if (closed) return;
    const stream = ev.streams[0] ?? new MediaStream([ev.track]);
    settled = true;
    window.clearTimeout(timer);
    options.onStream(stream);
  };

  pc.onicecandidate = (ev) => {
    if (closed) return;
    void options.sendFrame({
      type: "rtcIce",
      agentId: options.agentId,
      sessionId,
      candidate: ev.candidate
        ? {
            candidate: ev.candidate.candidate,
            sdpMid: ev.candidate.sdpMid,
            sdpMLineIndex: ev.candidate.sdpMLineIndex,
          }
        : null,
    });
  };

  pc.onconnectionstatechange = () => {
    if (
      pc.connectionState === "failed" ||
      pc.connectionState === "disconnected" ||
      pc.connectionState === "closed"
    ) {
      if (!closed) {
        settled = false;
        failToRfb(`rtc_${pc.connectionState}`);
      }
    }
  };

  const cleanup = () => {
    window.clearTimeout(timer);
    stopFrames();
    try {
      pc.close();
    } catch {}
  };

  void (async () => {
    try {
      pc.addTransceiver("video", { direction: "recvonly" });
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (closed || !offer.sdp) return;
      await options.sendFrame({
        type: "rtcOffer",
        agentId: options.agentId,
        sessionId,
        sdp: offer.sdp,
      });
    } catch {
      failToRfb("offer_failed");
    }
  })();

  return {
    close: () => {
      closed = true;
      cleanup();
    },
  };
}
