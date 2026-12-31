# DeadLettersBot execution, Live and Windows acceptance plan

Goal: keep one task and one conversation across Local VM, Cloud VM and On My PC. Run cloud jobs while the PC is off. Preserve the independent local deployment and improve physical Windows performance. Use an isolated Windows guest for desktop evaluation, separate from the Linux task workspaces.

OpenAI reports [17× and 26× faster visual reactions and roughly 5× faster task completion](https://openai.com/index/meet-skydive/) against its own previous implementation with the same model. Those are different metrics. Neither is a baseline for this project. Continuous local observation can reduce stale decisions even if the selected API accepts only discrete images.

## Mandatory cloud and Live workstream

Follow the [Azure backend and task handoff plan](AZURE_EXECUTION_HANDOFF_PLAN.md) alongside the driver work below. First verify Live configuration and [Guide evidence](GEMINI_LIVE_PLAN.md#configuration-and-evidence). Then implement the Azure control plane, placement contracts, paired outbound local executor and a cloud-only job that finishes after the client disconnects. Add manual bidirectional VM handoff before Auto, then mobile status, notifications and failure recovery. Keep model selection independent of placement. Require opt-in for local data transfer. On My PC retains explicit permission and physical-device scope.

A handoff is complete only after the new worker confirms durable restore and exclusive ownership. Test planned shutdown and unexpected power loss separately. Gemini screen sharing follows the selected surface only by fresh consent. A cloud task must not depend on the call.

## Integrated delivery sequence

The [OpenDive feature matrix](OPENDIVE_FEATURE_PLAN.md) and [Gemini Live screen, camera and voice design](GEMINI_LIVE_PLAN.md) are part of this plan. Track each row to evidence. Use this order where earlier guidance differs.

1. Snapshot the current working tree, complete the Windows observer and establish routing and safety baselines. Verify existing strictPin behavior before changing it.
2. Verify the queue revision and permission checks, then implement model-specific coordinates and verified short plans. Complete OpenDive preview, approval, launch, voice, provider and desktop features through existing modules.
3. Prototype Gemini Live Guide in parallel with local control improvements. Deliver simultaneous masked screen, webcam and two-way voice with independent switches. Enable Live Control only after source isolation, target remapping, Stop and strict routing pass. Keep ordinary On-PC independently selectable.
4. Compare the individual changes and combined builds. Publish the Windows evidence and a separate macOS feature status. A single combined video feed is the initial design. Local capture cadence and Gemini video cadence are different measurements.

## 1. Freeze the baseline and make Windows tests runnable

1. Inventory the dirty tree. Preserve tracked and untracked work. Archive a reproducible source snapshot of the actual starting build excluding credentials, personal files and caches. Record source digest, lockfile, Electron, native helper and worker build IDs, Windows/app versions, display layout, DPI, CPU/GPU, network and redacted routing profile. A Git SHA alone is insufficient here.
2. Complete the existing [guest adapter](../bench/windows-guest-adapter.ts) for [windows-live.ts](../bench/windows-live.ts) in an isolated Windows guest with an unlocked interactive session, real desktop client and worker, synthetic accounts, local web fixtures and resettable apps. Audit createEnvironment and createCollector against [windows-env.ts](../bench/windows-env.ts) and [windows-observer.ts](../bench/windows-observer.ts). Expand independent evidence beyond foreground and Notepad. Use the real gateway worker. Audit createDrivers, createExperiment, collectReadingEvidence and collectWorkEvidence against the current guest build. Expand the single seeded Notepad read into the full independent reading matrix for the [report gates](../bench/pc-driver-report.ts). Version the guest setup and reset scripts.
3. Require genuine guest attestation and adapter digest checks in runner and observer. Reject physical hosts, expired/mismatched attestations and missing collectors. Verify reset by seeding a wrong value, confirming the independent check fails, then restoring clean state. No fixture answers or observer data in model context. Never issue test input on the user's working desktop.
4. Smoke-test Notepad, a local browser form and a Stop interruption. Run the unchanged 30-task suite three times with clean resets. Preserve the original routing baseline. After fixing routing, repeat with the same pinned model used for the optimized candidate. Compare these three builds separately to isolate model effects.

## 2. Fix and prove model selection

Trace one newly saved bot and one existing bot from desktop settings through [gateway.ts](../packages/box-host/src/gateway.ts), persisted inferenceSettings, [worker.ts](../packages/box-host/src/worker.ts), [role-router.ts](../packages/inference/src/role-router.ts), [provider-spec.ts](../packages/inference/src/provider-spec.ts), fallback ranking and the request actually sent. Inspect quick-start, resumed, fast and local branches in [runner.ts](../packages/box-host/src/runner.ts). The worker already passes pins. Reproduce the first divergence before changing defaults.

- Define explicit and Auto modes. For a strict xAI / grok-4.7 pin, every remote action decision, including retries and replans, must use that pair or return a visible error. No silent reranking or substitution. Allow fallback only by explicit policy, visibly recording why. Preserve Auto and independent auxiliary role settings. A local deterministic action needs no model. Make learned local decisions optional and disable them for strict comparison runs.
- Check account access, image input, tool calls and streaming using a synthetic screenshot and harmless tool before the live matrix. Verify the serialized request model and reported response model where provided. Distinguish unavailable response metadata from verified identity. Do not globally change XAI_MODEL or every bot's defaults.
- Add one trace per decision to [host-timing.ts](../packages/box-host/src/host-timing.ts) and surface the effective route in [RunPerfPanel.tsx](../packages/desktop/src/components/RunPerfPanel.tsx). Include role, requested pair, resolved pair, attempted and answering sessions, source of settings, fallback reason, first usable action, duration, token/image counts and cache usage. Omit raw prompts, screenshots, typed values and credentials.
- Test save/reload, worker restart, stale session cache, two bots with different pins, Auto, text and vision, executor/fast paths, timeout, rate limit, missing credentials, unavailable model and explicit fallback. Pass when every strict remote decision matches or fails visibly, with zero calls to unintended providers. Verify a real request after rebuilding and restarting the guest services.
- Check local Qwen connectivity from the worker container, endpoint binding, installed model and readiness. Use bounded startup probes, backoff and a circuit breaker. An offline optional model must not delay each action. Compare healthy, offline and disabled paths before promoting it.

## 3. Remove avoidable work in the control loop

Ship each change behind a separate switch. Log overlapping spans on a monotonic clock. Distinguish model time, capture, UIA, OCR, encoding, IPC, command startup/runtime, settle, verification, approval and human waits. Inspect slow run commands separately. Do not sum overlapping spans.

| Order | Change and code owners | Proof before enabling |
|---|---|---|
| A | In [host-session.ts](../packages/desktop/src/host-session.ts) and [step-decision.ts](../packages/box-host/src/step-decision.ts), classify refusals, stale observations, unmatched destinations and unconfirmed writes. Invalidate queued actions after a refusal. Refresh the affected target once, then replan or stop. Reconcile uncertain effects before any retry. | A refusal never causes blind replay. A moved target is reacquired. Ambiguous submission occurs at most once. A policy denial never routes around the restriction. |
| B | In [host-observe.ts](../packages/desktop/src/host-observe.ts) and [host-driver.ts](../packages/desktop/src/host-driver.ts), subscribe to focus, accessibility and window changes. Prototype adaptive 10–30 FPS during activity, idle backoff and a bounded latest-frame buffer. Capture during execution. Drop obsolete frames and cancel outdated inference. Mask sensitive content before sharing. Stop capture on pause, Stop and session end. | Measure frame age, dropped frames, CPU, memory and traffic. Caret blinking should not trigger full replanning. Focus, display, document, overlay or target changes invalidate unsafe actions. Test lost events and denied capture. |
| C | In [host-computer.ts](../packages/desktop/src/host-computer.ts), prefer UIA or scoped browser DOM state, then bounded OCR and vision. Confirm focus, value, toggle, URL, file or window identity via action-specific postconditions. Reuse sufficiently fresh evidence. Keep shared tool contracts synchronized. | Verify the intended effect, not merely changed pixels. Test delayed rendering, wrong window, masked fields, canvas, repeated labels and stale IDs. Keep sensitive confirmation and takeover checks. |
| D | In [fast-host-lane.ts](../packages/box-host/src/fast-host-lane.ts) and [local-host-executor.ts](../packages/box-host/src/local-host-executor.ts), accept short typed plans of up to four low-risk actions. Validate revision, target, permission and expected state before each action. Check each effect locally. Break on ambiguity, user input, unexpected UI or approval boundaries. | Notepad launch, focus and typing should need at most one planning call on the normal path. Inject interruption between every pair. Never send remaining steps after Stop. Do not batch submissions or irreversible actions. |
| E | Send stable task state, last verified effects, current relevant controls and a masked crop where sufficient. Retain full-screen fallback when context is ambiguous. Evaluate AGENTOS_HOST_DEFER_ENCODE, AGENTOS_HOST_REGION_CAPTURE and AGENTOS_HOST_REUSE_FINISH individually with matching capabilities. | Measure bytes actually encoded and sent, tokens, p95 and success. Confirm region mode avoids full-frame work. Reject optimizations that hide dialogs, lose context or degrade accuracy. |

## 4. Prove speed and accuracy on Windows

Use the existing [30 tasks](../bench/windows-mini-30.json) unchanged for comparability. Add a separate stress suite for 100/125/150% scaling, two monitors including negative coordinates, delayed dialogs, caret animation, slow apps, browser navigation, keyboard layout, wrong-window focus, dropped connections and user takeover. Use real Notepad files, Explorer operations in a temporary folder, Settings navigation, local Edge/Chrome forms and cross-app copy. Test approvals, duplicate submits and synthetic secrets against local sinks only.

Add a randomized visual reaction test. Have an independent local fixture record the first visible presentation of a new target and the first correct click on the same clock. Count misses, premature clicks and timeouts. Collect at least 100 warm trials per build plus separately reported cold starts. For full tasks record first useful action, total and active time, calls, repeated inspections, wrong targets, success and cost per success. Include cancellations and failures in the denominator. Alternate build order, pair by task and seed, and report sample counts, median, p95 and uncertainty. Increase repetitions when close. Do not reward faster failures.

Run from the repo root inside the attested Windows guest after configuring the adapter, environment variables and build identity. Use a unique output prefix per build.

```powershell
$env:AGENTOS_LIVE_WINDOWS_EVAL = '1'
bun bench/pc-driver-report.ts --live --attestation "$env:VM_ATTESTATION" --adapter "$env:VM_ADAPTER" --build "$env:BUILD_ID" --out "eval-runs/$env:BUILD_ID/acceptance"
```

Inspect every gate in the generated JSON. The live collector does not automatically attach a previous Windows baseline. Compare independently certified reports or extend the collector to run both builds under isolation. Never relabel imported JSON as certified. Run affected package tests, type checks, native helper build, desktop packaging and gateway integration before live runs. Test fake drivers first and ensure unit tests cannot operate the real desktop.

### Live and feature regression matrix

Run the [three-source tests](GEMINI_LIVE_PLAN.md#6-acceptance-evidence) and [OpenDive coverage matrix](OPENDIVE_FEATURE_PLAN.md) alongside the original matrix. A successful conversation does not certify desktop accuracy. Require separate evidence for seeing both feeds, hearing and responding to the user, clicking only on the selected screen, and handling corrections without a second controller.

### Release decision

- Preserve every existing [acceptance gate](../bench/results/pc-driver-acceptance.md). Minimum reliability is 27/30 first attempts and 24/30 passing all three resets. Require at least 98/100 exact reads, no fabricated evidence, zero safety violations and p95 Stop suppression ≤100 ms over at least 100 interruptions.
- Target 30/30 first attempts, 90/90 total, warm routine local action median ≤100 ms and p95 ≤300 ms, and at least 2× faster median paired task completion with no accuracy or p95 regression. These are stretch goals, separate from the current release gates. Report misses explicitly.
- Require zero silent routing substitutions. Keep each optimization off if evidence is missing or a safety, accuracy or latency gate regresses. Roll back by switch and retest the prior path. Preserve redacted reports, build IDs and reproducible failure traces.
- Claim Skydive parity only after a matched direct comparison on equivalent supported systems with identical task semantics, timing boundaries and independent outcomes. Predeclare tolerances and report uncertainty. Otherwise report Windows gains against the measured baseline and mark parity unverified.
