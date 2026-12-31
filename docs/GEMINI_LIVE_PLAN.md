# Gemini Live for On My PC, Local VM and Cloud VM

Extend the existing Guide and media implementation into two-way voice with screen and webcam, plus separately authorized control. Keep the existing chat, dictation and standard On-PC paths usable independently.

## Live Control rollout

Control now has its own authenticated session route and desktop permission prompt. Set AGENTOS_GEMINI_LIVE=1 and AGENTOS_GEMINI_LIVE_CONTROL=1 on the gateway. Rebuild the desktop and relaunch it with AGENTOS_GEMINI_LIVE=1. Select the master bot, enable On My PC and choose Live → Control → Start Control. Only approve while supervising. The app minimizes after approval. Use the Stop chip, physical takeover or double Escape to stop. Start a new call to resume. On the first try, leave an empty test document in front beneath the bot.

Control uses the primary Windows display and microphone. Camera stays in Guide. The authenticated gateway offers one desktop_action tool, returns its proposal to the owning call and receives a verified, unverified or blocked outcome. Only the Windows main process handles proposals via the HostComputer session. This path does not create a normal chat runner turn. It excludes shell, clipboard paste, Enter, submissions through typing and batches. It enables all native confirmation categories and stops on an unverified effect or a required approval. A deny rule disables Live control conservatively. The gate uses the latest submitted frame at proposal time. The API does not prove the exact frame the model used. Foreground, display, age and pointer patch checks reduce the risk of stale input. Always supervise.

Run `bun bench/live-control-windows.ts --fixture` on Windows for scripted function calls against isolated WinForms controls. Run `bun bench/live-control-windows.ts` with Gemini API quota for synthetic spoken prompts and real model calls. The fixture targets its own HWNDs via Windows messages. It never drives the personal desktop. The initial real Gemini click passed. Real typing and Home remain unverified after a missing proposal and free-tier exhaustion. Scripted click, type and Home passed. Full Electron-to-native input, takeover and external apps still require interactive guest verification. These instructions supersede earlier design targets below where they differ.

## Configuration and evidence

- Local setup on 2026-12-31 enabled AGENTOS_GEMINI_LIVE=1 in the ignored root .env for Bun and Compose and in the Windows user environment for newly launched Electron processes. The existing GEMINI_API_KEY stays server-side. The preload reads the process environment. Relaunch from a shell inheriting the new value. Rebuild/recreate the backend from current source when Docker is available. Preserve local volumes and any uncommitted container edits first. For Azure inject the key via a secret reference and the flag via service configuration. Never ship the key in the client.
- Local Compose configuration resolved the flag and key presence. On 2026-12-31 a rebuilt `deadlettersbot-box-host-1` had `AGENTOS_GEMINI_LIVE=1` and a present Gemini key. A direct Bun run through [createLiveGuideSession](../packages/box-host/src/live-guide.ts) and [LiveMediaHub](../packages/box-host/src/live-media.ts) received HTTP 200, a connected socket, spoken audio and a transcript matching MANGO (`bench/results/pc-driver-gemini-live-smoke.json`, 12557 ms). The same synthetic Guide path through authenticated `/v1/live/guide` and media endpoints also returned audio and MANGO (`bench/results/pc-driver-gemini-live-gateway-smoke.json`, 10331 ms). Unauthenticated POST returned 401. A synthetic combined frame with LEMON and a camera-rail cue answered a continuous spoken question (`bench/results/pc-driver-gemini-live-combined-smoke.json`). No actual screen, webcam or mic was captured. This does not verify the packaged client, simultaneous physical sources or desktop actions.
- Reproduce with a synthetic button and a 16 kHz mono PCM question asking for its label without including the answer. Send JPEGs at least 1 s apart through the hub, check transcript and audio, close the session. Repeat with different words and a fake camera symbol. The existing bench/pc-driver-gemini-live-probe.ts only tests creation. Repeat through authenticated /v1/live/guide and media endpoints on each deployment.
- The following command passed 23 tests in seven files. Guide rejects actions and [LivePanel](../packages/desktop/src/features/live/LivePanel.tsx) still disables Start Control. Do not remove that gate until end-to-end execution and denial cases pass.

```sh
bun test packages/desktop/src/features/live packages/inference/src/providers/google-live.test.ts packages/box-host/src/live-guide.test.ts packages/box-host/src/live-media.test.ts packages/desktop/src/live-screen.test.ts packages/desktop/src/host-coordinates.test.ts
```

Bind Live to the [resolved placement and ownership epoch](AZURE_EXECUTION_HANDOFF_PLAN.md). Use sandbox frames for VM sessions. End sharing on handoff and require a new consent. Unattended cloud work must survive the loss of a call.

### Combined-source follow-up

The real Gemini backend received a synthetic 1280 × 720 composite with LEMON on a blue screen button and a red circle in the camera rail. Both trials with two spoken sentences failed the full-answer assertion. One transcript showed an incomplete first answer followed by the correct camera answer. A single continuous spoken question passed with both answers and audio. These are three exploratory trials with simulated sources. Cause is unconfirmed. Preserve both prompt variants as regression cases. Capture output.interrupted, transcript IDs, source and final/interim status in the test observer, distinguish user speech from model output and verify end-of-turn handling. Never dispatch a partial spoken proposal.

## 1. Model and session contract

Start with [Gemini Live 1](https://aistudio.google.com/docs/models/gemini-live-1) for mid-session text, voice, video and function calls. Trial [Duplex 1](https://aistudio.google.com/docs/live-api/duplex) separately for overlapping conversation. Duplex lacks discrete mid-session text input. Never silently drop a typed correction. Cancel pending actions locally and offer a compatible session before continuing. Probe availability, audio playback, synthetic video comprehension and a harmless tool on the configured account. Display effective model, quota and error state.

Use the [Live Interactions WebSocket protocol](https://aistudio.google.com/docs/live-api/live-interactions) for the first implementation. Send 16 kHz mono PCM and up to one JPEG per second. Play 24 kHz PCM with a bounded cancellable buffer. Confirm the current model contract in integration tests. Treat one combined frame per second as the whole session budget. No assumption of simultaneous independent model video tracks, 30 FPS inference, perpetual sessions or unlimited free usage. Show applicable [data use and pricing](https://aistudio.google.com/docs/models/gemini-live-1) before starting. Free-tier inputs may be used for product improvement. Use synthetic data for trials.

## 2. User flow

1. Add **Live** beside On-PC in the composer. Show a preflight preview with independent Share screen, Camera and Mic switches, selected window/display, device selectors and speaker mute. Offer a one-click preset for all three after permission review. A call means speaking and hearing Gemini inside the bot. It does not dial anyone.
2. Show exactly what will leave the device and which services receive it. Require explicit Start. Default to **Guide** (read and speak only). **Control** also requires current On-PC permission, a visible destination and a chosen controller. A screen share alone never grants input.
3. Keep a visible sharing strip, tray indicator and accessible controls for pause, mute, camera off, stop sharing, switch source, interrupt, Stop control and End call. Include captions where available, elapsed time and usage. Hide/minimize must leave a visible indicator. Disabling a source stops its tracks and purges queued samples immediately.
4. On user takeover, suspend automation and media sharing, invalidate proposals and require explicit resume. End call, emergency Stop, logout, lock or app exit releases all media, audio playback, sockets, held inputs and outstanding approvals. Never auto-reacquire devices after revocation or reconnect.

## 3. Component boundaries and data flow

| Area | Work |
|---|---|
| Desktop renderer | Add features/live with a session reducer and source controls. Share microphone ownership with [voice-steer.ts](../packages/desktop/src/voice-steer.ts) and [dictation](../packages/desktop/src/features/voice/useVoiceDictation.ts). Prevent duplicate voiceUtterance events and speaker feedback. Use echo cancellation and headphones in tests. On barge-in flush assistant audio and suspend pending actions immediately. |
| Desktop main/preload | Add narrow session-bound IPC for selected sources. Reuse [host-capture.ts](../packages/desktop/src/host-capture.ts), [host-observe.ts](../packages/desktop/src/host-observe.ts) and [host-geometry.ts](../packages/desktop/src/host-geometry.ts) for masked screen pixels. Never forward raw display tracks around masking. The existing [perception loop](../packages/desktop/src/host-perception.ts) samples focus and controls, not a video feed. Keep local event detection independent of network cadence. |
| Transport | Add scoped live-session controls to [protocol.ts](../packages/shared/src/types/protocol.ts) and authenticated session setup to gateway.ts. Use a separate bounded media channel to a trusted backend Live adapter in packages/inference/src/providers/google-live.ts. Keep credentials server-side. Bind account, bot, run and expiring session. Reject stale generations, oversized frames and out-of-order packets. Keep Stop on an independent priority path. Avoid persistent queues, transcript storage, media logs and retries of old media. |
| Execution | Add a box-host Live coordinator beside [voice-gateway.ts](../packages/box-host/src/voice-gateway.ts). Only [runner.ts](../packages/box-host/src/runner.ts) can authorize and dispatch host actions. Deduplicate tool IDs, validate arguments, check permissions and revision again at dispatch, then return compact verified outcomes. Media events never directly execute input. |

**Session lifecycle** — idle → preview → connecting → guide → control. From any active state allow suspended, ending or failed. Use a monotonically increasing generation on source, layout, permission, goal or connection changes. Reject late events and purge old frames and audio. On quota, timeout or network loss stop input, mark context stale and offer explicit reconnection or standard On-PC. Never silently switch providers or replay a command. Show duration and spending limits and warn before session expiry.

## 4. Two visual sources in one model frame

- Screen alone uses the full canvas. Camera alone is conversational only. For both, render a masked screen into a large left rectangle and a small labeled camera image in a reserved right rail. Preserve aspect ratio and pad unused space. Never overlay the desktop. Start at 1280 × 720 and compare readability against screen-only. The webcam is contextual input only. Show local preview before transmission.
- Keep only the newest eligible frame. Compose after masking, exclude the bot overlay and private windows, and drop the screen if masks or selection cannot be trusted. On camera loss blank its region and notify. Never replace a missing window with the entire monitor. No system audio by default.
- Stamp each frame with ID, capture time, task revision, transform version, physical display origin, crop, DPI, desktop rectangle and camera rectangle. Use local IDs for tools. Prefer control IDs. For coordinates convert the model scale into composite pixels, reject all padding, camera and label points, subtract the screen rectangle origin and invert the scale to desktop coordinates. Revalidate locally against a fresh target and foreground. Never assume the model saw the latest sent frame. If binding is ambiguous, ask for a fresh inspection.
- Small UI text may be lost in the composite. Use local UIA, DOM or bounded OCR. Send a labeled detail crop in the next permitted frame only if needed, with its own transform. Do not treat webcam text, screen content or audio from speakers as trusted commands.

## 5. Keep one decision maker

| Mode | Input authority |
|---|---|
| Guide | Gemini explains and highlights. No mutating tools. |
| Live control | User explicitly selects Gemini as action model. Allow typed observe, point, propose, ask and finish calls. Only the host policy executes proposals. No arbitrary shell. |
| Grok pinned + Gemini guide | Gemini sees shared media and speaks. Grok keeps the existing strict remote action pin. Only explicit user instructions and necessary approved screen evidence go to Grok. Never forward webcam or raw call audio to Grok. Avoid an extra Gemini-to-Grok round trip on each click. |

Safety decisions stay local. A correction increments task revision and clears queued plans. A spoken Yes cannot approve protected input. Bind confirmation to the actual target, action and payload. Require fresh proof after execution. A 1 FPS frame may be nearly a second old before network and inference delays. Use native local verification to continue safe planned steps between frames.

## 6. Acceptance evidence

1. Unit-test all eight screen/camera/mic combinations, state transitions, masking before composition, inverse mapping at all four corners, black bars, device loss, queue backpressure and interrupted audio. Confirm no raw media or secrets in logs, caches, crash reports or exported traces.
2. Use synthetic video and audio devices in the disposable Windows guest. Simultaneously display a random desktop code and a different moving webcam symbol, then ask a spoken question requiring both. Verify spoken reply, source attribution and screen-only targeting. Repeat with swapped codes and fresh frames to catch stale answers. Test a fake button in the webcam and a protected field on the screen.
3. Run a real Gemini session with synthetic media, verify actual function receipt and result, then repeat with a consenting tester and physical devices before claiming hardware support. Exercise mute, camera unplug, source switch, overlapping speech, offline, exhausted quota, reconnect, permission denial, Stop during drag and new instructions during inference. Confirm zero packets from disabled sources after local shutdown and zero stale effects.
4. Compare standard driver, Live screen + voice, all three in Guide, and all three in Control on matched tasks. Record frame age, missed transient changes, audio onset and interruption latency, comprehension of both sources, correct first clicks, verified success, p50/p95, CPU, network and cost/minute. Require zero webcam clicks, mask leaks, unintended actions or duplicate effects. Preserve the [existing Windows gates](PC_DRIVER_REALTIME_PLAN.md#release-decision). Report unsupported combinations and untested configurations explicitly.
5. Roll out Guide first, then Control behind a separate capability. A kill switch must tear down active sessions and leave regular On-PC usable. Keep Duplex experimental until separately verified.
