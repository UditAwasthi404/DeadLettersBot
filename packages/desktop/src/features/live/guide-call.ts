import {
  base64ToInt16,
  bytesToBase64,
  downsampleTo16k,
  int16ToFloat,
  pcmBytes,
} from "./live-audio.ts";
import { composeLiveFrame } from "./live-frame.ts";
import type { LiveSources } from "./live-session.ts";

type GuideEvent = {
  proposal?: import("../../live-action.ts").LiveProposal;
  eventType: string;
  data?: string;
  text?: string;
  source?: string;
  transcriptId?: string;
  interrupted?: boolean;
  interim?: boolean;
};

export function liveError(error: unknown) {
  const raw = error instanceof Error ? error.message : "";
  const message = raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  if (/rate limit|429/i.test(message)) return "Live is busy. Wait a minute, then retry.";
  if (/permission|notallowed/i.test(message))
    return "Allow microphone or camera access in settings, or turn that source off.";
  if (/host control is off/i.test(message))
    return "Enable On My PC access or turn off Screen to continue.";
  if (/failed to fetch|network|ECONN/i.test(message))
    return "Lost connection to the server. Check your connection and retry.";
  return message.slice(0, 180) || "The call stopped. Try connecting again.";
}

// All asynchronous callbacks belong to one call, never to a reusable global stream.
export class GuideCall {
  private closed = false;
  private id = "";
  private stream?: MediaStream;
  private camera?: HTMLVideoElement;
  private context?: AudioContext;
  private processor?: ScriptProcessorNode;
  private playback = new Set<AudioBufferSourceNode>();
  private playAt = 0;
  private polling?: ReturnType<typeof setTimeout>;
  private framing?: ReturnType<typeof setTimeout>;
  private deadline?: ReturnType<typeof setTimeout>;
  private paused = false;
  private muted = false;
  private quiet = false;
  private revision = 0;
  private transcript = "";
  private transcriptId?: string;
  private audioQueue: string[] = [];
  private sending = false;
  private controlId = "";
  private unsubscribe?: () => void;
  private acting = false;

  constructor(
    private sources: LiveSources,
    private request: (route: string, body: object) => Promise<unknown>,
    private caption: (text: string) => void,
    private failed: (reason: string) => void,
    private warning: (text: string) => void,
    private controlAgent?: string,
  ) {}

  private fail = (error: unknown) => {
    if (this.closed) return;
    this.close();
    this.failed(liveError(error));
  };

  private end(id: string) {
    void this.request("end", { interactionId: id }).catch(() => {});
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribe?.();
    if (this.controlId) void window.agentOS.liveControl?.disarm(this.controlId).catch(() => {});
    clearTimeout(this.deadline);
    clearTimeout(this.polling);
    clearTimeout(this.framing);
    this.audioQueue = [];
    this.flush();
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
    }
    if (this.camera) this.camera.srcObject = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    void this.context?.close().catch(() => {});
    if (this.id) this.end(this.id);
  }

  private flush() {
    for (const node of this.playback) node.stop();
    this.playback.clear();
    this.playAt = 0;
  }

  turnOffCamera() {
    this.revision++;
    this.sources = { ...this.sources, camera: false };
    if (this.camera) this.camera.srcObject = null;
    this.camera = undefined;
    this.stream?.getVideoTracks().forEach((track) => track.stop());
    if (!this.sources.screen) clearTimeout(this.framing);
    this.warning("");
  }

  setControls(paused: boolean, muted: boolean, quiet: boolean) {
    if (paused !== this.paused) this.revision++;
    this.paused = paused;
    this.muted = muted;
    this.quiet = quiet;
    if (paused || quiet) this.flush();
    if (paused || muted) this.audioQueue = [];
    this.stream?.getTracks().forEach((track) => {
      track.enabled = !paused && !(track.kind === "audio" && muted);
    });
    if (!paused && this.context?.state === "suspended") void this.context.resume().catch(this.fail);
  }

  private play(data: string) {
    const context = this.context;
    if (!context || this.quiet) return;
    const samples = int16ToFloat(base64ToInt16(data));
    if (!samples.length) return;
    const buffer = context.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    node.onended = () => this.playback.delete(node);
    this.playback.add(node);
    this.playAt = Math.max(context.currentTime, this.playAt);
    node.start(this.playAt);
    this.playAt += buffer.duration;
  }

  private receive(event: GuideEvent) {
    if (event.eventType === "error" || event.eventType === "interaction.completed") {
      throw new Error("Gemini ended the connection. Start a new call.");
    }
    if (this.paused) return;
    if (event.interrupted || event.eventType === "output.interrupted") {
      if (this.acting) this.fail(new Error("Interrupted. Control stopped."));
      this.flush();
      this.transcript = "";
      this.caption("");
      return;
    }
    if (event.proposal && this.controlId && !this.acting && !event.interim && !event.interrupted) {
      const proposal = event.proposal;
      this.acting = true;
      void (async () => {
        try {
          const outcome = await window.agentOS.liveControl!.act(this.controlId, proposal);
          if (this.closed) return;
          await this.request("result", {
            interactionId: this.id,
            callId: proposal.callId,
            outcome,
          });
          if (outcome !== "verified")
            this.fail(
              new Error(
                outcome === "blocked"
                  ? "Action blocked or screen changed. Check the target before retrying."
                  : "Could not verify the action. Check the result before retrying.",
              ),
            );
        } catch (error) {
          this.fail(error);
        } finally {
          this.acting = false;
        }
      })();
    }
    if (event.eventType === "output.audio.append" && event.data) this.play(event.data);
    if (event.source && !["model", "assistant"].includes(event.source)) return;
    if (event.eventType === "output.transcript.start") this.transcript = "";
    if (event.eventType !== "output.transcript.delta" || !event.text) return;
    if (event.transcriptId && event.transcriptId !== this.transcriptId) this.transcript = "";
    this.transcriptId = event.transcriptId;
    const text = (this.transcript + event.text).slice(-1200);
    if (!event.interim) this.transcript = text;
    this.caption(text);
  }

  private poll = async () => {
    if (this.closed) return;
    const revision = this.revision;
    try {
      const result = (await this.request("events", { interactionId: this.id })) as {
        events?: GuideEvent[];
      };
      if (this.closed) return;
      if (!Array.isArray(result?.events)) throw new Error("Live disconnected. Start a new call.");
      if (revision === this.revision)
        for (const event of result.events) {
          if (this.closed) return;
          this.receive(event);
        }
      this.polling = setTimeout(this.poll, 180);
    } catch (error) {
      this.fail(error);
    }
  };

  private async sendAudio() {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.audioQueue.length && !this.closed && !this.muted && !this.paused) {
        await this.request("media", {
          interactionId: this.id,
          kind: "audio",
          source: "mic",
          data: this.audioQueue.shift(),
        });
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.sending = false;
    }
  }

  private frame = async () => {
    if (this.closed) return;
    const revision = this.revision;
    const started = Date.now();
    try {
      if (this.paused || this.acting) return;
      const capture = this.controlId
        ? await window.agentOS.liveControl!.frame(this.controlId)
        : this.sources.screen
          ? await window.agentOS.liveMaskedScreen?.()
          : null;
      if (this.controlId && !capture) return;
      if (this.closed || revision !== this.revision) return;
      if (this.sources.screen && (!capture?.ok || !capture.masked)) {
        this.warning(
          capture && !capture.ok
            ? liveError(new Error(capture.error))
            : "Screen capture unavailable.",
        );
        return;
      }
      let data = capture?.ok ? capture.data : "";
      const camera = this.camera;
      if (camera?.videoWidth) {
        const layout = composeLiveFrame(this.sources);
        const canvas = document.createElement("canvas");
        canvas.width = layout.width;
        canvas.height = layout.height;
        const ctx = canvas.getContext("2d");
        if (!ctx || !layout.camera) throw new Error("Camera preview unavailable.");
        if (data) {
          const image = new Image();
          image.src = "data:image/jpeg;base64," + data;
          await image.decode();
          ctx.drawImage(image, 0, 0, layout.screen.width, layout.screen.height);
        }
        const r = layout.camera;
        const scale = Math.min(r.width / camera.videoWidth, r.height / camera.videoHeight);
        const w = camera.videoWidth * scale,
          h = camera.videoHeight * scale;
        ctx.drawImage(camera, r.x + (r.width - w) / 2, r.y + (r.height - h) / 2, w, h);
        ctx.fillStyle = "white";
        ctx.font = "16px sans-serif";
        ctx.fillText("Camera", r.x + 8, 20);
        for (const quality of [0.7, 0.5, 0.3]) {
          data = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
          if (data.length <= 180000) break;
        }
      }
      if (this.closed || revision !== this.revision) return;
      if (!data || data.length > 180000) {
        this.warning("Video frame unavailable. Retrying…");
        return;
      }
      await this.request("media", {
        interactionId: this.id,
        kind: "video",
        source: this.sources.screen ? "screen" : "camera",
        ...(capture && "frameId" in capture ? { frameId: capture.frameId } : {}),
        data,
        masked: true,
      });
      if (!this.closed && revision === this.revision) this.warning("");
    } catch (error) {
      this.fail(error);
    } finally {
      if (!this.closed && (this.sources.screen || this.sources.camera))
        this.framing = setTimeout(this.frame, Math.max(100, 1000 - (Date.now() - started)));
    }
  };

  async start() {
    this.deadline = setTimeout(
      () => this.fail(new Error("Connection timed out. Try again.")),
      35000,
    );
    try {
      const context = new AudioContext();
      this.context = context;
      if (context.state === "suspended") await context.resume();
      if (this.closed) return false;
      if (this.sources.camera || this.sources.mic) {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: this.sources.camera,
          audio: this.sources.mic,
        });
        if (this.closed) {
          stream.getTracks().forEach((track) => track.stop());
          return false;
        }
        this.stream = stream;
        for (const track of stream.getTracks()) {
          track.onended = () =>
            this.fail(new Error("Device disconnected. Check your devices and retry."));
        }
        if (this.sources.camera) {
          this.camera = document.createElement("video");
          this.camera.muted = true;
          this.camera.srcObject = stream;
          await this.camera.play();
        }
      }
      if (this.closed) return false;
      if (
        this.controlAgent &&
        (!this.sources.screen ||
          !this.sources.mic ||
          this.sources.camera ||
          !window.agentOS.liveControl)
      )
        throw new Error("Control requires the primary screen and microphone only.");
      const result = (await this.request(this.controlAgent ? "control" : "guide", {})) as {
        ok: boolean;
        interactionId?: string;
        error?: string;
      };
      if (this.closed) {
        if (result?.interactionId) this.end(result.interactionId);
        return false;
      }
      if (!result?.ok || !result.interactionId)
        throw new Error(result?.error || "Live could not connect.");
      this.id = result.interactionId;
      if (this.controlAgent) {
        const bridge = window.agentOS.liveControl!;
        const id = await bridge.arm(this.controlAgent);
        if (this.closed) {
          await bridge.disarm(id);
          return false;
        }
        this.controlId = id;
        this.unsubscribe = bridge.onStop((stopped) => {
          if (stopped === id) this.fail(new Error("Control ended. Start a new call to resume."));
        });
      }
      if (this.sources.mic && this.stream) {
        const source = context.createMediaStreamSource(this.stream);
        const processor = context.createScriptProcessor(4096, 1, 1);
        this.processor = processor;
        processor.onaudioprocess = (event) => {
          if (this.closed || this.paused || this.muted) return;
          const samples = downsampleTo16k(event.inputBuffer.getChannelData(0), context.sampleRate);
          if (this.audioQueue.length >= 8) this.audioQueue.shift();
          this.audioQueue.push(bytesToBase64(pcmBytes(samples)));
          void this.sendAudio();
        };
        source.connect(processor);
        processor.connect(context.destination);
      }
      clearTimeout(this.deadline);
      void this.poll();
      if (this.sources.screen || this.sources.camera) void this.frame();
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }
}
