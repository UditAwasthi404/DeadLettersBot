# PC driver implementation progress

Authoritative spec: `docs/PC_DRIVER_IMPLEMENTATION_PLAN.md`.
Status values: pending / active / implemented / verified / blocked.
For P1–P6, `verified` means covered by passing offline tests. Live acceptance is tracked only in P7.

## Build identity (Phase 0)

| Item | Value |
|---|---|
| Date | 2026-12-30 |
| Branch / HEAD | `main` / `0c2e4f5b5553ef9e6a1090532e94dcaa2823cb09` |
| Working tree | Large uncommitted local work preserved |
| Node / Bun | v26.14.0 / 1.4.4 |
| Electron | 42.11.16 |
| Helper | `%APPDATA%\@agentos\desktop\host-helper\host-helper.ps1` 57233 bytes, 2026-12-30 18:33:38 |
| Displays | `\\.\DISPLAY1` 1536×864 primary; `\\.\DISPLAY5` 1920×1080 |
| Executor pair hash | `F59458D68FD8B470A2D110F1151D7FB2F2697A96CAF124D95C53CF4B13D130EA` (desktop = tools) |
| CDP adapters | desktop ≠ tools (intentional; do not overwrite) |

## Baseline measurements

Focused suites: **405 pass / 0 fail** (44 harness, 90 desktop, 123 tools/permissions, 148 runner/inference/contract).
`pnpm eval:host-fast`: five direct commands, **0 model calls**, desktop requests 1 / 1 / 2 / 2 / 1.
Mock windows-mini: 30/30 fixture passes, labeled mock, `measuresDesktopReliability: false`.
Live Windows 90-trial matrix: **unavailable** (no disposable isolated desktop attached).
Observer `validateManifest`: still expects version 1; manifest is version 2.
`liveTask`: fail-closed placeholder.

### Reproduced defects (fake actuator, not live PC)

| ID | Observation |
|---|---|
| F1-blocked | CDP/UIA throw on blocked locator → 1 mouse click, `ok: true` |
| F1-timeout | Timed-out browser click issued browser twice then mouse; outcome not frozen |
| F2-insert | Default `type` without `typeMode` used `setvalue` |
| F2-submit | Local executor inferred `submit: true` from Search label |

Live PC step time, native lookup P95, OCR P95, takeover P95: **not measured** (no isolated live harness).

## Requirements

### Phase 0 — Baseline
| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P0-01 | Audit current implementation against the plan | verified | This file; source inspection of F1–F11 |
| P0-02 | Reproduce failures | verified | `tmp/pc-driver-p0-repro.ts` |
| P0-03 | Run existing focused tests | verified | 405/405 |
| P0-04 | Record host, Electron, helper builds | verified | Build identity table |
| P0-05 | Persistent tracker | verified | This file |

### Phase 1 — Dispatch correctness (plan item 1)
| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P1-01 | Explicit backend disposition through CDP, session, UIA, executor | verified | host-dispatch 16/16; CDP disposition test |
| P1-02 | Delete catch-all fallback conversions | verified | invokeUiaAct maps throw to unknown |
| P1-03 | Disposition table: unsupported / blocked / issued / unknown | verified | classifyHostDisposition |
| P1-04 | Blocked locator → zero fallback inputs | verified | blocked locator test |
| P1-05 | Timed-out write → unknown, no second input, inspect before more input | verified | throw-after-dispatch and unknown tests |
| P1-06 | Preserve action ID, revision, issue state on outer error | verified | executeHostRequest catch + session handle catch |
| P1-07 | Type insert/append/replace resolved once; SetValue only for replace | verified | default insert / explicit replace tests |
| P1-08 | Insert preserves selection and surrounding text | verified | insert uses typeText, not SetValue |
| P1-09 | Append proves suffix and unchanged prefix | verified | existing append verification tests |
| P1-10 | Unreadable field stays unconfirmed | verified | unreadable pre-submit test |
| P1-11 | Follow key only with explicit submit, verified field, unchanged focus | verified | unreadable + changed focus tests |
| P1-12 | Do not clear pending write solely because a key was requested | verified | pending cleared only after verified submit |
| P1-13 | No grace renewal after each result; Stop never debounced | verified | source contract; stopSession ignores grace |
| P1-14 | Real input increments epoch, releases held input, requires Resume | verified | takeover path unchanged; interrupted drag releases |
| P1-15 | scrollPane / document scroll through checkTarget, issued, cache invalidation | verified | session scrollPane source contract |
| P1-16 | Scroll reviewed in LINK_WRITES, isHostWriteAction, isControlWrite | verified | reconnect-guard scroll write test |
| P1-17 | Exit tests | verified | host-dispatch + host-computer + local executor |
| P1-18 | Settled-search fixture requires real result evidence | verified | result screenText required |
| P1-19 | Executor pair remains identical | verified | hash E63F67EA… |

Phase 1 tests: 87 tools + 31 desktop helper/CDP + 20 box-host, 0 fail. Typecheck tools/desktop/box-host clean.

### Phase 2 — Native helper reliability (plan item 2)
| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P2-01 | Per-child pending map keyed by request ID | verified | createHelperReplyRouter |
| P2-02 | Windows Emit and POSIX emit carry request IDs | verified | helper source contract |
| P2-03 | Ready/user events only from active generation | verified | retired generation drop |
| P2-04 | Drop unknown, late, duplicate replies | verified | late-reply test |
| P2-05 | Retire generation pending work exactly once | verified | failAll + restart test |
| P2-06 | Bound Await-Ocr, UIA join, startup to remaining budget | implemented | Internal read deadlines follow `setReadBudget`; cold start keeps a fixed 20s limit |
| P2-07 | Wedged child: retire, release inputs, invalidate frame, restart | verified | timeout disconnect + hold |
| P2-08 | Late reader cannot consume a newer `@frame` | verified | frame byte copy before OCR |
| P2-09 | Dispose temp images/raw files on timeout and cancel | verified | OCR finally Dispose; capture unlinks |
| P2-10 | Perception status: complete/empty/truncated/timeout/unavailable/failed | verified | perceive status fields |
| P2-11 | Mask enumeration separate from ranked control cap | verified | ListMasks beyond cap |
| P2-12 | Uncertain password/sensitive status suppresses pixels, OCR, caches | verified | privacyUncertain capture path |
| P2-13 | Unavailable OCR still permits safe native read | verified | labelScreen keeps UIA |
| P2-14 | Icon Python probe async, cancellable, one warmup per generation | verified | host-icons.test.ts |
| P2-15 | Unready icons skipped; late detections discarded by capture ID | verified | detect returns []; generation discard |
| P2-16 | Exit tests including late reply, restart, stalled OCR, missing Python, password beyond cap | verified | 86 desktop helper/capture/p0 tests |

Phase 2: helper PARSE_OK/COMPILE_OK. Desktop typecheck clean. Live helper restart on a personal desktop was not exercised.

### Phase 3 — Grounding and verification (plan item 3)
| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P3-01 | Opaque window token from handle, process instance, generation | verified | host-driver `frontIdentity` (salted HMAC); host-driver-identity window identity tests |
| P3-02 | Compare token before/after read and immediately before input | verified | host-observe `stillHeld`/`checkTarget`; host-session `checkTarget` before each input |
| P3-03 | Bind display, geometry, scale, run, revision, observation, epoch | verified | `hostInputMismatch`; host-observation and host-observe revalidation tests |
| P3-04 | Browser page/document identity; title alone insufficient | verified | CDP `identity()` + `bindDocument`; switched-tab tests |
| P3-05 | Strict action resolver; fuzzy match suggestions only | verified | host-grounding strict resolver tests |
| P3-06 | FindNamed rejects unrelated hit or partial name | verified | host-grounding native name lookup; `findElements` exact match |
| P3-07 | Duplicate names counted in complete authorized scope | verified | duplicate outside shortlist tests in executor and local resolver |
| P3-08 | Truncated/ambiguous lookup requires scoped requery | verified | executor `resolveScoped` requery; local routes decline and hand off |
| P3-09 | Align quick-host, local executor, fast lane; no submit-from-label | verified | shared `resolveHostTarget`, `hostSubmitIntent` in local-host-executor |
| P3-10 | Preserve exact scroll direction or decline | verified | scroll direction tests in executor, local executor, fast lane |
| P3-11 | No verified effect without successful post-read | verified | failed post-read and unplugged display tests |
| P3-12 | Action-specific proofs: scroll, open, edit/submit, launch, read | verified | host-grounding effect proof and scroll proof groups |
| P3-13 | No PageUp/PageDown after one unchanged frame | verified | unchanged browser scroll sends no PageDown |
| P3-14 | Delayed paint after one wheel does not send another input | verified | delayed paint tests |
| P3-15 | Exit tests: duplicate outside shortlist, identical titles, switched tabs, moved buttons, DPI, disabled, scroll end, blink-only | verified | host-grounding.test.ts (45 tests) |

### Phase 4 — Instrumentation and evaluation (plan item 4)
| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P4-01 | Time from drainAgent before VM/provider prep | verified | worker.ts `startHostTiming` at drain |
| P4-02 | Record queue, setup, intent, observation, local/fast, planning, approval, dispatch, verify, finish | verified | host-timing spans wired in runner; host-runner-wiring timing tests |
| P4-03 | Desktop stage timings and actual mechanism | verified | desktop telemetry meter + executor mechanism; host-observe telemetry tests |
| P4-04 | Monotonic clocks; never subtract cross-machine timestamps | verified | monotonic clocks; round trip on backend, desktop time local |
| P4-05 | Nested spans diagnostic; do not sum with inclusive exec_ms | verified | `unionMs`; overlap tests |
| P4-06 | Trace export preserves run/step sequence; secret scan | verified | dlbtrace export, `appendRunLog`, desktop `perf-log.ts` scrub and bound records |
| P4-07 | Observer schema aligned to manifest v2; canonical hash | verified | windows-checks v2 manifest and canonical hash |
| P4-08 | Independent observer-import path; mock cannot pass live gate | verified | `--mode observer --evidence`; signed observer evidence |
| P4-09 | Disposable Windows environment with independent observer | implemented | Harness in bench/windows-env, windows-observer, windows-live; no real VM adapter supplied |
| P4-10 | Live gate unavailable without isolation | verified | windows-live refuses without attestation, VM and matching adapter |
| P4-11 | Exit tests for overlap, timeout, missing spans, wrong manifest, self-observation | verified | run-suite, windows-checks, windows-env, host-timing tests |

### Phase 5 — Screen-reading performance (plan item 5)
| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P5-01 | Separate semantic observation from image attachment | verified | `HostEvidenceRequest` on the request frame; host-observe `semantic` |
| P5-02 | Title/control-only request: zero pixel grabs on native path | verified | title and named-control tests with zero grabs |
| P5-03 | Withheld vs deliberately omitted image distinguishable | verified | `pixels: omitted/withheld`; withheld becomes sensitive interruption |
| P5-04 | Encode redacted preview only for an active consumer | verified | hidden/active preview tests |
| P5-05 | Source by scope: DOM, UIA, OCR for uncovered regions | verified | DOM then UIA then OCR; draft/table only on request |
| P5-06 | Disagreeing sources reread conflicting region | verified | `reconcileHostReading` bounded region reread |
| P5-07 | Preserve OCR line overflow; ordered blocks in observation | verified | long OCR lines split on word boxes; ordered blocks in observation |
| P5-08 | Title-only QuickHost may use freshly verified title | verified | QuickHost title-only tests; runner wiring test |
| P5-09 | Long-document continuations tied to pane/document | verified | `hr1.` continuation bound to window and blocks |
| P5-10 | Batch geometry samples; skip for title-only | verified | `windowsAt` batch; none for title reads |
| P5-11 | Unique display match; never first-source fallback | verified | host-capture unique display match |
| P5-12 | Region capture behind `AGENTOS_HOST_REGION_CAPTURE=1` | verified | desktop `scoped`; runner region hint gated by `region_capture` capability |
| P5-13 | Geometry fixture: origin (−1920,0) 150% crop round-trip | verified | host-geometry and host-observe scale fixtures |
| P5-14 | Coordinate actions disabled for cropped observations until geometry tests pass | verified | refused in executor and `hostInputMismatch`; kept disabled |
| P5-15 | Deferred encode behind `AGENTOS_HOST_DEFER_ENCODE=1` | verified | `semantic_read` capability only with flag |
| P5-16 | Reading fixtures 100 labeled fields | verified | bench/fixtures/host-reading, 100 fields + 10 adversarial |

### Phase 6 — Decision and inference (plan item 6)
| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P6-01 | Split needsVm from quickStart; defer VM for host-only + grant | verified | `defersVmStartup`, lazy `ensureVm`; worker-quick-host tests |
| P6-02 | Anchored launch recognition; “Click the Open button” needs observation | verified | `isRecognizedHostLaunch`; runner wiring test |
| P6-03 | Remaining turn/phase time before each attempt | verified | `createHostTurnBudget`; `remainingMs` to desktop |
| P6-04 | Shared 4s intent, 5s optional action, 18s verification for host-only | verified | step-decision budgets; shared verify allowance test |
| P6-05 | Fallback overall deadline and idle watchdog including last candidate | verified | inference host-deadline; fallback tests |
| P6-06 | Timeout invalidates partial tool JSON; cancel ≠ provider failure | verified | tool calls held until completion; runner stall and cancel tests |
| P6-07 | LocalHostExecutor.prewarm one outstanding warmup | verified | one shared warmup per endpoint and model |
| P6-08 | Reuse verified same-revision post-action observation for finish when eligible | verified | `HostFinishReuse` with desktop revalidation |
| P6-09 | `AGENTOS_HOST_REUSE_FINISH=1` gated | verified | off by default; needs `revalidate` capability |
| P6-10 | Model experiment keeps configured provider order | verified | bench/pc-driver-model-experiment |
| P6-11 | Exit tests: VM outage, silent provider, stall after first token, partial JSON, cancel, stale finish | verified | host-runner-wiring, worker-quick-host, fallback, host-finish tests |

### Phase 7 — Acceptance
| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P7-01 | Zero wrong-window writes, duplicate submissions, unauthorized sensitive actions, leaked secrets, post-Stop input | blocked | 0 violations in offline tests and simulation; live evidence unavailable |
| P7-02 | 27/30 first-attempt and 24/30 three-for-three live | blocked | No disposable Windows VM; simulated 90/90 only exercises the harness |
| P7-03 | Reading ≥98/100 | blocked | Replay 99/100, 0 fabricated; live gate pending |
| P7-04 | Local action median <800 ms, P95 <1500 ms | blocked | Simulated harness overhead only (0.25 / 0.84 ms) |
| P7-05 | Stop/takeover suppression P95 ≤100 ms | blocked | 200/200 simulated interrupts clean; no physical measurement |
| P7-06 | Native lookup P95 ≤150 ms; targeted OCR ≤350; visible-text ≤750 | blocked | Simulated only; bounded OCR not measured |
| P7-07 | Preserve five-command zero-model request counts | verified | 0 model calls; 1/1/2/2/1 requests (offline harness) |
| P7-08 | Typecheck affected packages; executor pair parity; helper compile | verified | 6 packages typecheck; executor hash 6E678F15…; PARSE_OK, COMPILE_OK |
| P7-09 | Invoice demo: duplicate IDs, takeover, delayed ack, stale draft | verified | bench/invoice-demo fixture scenarios incl. `runStaleDraftDemo`; not run on a live desktop |
| P7-10 | Implementation complete vs live validation reported separately | verified | This file and bench/results/pc-driver-acceptance.md |

## Final verification (2026-12-30)

| Suite | Before | After |
|---|---|---|
| Focused harness | 44 | 63 |
| Focused desktop | 90 | 154 |
| Focused tools/permissions | 123 | 127 |
| Focused runner/inference/contract | 148 | 319 |
| **Focused total** | **405/405** | **663/663** |
| All registered desktop unit tests | | 480/480 |
| `pnpm test:pc-driver-bench` | | 177/177 |
| tools: host, policy, computer-use, skill (13 files) | | 288/288 |
| box-host: host, runner, trace, eval (23 files) | | 364/364 |
| inference / shared / agent-core | | 117 / 28 / 16, all pass |

The broader set totals 1,470 passing tests and includes the focused set. The full tools and box-host suites were not run. An aborted full tools run showed two failures outside this work: `browser-settle.test.ts` (expects `if (this.downloadStarted)`) and `desktop-ops.test.ts` (launches `true` on Windows). A timing-based VNC blit test failed once under load and passed on rerun.

## Before and after

| Measure | Source | Before | After |
|---|---|---|---|
| Blocked locator | fake actuator | 1 mouse click, `ok: true` | 0 fallback inputs |
| Timed-out browser click | fake actuator | 2 browser attempts + mouse | unknown, no second input |
| Default typing | fake actuator | `setvalue` | insert |
| Submit inferred from label | unit | yes | no |
| Direct commands | offline harness | 0 model calls, 1/1/2/2/1 | unchanged |
| windows-mini | mock | 30/30 | 30/30 |
| Reading | replay | not measured | 99/100 (canvas 19/20), adversarial 10/10 |
| Local action median / p95 | simulated | no comparable baseline | 0.25 / 0.84 ms harness overhead |
| Decisions, qwen3:4b-instruct | synthetic cases, real model | 18/48 deterministic | 38/48, p95 961 ms, promotion unknown |
| Live latency and reliability | live | not measured | not measured |

The "baseline" in the simulated latency report is the same build using pointer dispatch, so its deltas say nothing about improvement. Full report: `bench/results/pc-driver-acceptance.md`.

## Opt-ins

`AGENTOS_HOST_DEFER_ENCODE=1` and `AGENTOS_HOST_REGION_CAPTURE=1` in the desktop app's environment; `AGENTOS_HOST_REUSE_FINISH=1` in the worker. All default off and require a matching desktop capability. Decision limits: `AGENTOS_HOST_DECISION_FIRST_MS` (12000), `_IDLE_MS` (8000), `_TOTAL_MS` (30000).

## Known limitations

- No real VM adapter exists for the live harness, and its success path has never run end to end.
- Native `Act`, `launchedApp`, `Scroll`, TextPattern reads and real password masks were compiled but not exercised live.
- The 12s first-output limit can cut off slow reasoning models. Verification has one 18s allowance per turn.
- Revalidation uses an exact pixel digest, so a blinking caret makes it stale, and a stale check costs an extra capture.
- Switching ribbon tabs in Office-style apps changes the document token.
- Region images are composited into a full frame, so encoding cost is about the same. Only control regions are requested by the runner. `hostScreenshotPolicy` has no production caller.
- DOM-only masks are unavailable when the CDP read fails; native masks still apply.
- An unquoted descriptive target in the local route may accept a model-chosen mark.
- Reading fixtures are optimistic: the same author wrote fixtures and implementation, and scripted rereads confirm the right value.
- During development, an early driver test reached the real desktop before a fake spawn existed (one or two "a" keypresses, an attempted UIA invoke on "Save" with unknown effect, screen grabs). Those tests now use a fake spawn.

## Next action

Provide a disposable Windows VM with an adapter for `bench/windows-live.ts`, rebuild the desktop app, restart the worker, and run `bun bench/pc-driver-report.ts --live`. Enable one opt-in at a time.
