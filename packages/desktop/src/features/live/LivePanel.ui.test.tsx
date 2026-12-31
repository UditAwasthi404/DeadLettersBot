import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LivePanel } from "./LivePanel.tsx";

const track = { kind: "audio", enabled: true, stop: vi.fn() };
const processor = {
  connect: vi.fn(),
  disconnect: vi.fn(),
  onaudioprocess: null as null | ((event: unknown) => void),
};
const audio = () =>
  processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4096) } });
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
let created = 0;
const api = vi.fn(async ({ path }: { path: string; body?: unknown }): Promise<unknown> => {
  if (path.endsWith("/guide")) return { ok: true, interactionId: "id" + ++created };
  return { ok: true, events: [] };
});
const calls = (suffix: string) => api.mock.calls.filter(([r]) => r.path.endsWith("/" + suffix));

beforeEach(() => {
  created = 0;
  track.enabled = true;
  vi.stubGlobal("agentOS", {
    apiRequest: api,
    liveMaskedScreen: async () => ({ ok: true, masked: true, data: "frame" }),
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate = 48000;
      createMediaStreamSource() {
        return { connect: vi.fn() };
      }
      createScriptProcessor() {
        return processor;
      }
      close() {
        return Promise.resolve();
      }
    },
  );
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => ({ getTracks: () => [track] }),
    },
  });
  render(
    <LivePanel baseUrl="http://localhost" token="test" grokPinned={false} onClose={vi.fn()} />,
  );
});
afterEach(() => {
  Reflect.deleteProperty(navigator, "mediaDevices");
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("requires explicit Control mode, uses native frame binding and releases control on Stop", async () => {
  cleanup();
  let stop = (_id: string) => {};
  const proposal = { callId: "one", frameId: "screen1", args: { action: "key", key: "home" } };
  const bridge = {
    arm: vi.fn(async () => "session"),
    frame: vi.fn(async () => ({ ok: true, masked: true, data: "frame", frameId: "screen1" })),
    act: vi.fn(async () => "verified"),
    disarm: vi.fn(async () => {}),
    onStop: (handler: typeof stop) => {
      stop = handler;
      return () => {};
    },
  };
  vi.stubGlobal("agentOS", { apiRequest: api, liveControl: bridge });
  api
    .mockResolvedValueOnce({ ok: true, interactionId: "control" })
    .mockResolvedValueOnce({ events: [] })
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ events: [{ eventType: "function_call", proposal }] });
  render(
    <LivePanel
      controlAgent="master"
      baseUrl="http://localhost"
      token="test"
      grokPinned={true}
      onClose={vi.fn()}
    />,
  );
  click("Control");
  expect(bridge.arm).not.toHaveBeenCalled();
  click("Start Control");
  await waitFor(() => expect(bridge.act).toHaveBeenCalledWith("session", proposal));
  expect(calls("result")[0]?.[0].body).toMatchObject({ outcome: "verified", callId: "one" });
  act(() => stop("session"));
  expect(bridge.disarm).toHaveBeenCalledWith("session");
  expect(track.stop).toHaveBeenCalled();
});

it("pauses the actual microphone, resumes and starts fresh after End", async () => {
  click("Screen On");
  click("Start Guide");
  await screen.findByText("Connected");
  click("Mute mic");
  audio();
  expect(track.enabled).toBe(false);
  click("Unmute mic");
  click("Pause");
  audio();
  expect(calls("media")).toHaveLength(0);
  click("Resume");
  audio();
  expect(calls("media")).toHaveLength(1);
  click("Pause");
  click("End call");
  expect(track.stop).toHaveBeenCalled();
  click("Start again");
  await screen.findByText("Connected");
  audio();
  expect(calls("media").at(-1)?.[0].body).toMatchObject({ interactionId: "id2" });
  click("End call");
  expect(calls("end")).toHaveLength(2);
});

it("shows a retry after an event failure and combines model captions", async () => {
  api
    .mockResolvedValueOnce({ ok: true, interactionId: "first" })
    .mockRejectedValueOnce(new Error("Live disconnected"));
  click("Start Guide");
  await screen.findByText("Live disconnected");
  api.mockResolvedValueOnce({ ok: true, interactionId: "second" }).mockResolvedValueOnce({
    events: [
      { eventType: "output.transcript.delta", text: "Good ", source: "model" },
      { eventType: "output.transcript.delta", text: "morning", source: "model" },
    ],
  });
  click("Retry call");
  await screen.findByText("Good morning");
  click("End call");
});

it("cancels connection without letting a late response hijack the new call", async () => {
  let resolve!: (value: unknown) => void;
  api.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  click("Start Guide");
  await waitFor(() => expect(calls("guide")).toHaveLength(1));
  click("Cancel");
  click("Start again");
  await screen.findByText("Connected");
  await act(async () => resolve({ ok: true, interactionId: "old" }));
  expect(calls("end")[0]?.[0].body).toEqual({ interactionId: "old" });
  expect(button("End call")).toBeEnabled();
  click("End call");
});
