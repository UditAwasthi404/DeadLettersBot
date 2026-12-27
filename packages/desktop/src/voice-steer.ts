/**
 * Client-side WebAudio RMS + zero-crossing Voice Activity Detection (VAD) and
 * live mid-run voice steering over `/ws` (`voiceUtterance` frames).
 *
 * Emits zero network frames during silence; sends a single `voiceUtterance` frame
 * only when a real speech segment completes.
 */

export interface AudioFrameMetrics {
  rms: number;
  zcr: number;
}

export function computeFrameRmsAndZcr(samples: Float32Array): AudioFrameMetrics {
  if (samples.length === 0) return { rms: 0, zcr: 0 };
  let sumSq = 0;
  let crossings = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i] ?? 0;
    sumSq += s * s;
    if (i > 0) {
      const prev = samples[i - 1] ?? 0;
      if ((prev >= 0 && s < 0) || (prev < 0 && s >= 0)) {
        crossings += 1;
      }
    }
  }
  return {
    rms: Math.sqrt(sumSq / samples.length),
    zcr: crossings / samples.length,
  };
}

export interface VadConfig {
  rmsThreshold: number;
  maxVoiceZcr: number;
  onsetMs: number;
  hangoverMs: number;
}

export const DEFAULT_VAD_CONFIG: VadConfig = {
  rmsThreshold: 0.018,
  maxVoiceZcr: 0.35,
  onsetMs: 120,
  hangoverMs: 450,
};

export interface VadMachineState {
  speaking: boolean;
  candidateSinceMs: number | null;
  speechStartedAtMs: number | null;
  lastVoiceAtMs: number | null;
}

export function createVadState(): VadMachineState {
  return {
    speaking: false,
    candidateSinceMs: null,
    speechStartedAtMs: null,
    lastVoiceAtMs: null,
  };
}

export interface VadTransition {
  state: VadMachineState;
  event: "none" | "speech_start" | "speech_end";
  durationMs: number;
}

export function stepVadState(
  prev: VadMachineState,
  metrics: AudioFrameMetrics,
  nowMs: number,
  config: VadConfig = DEFAULT_VAD_CONFIG,
): VadTransition {
  const isVoiceFrame = metrics.rms >= config.rmsThreshold && metrics.zcr <= config.maxVoiceZcr;

  if (!prev.speaking) {
    if (!isVoiceFrame) {
      return {
        state: { ...prev, candidateSinceMs: null },
        event: "none",
        durationMs: 0,
      };
    }
    const candidateSince = prev.candidateSinceMs ?? nowMs;
    if (nowMs - candidateSince >= config.onsetMs) {
      return {
        state: {
          speaking: true,
          candidateSinceMs: null,
          speechStartedAtMs: candidateSince,
          lastVoiceAtMs: nowMs,
        },
        event: "speech_start",
        durationMs: 0,
      };
    }
    return {
      state: { ...prev, candidateSinceMs: candidateSince },
      event: "none",
      durationMs: 0,
    };
  }

  if (isVoiceFrame) {
    return {
      state: { ...prev, lastVoiceAtMs: nowMs },
      event: "none",
      durationMs: nowMs - (prev.speechStartedAtMs ?? nowMs),
    };
  }

  const silenceForMs = nowMs - (prev.lastVoiceAtMs ?? nowMs);
  if (silenceForMs >= config.hangoverMs) {
    const durationMs = Math.max(
      0,
      (prev.lastVoiceAtMs ?? nowMs) - (prev.speechStartedAtMs ?? nowMs),
    );
    return {
      state: createVadState(),
      event: "speech_end",
      durationMs,
    };
  }

  return {
    state: prev,
    event: "none",
    durationMs: nowMs - (prev.speechStartedAtMs ?? nowMs),
  };
}

export interface VoiceSteerControllerOptions {
  agentId: string;
  getActiveRunId?: () => string | undefined;
  sendFrame: (frame: unknown) => unknown;
  onSpeechStateChange?: (speaking: boolean) => void;
  vadConfig?: Partial<VadConfig>;
}

export interface VoiceSteerController {
  stop: () => void;
  sendTranscriptUtterance: (transcript: string, durationMs?: number) => void;
}

export async function startVoiceSteerController(
  options: VoiceSteerControllerOptions,
): Promise<VoiceSteerController> {
  const config: VadConfig = { ...DEFAULT_VAD_CONFIG, ...options.vadConfig };

  const sendTranscriptUtterance = (transcript: string, durationMs = 0) => {
    const clean = transcript.trim();
    if (!clean) return;
    const runId = options.getActiveRunId?.();
    void options.sendFrame({
      type: "voiceUtterance",
      agentId: options.agentId,
      ...(runId ? { runId } : {}),
      utteranceId: crypto.randomUUID(),
      transcript: clean,
      durationMs,
    });
  };

  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return {
      stop: () => {},
      sendTranscriptUtterance,
    };
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  const audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);

  const buffer = new Float32Array(analyser.fftSize);
  let vadState = createVadState();
  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];

  if (typeof MediaRecorder !== "undefined") {
    try {
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
    } catch {
      recorder = null;
    }
  }

  const flushRecordedUtterance = async (durationMs: number) => {
    if (!recorder || chunks.length === 0) return;
    const mimeType = recorder.mimeType || "audio/webm";
    const blob = new Blob(chunks, { type: mimeType });
    chunks = [];
    if (blob.size < 256 || blob.size > 4 * 1024 * 1024) return;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i += 1) {
      binary += String.fromCharCode(bytes[i] ?? 0);
    }
    const runId = options.getActiveRunId?.();
    void options.sendFrame({
      type: "voiceUtterance",
      agentId: options.agentId,
      ...(runId ? { runId } : {}),
      utteranceId: crypto.randomUUID(),
      audioBase64: btoa(binary),
      mimeType,
      durationMs,
    });
  };

  const pollTimer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(buffer);
    const metrics = computeFrameRmsAndZcr(buffer);
    const step = stepVadState(vadState, metrics, performance.now(), config);
    vadState = step.state;
    if (step.event === "speech_start") {
      chunks = [];
      if (recorder && recorder.state === "inactive") {
        try {
          recorder.start();
        } catch {}
      }
      options.onSpeechStateChange?.(true);
    } else if (step.event === "speech_end") {
      options.onSpeechStateChange?.(false);
      const dur = step.durationMs;
      if (recorder && recorder.state === "recording") {
        recorder.onstop = () => {
          void flushRecordedUtterance(dur);
        };
        try {
          recorder.stop();
        } catch {}
      }
    }
  }, 40);

  return {
    stop: () => {
      window.clearInterval(pollTimer);
      try {
        if (recorder && recorder.state !== "inactive") recorder.stop();
      } catch {}
      for (const track of stream.getTracks()) track.stop();
      void audioCtx.close().catch(() => {});
    },
    sendTranscriptUtterance,
  };
}
