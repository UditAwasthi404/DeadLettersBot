# Feature Matrix

**Grounded in:** `main` at `0c2e4f5`, plus the uncommitted control-and-desktop work recorded on 29 December 2026  
**Status values:**

- **Implemented** — present in source and called on a real path (gateway, desktop, or CI).
- **Built — Needs Wiring** — the primitive exists and is tested or exported, and the product path named in the PRD does not call it yet.
- **Planned** — required by the PRD and not present as a working path. Priority is P0, P1, or P2.

Acceptance criteria are the check a reviewer can run or read. Paths are relative to the repository root.

Companion inventory for the roadmap: [PRD.md](./PRD.md). Design detail: [TRD.md](./TRD.md).

---

## 1. Runtime and developer core

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| pnpm monorepo of `@agentos/*` packages | Implemented | `packages/*`, `pnpm-workspace.yaml` | `pnpm typecheck` resolves all 11 packages |
| HTTP gateway and WebSocket turns | Implemented | `packages/box-host/src/gateway.ts`, `runner.ts` | A prompt is accepted, tools run, the turn settles |
| OpenAPI document and typed SDK | Implemented | `packages/sdk`, `packages/box-host/src/openapi.ts` | CI regenerates types and fails on drift (`.github/workflows/ci.yml`) |
| Postgres schema for accounts, bots, turns, memory, skills, routines | Implemented | `packages/shared/src/db/schema.ts` | Migrations apply; account id scopes reads |
| Redis leases and pub/sub for turn ownership | Implemented | `packages/box-host/src/worker-lease.ts`, `account-frames.ts` | A second host does not claim a bot whose lease is live |
| Docker VM backend | Implemented | `packages/vm-manager/src/docker.ts` | VM manager creates, wakes, and execs; runtime acceptance still depends on a Docker daemon |
| Kubernetes VM backend | Implemented | `packages/vm-manager/src/kubernetes.ts` | Chart provisions pods and PVCs; cluster acceptance is operational, not a missing module |
| VM egress allowlists | Implemented | `packages/vm-manager/src/egress.ts` | Private and reserved addresses are rejected |
| Eval mode with fixture request/result files | Implemented | `packages/box-host/src/eval-mode.ts` | `--eval-mode` runs without hosted identity |
| CI fixture eval and `pass^3` gate | Implemented | `scripts/run-eval-suite.mjs`, `scripts/ci-eval-gate.mjs`, `packages/box-host/src/eval-benchmark.ts` | CI fails if `pass^3` &lt; 0.8 or cost per success &gt; $0.25 under mock inference |
| Headless use without the desktop | Implemented | `@agentos/sdk` | An SDK client can create a bot and send a prompt against `/v1` and `/ws` |

---

## 2. Inference and the Decision API

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Multi-provider adapters | Implemented | `packages/inference/src/providers/` | xAI, OpenAI, Anthropic, Google, NVIDIA, Ollama, OpenRouter, and OpenAI-compatible sessions stream |
| Provider fallback chain | Implemented | `packages/inference/src/fallback.ts` | A failure before the first token tries the next ranked provider |
| Per-role routing | Implemented | `packages/inference/src/role-router.ts` | intent, summarization, executor, main, planner, verifier resolve to a provider list |
| Pre-flight Decision API | Implemented | `packages/inference/src/decision-router.ts` | `decideInferenceRoute` skips vision, tools, and token-cap mismatches before a network call |
| Learned token caps from provider errors | Implemented | `parseLearnedTokenLimit`, `recordLearnedTokenCap` | A 413-style message stores a cap used by the next decision |
| Provider cooldowns | Implemented | `recordProviderFailure`, `isProviderCoolingDown` | Rate-limit and auth failures demote the provider for the documented cooldown |
| Decision notes on the turn trace | Implemented | `packages/box-host/src/run-trace.ts` `noteInferenceDecision` | Settled turns can carry selected provider, rank, and skip reasons |
| Decision Router visible in the desktop | Planned P0 | Pro settings, [UI_DESIGN_SPEC.md](./UI_DESIGN_SPEC.md) §5.6 | Pro shows the last route reasons; Simple mode does not |
| Local Ollama with no API key | Implemented | `packages/inference/src/providers/ollama.ts` | Loopback base URL starts without a key |
| Conversation compaction | Implemented | `packages/inference/src/compaction.ts` | Compaction triggers at the configured context threshold |

---

## 3. Pillar 1 — Grounding

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| HostComputer tool | Implemented | `packages/agent-core/src/tools/catalog.ts`, `packages/tools/src/host-computer.ts` | Actions include screenshot, click, type, key, windows, focus, launch, run, wait, elements |
| PowerShell launch, URL open, and file commands | Implemented | `packages/desktop/src/host-driver.ts`, fast-lane system prompt in `fast-host-lane.ts` | `openingHostAction` emits `Start-Process` for a leading URL |
| Long-running Windows helper | Implemented | `host-driver.ts` | One PowerShell process serves input, UIA, OCR, grab, and settle |
| UIA element list and pattern actions | Implemented | `HostDriver.elements`, `uiaAct`; `packages/tools/src/uia-patterns.ts` | Invoke / set value / select run before a raw click when the pattern exists |
| Parallel UIA + Windows OCR perceive | Implemented | `HostDriver.perceive`, `Windows.Media.Ocr` in `host-driver.ts` | One round trip returns elements, OCR lines, and the foreground window |
| UIA control diff | Implemented | `diffHostControls` in `host-computer.ts` | Added, removed, and renamed controls are reported |
| Password values withheld from UIA reads | Implemented | `IsPassword` cache in `host-driver.ts` | Password edit values are not copied into the element list |
| CDP attach helper | Built — Needs Wiring | `packages/desktop/src/host-browser-cdp.ts` | `tryHostBrowserCdp` works only when `AGENTOS_HOST_BROWSER_CDP=1` and a URL is set; `host-session.ts` calls it from `uiaAct` under that gate |
| Zero-config CDP auto-attach, on by default | Planned P0 | Same files | A focused Edge or Chrome window is driven over CDP with no env var; failure falls back to UIA in the same step |
| Native UIA incremental sidecar under 40 ms | Planned P1 | Replace or wrap the PowerShell list path | P95 `uia_ms` for the diff is under 40 ms on the nightly Windows runner |
| DOM visual marks (`@vN`) | Built — Needs Wiring | `packages/tools/src/visual-grounding.ts` | Default off; enabled by `AGENTOS_VISUAL_GROUNDING=1`. Host session does not depend on it |
| Mixture-of-grounding router | Built — Needs Wiring | `packages/tools/src/mixture-grounding.ts` | Unit-tested channel order a11y → OCR → vision → human. Host session does not call `mixtureOfGrounding` |
| Local OCR plan stub | Built — Needs Wiring | `localOcrPlan` | Describes `windows.media.ocr` when `AGENTOS_LOCAL_OCR=1`. The helper already OCRs independently of this stub |
| OmniParser V2 icon detector | Implemented | `packages/desktop/src/host-icons.ts` | Missing model or Python returns no boxes and host control continues. Weights are downloaded, not committed |
| UI-TARS or Moondream vision fallback | Planned P2 | Behind `mixtureOfGrounding` and `AGENTOS_VISION_ENDPOINT` | Invoked only after UIA and DOM miss; a miss pauses for the user |
| 4-tier ladder as one router | Planned P0 | Host session + mixture router | A healthy native, CDP, or UIA target never calls vision |

---

## 4. Pillar 2 — Speed, batching, cache

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Fast host lane for eligible on-screen tasks | Implemented | `packages/box-host/src/fast-host-lane.ts`, `runner.ts` | `fastHostEligible` rejects long prompts, confirm-before tasks, and connector/email prompts; `AGENTOS_FAST_HOST=0` disables the lane |
| Scripted brief for harmless numbered browse tasks | Implemented | `scriptedBrief` | A risky word (pay, delete, password, …) refuses the scripted path |
| Local Ollama host executor | Implemented | `packages/box-host/src/local-host-executor.ts` | One constrained action; risky labels hand off; two strikes return to the main model |
| VM Computer action batch up to 5 | Implemented | `HOST_BATCH_LIMIT`, prompt rule in `packages/agent-core/src/prompt.ts`, `computer-mode.ts` | A failed `expect` or pending dialog stops the batch |
| Speculative 2–4 action batches with preconditions on the fast lane | Planned P1 | `FastHostLane` | A failed precondition stops the batch; L2/L3 actions are never batched |
| In-memory action cache | Implemented | `packages/tools/src/action-cache.ts` | Key is instruction + normalized URL + a11y digest; `AGENTOS_E1_CACHE=0` disables reads |
| JSON harness snapshot of the cache | Implemented | `packages/tools/src/harness-store.ts` | `loadHarnessSnapshot` restores cache rows for an account and domain |
| Action cache used by VM browser tools | Implemented | `packages/tools/src/browser-tools.ts` | Browser tool object constructs `ActionCache` |
| Action cache consulted by the Windows fast lane | Built — Needs Wiring | `ActionCache` + `FastHostLane` | A repeated eligible host step skips the model when the digest still matches |
| SQLite persistence for the host-lane cache | Planned P1 | Desktop userData | Cache survives an app restart; password steps are not stored |
| Event-driven settle | Implemented | `HostDriver.settle` | Returns `settled` after 120 ms stillness or `unchanged` by `min(maxMs, 260)` |
| Diff-only outlines and screenshot crop helpers | Built — Needs Wiring | `packages/tools/src/token-hygiene.ts` | `preferDiffOutline` and `screenshotCrop` are tested; host capture does not call them |
| Delta / ROI screenshots only on vision steps | Planned P2 | Host grab path | A UIA/DOM step attaches no full screenshot to the model request |
| Turn timing trace | Implemented | `run-trace.ts`, `packages/desktop/src/run-timing.ts`, `RunPerfPanel.tsx` | Settled frames carry TTFT, model calls, browser boot, per-tool duration |
| Per-step `capture_ms`, `uia_ms`, `ttft_ms`, `exec_ms` | Planned P0 | Host step telemetry | Pro waterfall shows the four fields; UIA/DOM median &lt; 800 ms and P95 &lt; 1.5 s |
| Factual search before browser boot | Implemented | `packages/box-host/src/factual-fast-path.ts` | A factual question can search without starting the VM |

---

## 5. Pillar 3 — Evals and traces

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Behavior golden traces without argument values | Implemented | `packages/tools/src/golden-trace.ts`, `golden-trace-diff.ts` | Trace stores tool name and argument keys only |
| Golden leak scan | Implemented | `golden-leak-scan.ts` | Surviving source text is reported |
| Prompt-injection case list and ASR helper | Built — Needs Wiring | `packages/tools/src/injection-suite.ts` | Cases exist and `runInjectionSuiteDry` can score them; CI’s required job does not yet fail on ASR |
| Injection suite as a PR gate | Planned P0 | `scripts/ci-eval-gate.mjs` or a sibling CI step | ASR on `INJECTION_CASES` must be 0 or the PR fails |
| Windows mini-suite manifest (30 tasks) | Implemented | `bench/run-suite.ts`, `bench/windows-mini-30.json`, `bench/fixtures/windows-mini/` | Dry, mock, and replay modes score local fixtures with independent app-state checks. Mock scores set `measuresDesktopReliability: false`. Live mode stays behind `AGENTOS_LIVE_WINDOWS_EVAL=1` |
| Nightly Windows execution of the 30 tasks | Planned P1 | New Windows workflow | Each nightly run executes the 30 tasks and stores failing traces |
| WebVoyager task metadata and subset patch | Implemented | `webvoyager-bench.ts`, `webvoyager-subset.ts`, `eval-suites.ts` | Patch JSON can be written under the telemetry directory |
| Mind2Web sample and WebJudge prompt | Built — Needs Wiring | `MIND2WEB_SAMPLE`, `webJudgePrompt` | Two sample tasks; no live judge job |
| Unbiased `pass^k` estimator | Implemented | `unbiasedPassPowerK` | 2/3 successes with k=3 scores 0 |
| `.dlbtrace.zip` step replay bundle | Planned P1 | New writer beside `run-trace.ts` | Zip contains redacted screenshot, UIA/DOM diff, decision route, timings, action, outcome |
| OSWorld / WindowsAgentArena release gate | Planned P2 | Release workflow | Tag fails if `pass@k`, step efficiency, or cost/latency budgets miss |
| GUI eval task helpers | Implemented | `packages/tools/src/gui-eval.ts` | Live GUI eval stays off unless explicitly enabled |

---

## 6. Pillar 4 — Safety, sandbox, secrets

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Permission levels 0–3 and Auto Review rules | Implemented | `packages/shared/src/types/bot.ts`, `packages/agent-core/src/permissions.ts` | `require` forces level 2; level 3 is Secure Handoff; `always_allow` returns 0 |
| Secure Handoff pause and resume | Implemented | Catalog tool `SecureHandoff`, protocol frame | Turn stays paused until the desktop returns control |
| Host confirm categories and password titles | Implemented | `packages/tools/src/host-computer.ts` | Password-like titles classify the step as password |
| Per-bot local machine access | Implemented | `Bot.localMachineAccess`, `hostMaster` | `never` / `always_confirm` / `always_allow`; one master bot |
| Host opt-in card, stop, resume | Implemented | `HostControlCard.tsx`, `host-session.ts` | Helper starts only after a host action is allowed |
| Safety-gate library | Built — Needs Wiring | `packages/tools/src/safety-gates.ts` | Tiers, injection wrap, nav allow-list, vault placeholders, watch mode, handoff digest check. Browser tools use injection wrap and nav allow-list. Host dispatch does not call the tier store |
| Deterministic Tool Policy Gateway L0–L3 | Planned P1 | New gate in front of catalog dispatch and `HostComputer` | Same inputs always yield allow, confirm, pause, or deny; L3 cannot be always-allowed |
| Structural pause on `IsPassword` and credential URLs | Implemented | `host-session.ts`, CDP sensitive-page check | A password or sensitive surface pauses host input until explicit Resume |
| Screenshot and log redaction before cloud calls | Implemented | `packages/desktop/src/host-capture.ts`, `host-session.ts` | Password rectangles are masked before thumbnail, screenshot, and model-facing capture. Uncertain masking omits that output |
| Vault placeholders never expanded into prompts | Built — Needs Wiring | `vaultPlaceholder`, `isVaultPlaceholder` | Placeholder format is defined; host prompts must keep it opaque |
| Sandbox VM vs real PC | Implemented | `@agentos/vm-manager` and host control | Both paths exist as separate systems |
| One-click Sandbox vs Protected PC | Planned P1 | Settings and onboarding step 2 | The choice is one control; Sandbox disables when Docker is down |
| Watch-mode pause on finance/mail/gov | Built — Needs Wiring | `needsWatchMode`, `watchShouldPause` | Tested; not the live host pause |
| Untrusted page-text wrapping | Implemented | `classifyInjections`, fast-lane prompt rule | Injection hits are wrapped before they are treated as instructions |
| MCP DNS pinning and untrusted envelopes | Implemented | `packages/tools/src/mcp.ts`, gateway | Private resolved addresses are rejected |

---

## 7. Pillar 5 — Skills, routines, memory

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Versioned skills with approval checkpoints | Implemented | `skills`, `skillVersions`, desktop skills UI | A skill stores steps, error policy, and a version snapshot |
| Skill draft from a plain-language description | Implemented | `packages/box-host/src/skill-draft.ts` | `parseSkillDraft` rejects empty names and more than 20 steps |
| Browser recording draft | Implemented | `packages/tools/src/recording.ts`, gateway recording routes | A recording of at most 10 minutes can draft steps |
| Teach recorder to a parameterized recipe | Built — Needs Wiring | `packages/tools/src/teach-repeat.ts` `TeachRecorder` | `toRecipe` returns an induced recipe; runner and desktop do not call it |
| Save as Skill from a verified run | Planned P1 | Activity header + gateway | A successful run becomes a skill; a failed or Esc-stopped run cannot |
| Workflow memory and provenance | Implemented | `packages/tools/src/workflow-memory.ts` | Page-derived recipes cannot authorize actions |
| Cron parse and next occurrence | Implemented | `packages/routines/src/index.ts` | Invalid cron is rejected; next occurrence is within one year or null |
| Gateway routine scheduler | Implemented | `scheduler.ts`, `routine-queue.ts`, `routine-trigger.ts` | Cron, webhook, connector event, file watch, and inter-bot triggers queue runs |
| Routine cap and history | Implemented | `packages/box-host/src/gateway.ts` | Creating a routine fails once the account already has 50; history is retained per routine |
| Desktop routine editor | Implemented | Automation workspace in `renderer.tsx` | User can create cron, webhook, and file-change routines and run one now after confirm |
| Save routine / schedule daily from the run card | Implemented | `InspectorRunCard` callbacks in `renderer.tsx` | Daily prefills cron `0 9 * * *` |
| Plain-English routine compiler | Planned P2 | In front of `isValidCron` | “every weekday at 9” shows the next run time and saves a valid cron |
| LocalScheduler stub | Built — Needs Wiring | `packages/tools/src/product-surface.ts` | Understands only `hourly` and `daily`; must not become a second scheduler |
| Semantic memory store | Implemented | `packages/memory/src/index.ts` | Scopes `agent`, `user`, `project`; user-authored rows resist automatic delete |
| Memory evidence and review suggestions | Implemented | Schema + desktop memory workspace | User can accept or dismiss a correction |
| Memory export | Implemented | `MemoryStore.export` | Export is account-scoped |
| Working / semantic / procedural labels in the viewer | Planned P2 | Memory workspace | Each row shows its layer; procedural rows include skills and recipes |
| User-editable memory viewer | Implemented | Desktop memory workspace | User can edit and delete a semantic fact today; layer labels are the P2 addition |

---

## 8. Pillar 6 — Desktop UX

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Three-pane workspace | Implemented | `renderer.tsx` `sp-left`, thread, `sp-right` | Sidebar, thread, and agent panel render together |
| Chat transcript, markdown, attachments | Implemented | `TranscriptView`, `AssistantMarkdown.tsx`, attachment client | Assistant markdown renders; links open through the main process |
| Composer paste and suggestions | Implemented | `composer-paste.ts`, `ComposerSuggest.tsx` | Draft survives conversation switches via localStorage |
| Activity run card with stop and pause | Implemented | `InspectorRunCard.tsx` | Stop and pause callbacks fire from the card |
| Esc interrupt | Implemented | `renderer.tsx` key handler sending `interrupt` | Esc during a run stops it |
| Take over control | Implemented | `renderer.tsx` Take over button | Control returns to the user |
| Host kill shortcut | Implemented | `KILL_SHORTCUT` in `host-computer.ts` | `CommandOrControl+Alt+Shift+K` is the documented kill chord |
| Live step list | Implemented | `ActivityGroup.tsx`, `LiveActivity.tsx`, `design/live-steps.css` | Steps appear while the run is active |
| Plain-English narration in Simple mode | Planned P0 | Timeline and pill | Simple mode shows sentences, not tool ids |
| Floating pet window | Implemented | `packages/desktop/src/pet/PetWindow.ts`, `NimbusKitty.tsx` | Companion window opens and mirrors theme attributes |
| Companion pill with pause, take over, stop | Planned P2 | Pet window restyle | Pill shows one narration line and the three controls; mascot skins are gone |
| Point-and-chat overlay | Implemented | `pet/PointAndChatOverlay.ts` | Overlay can target a screen point |
| Voice activity detection and mid-run steering | Implemented | `packages/desktop/src/voice-steer.ts`, `voice-gateway.ts` | A speech segment sends one `voiceUtterance` frame; silence sends none |
| Push-to-talk on the pill | Planned P2 | Pill + existing voice path | Hold shows interim transcript; release sends the utterance |
| Run timing panel | Implemented | `RunPerfPanel.tsx` | Panel stays hidden unless the perf flag is on |
| Command palette | Implemented | `command-palette.tsx` | Palette opens from the shell |
| Auto-update banner | Implemented | `UpdateBanner.tsx` | Packaged builds can show a restart banner |
| Size settings | Implemented | `SizeSettings.tsx`, `design/size-settings.ts` | User can change UI size |
| Monolithic renderer | Implemented | `renderer.tsx` (8,570 lines, 168 `useState`) | Current shell works; this row is the debt the next row removes |
| Feature-module split of the renderer | Planned P1 | `packages/desktop/src/features/*` | Modules in TRD §10; existing UI tests still pass |
| Simple mode with four setting groups | Planned P0 | Settings drawer | Model, PC control, appearance, updates only |
| Pro toggle | Planned P0 | Settings drawer | Reveals router, waterfall, grounding inspector, Auto Review |

---

## 9. Onboarding

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Account wall (Clerk or local create/token) | Implemented | `AuthShell.tsx`, `ClerkAuthScreen.tsx`, `renderer.tsx` | First launch can require sign-in before the workspace |
| Three-step dialog: connect, name agent, chat suggestion | Implemented | `components/Onboarding.tsx` | Label reads “Step N of 3”; suggestions come from `WELCOME_SUGGESTIONS` |
| Skip onboarding | Implemented | `onSkip={finishOnboarding}` | Skip enters the workspace |
| Guided tour: model, Protected PC, live Windows test | Planned P0 | [ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md) | No account required; step 3 types one line in Notepad |
| Ollama autodetect or one API key | Planned P0 | Tour step 1 | Invalid key stays on step 1; missing Ollama shows the key field |
| Esc demo during onboarding | Planned P0 | Tour step 2 | Continue stays disabled until Esc stops the demo |
| Time to first success under 60 s | Planned P0 | Tour telemetry `onboarding_completed.totalMs` | Median under 60 s on the reference procedure in the onboarding spec |

---

## 10. Visual system

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Token file, Figtree, JetBrains Mono | Implemented | `packages/desktop/src/design/tokens.css` | Components can read CSS variables |
| 14 palettes, 17 backgrounds, 25 marks | Implemented | `design/personalization.ts` | Pickers can select each id |
| Brand themes deadletter, kitty, ultron, glass | Implemented | `design/brand-themes.ts` | Picking a theme sets palette, background, and mark |
| Pet skins deadletter, kitty, ultron | Implemented | `pet/skins/*.tsx` | Each skin module renders |
| Legacy skin stylesheets | Implemented | `grok.css`, `design/google.css`, `design/spotify.css`, and the list in the UI spec §8.1 | They still participate in the cascade |
| Single soft-dark translucent theme | Planned P0 | `--dlb-*` tokens in the UI spec | Fresh profile shows one theme; palette grid is gone |
| Borderless cards, hairline composer, circular controls | Planned P0 | Composer, timeline, approval card | Computed radius ≥ 14 px and hairline `rgba(255,255,255,0.08)` on those widgets |
| Skin stylesheet deletion | Planned P0 | UI spec §8.3 | `grok.css`, `google.css`, and `spotify.css` are not imported |
| Light mode as the secondary theme | Planned P0 | `[data-theme="light"]` tokens | User can switch; dark remains the default |
| Night Mail preview | Implemented | `packages/desktop/src/design/night-mail.css`, `features/night-mail/` | Existing profiles stay on their current theme until preview or apply. New installations may default to Night Mail. Reset writes only `agentos:night-mail` |
| Destination picker and ownership strip | Implemented | `features/composer/`, `features/host/` | Chat, VM, and This PC are labeled choices. Chat sends no computer input. Stop, Pause, and Take over stay reachable |

---

## 11. Connectors, MCP, and multi-agent

These are implemented core features. They stay. They are not part of the six consumer pillars.

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Gmail, Calendar, Drive connectors | Implemented | `packages/connectors` | Connect uses the gateway OAuth callback |
| Microsoft OneDrive, Outlook, Teams, SharePoint | Implemented | `packages/connectors/src/services.ts` | One Microsoft OAuth connection covers the Graph services |
| Salesforce connector | Implemented | `packages/connectors` | Query and record actions exist |
| MCP discovery, call, health | Implemented | `packages/tools/src/mcp.ts`, `mcp-health.ts` | Health refreshes; dynamic offloading is default on |
| Subagents with stall, steer, cancel | Implemented | `subagents` table, catalog tools | Parent receives the child result |
| Peer messages and hop budget | Implemented | `SendToAgent`, `peer-hops.ts` | Hop budget stops a reply chain |
| Signed webhooks | Implemented | `webhooks.ts` | Delivery retries with backoff |
| PublishApp | Implemented | `packages/box-host/src/app-publisher.ts` | Secrets are scanned before publication |
| App publishing, voice gateway, WebRTC screen | Implemented | `app-publisher.ts`, `voice-gateway.ts`, `webrtc-client.ts` | Desktop can attach to the published paths |

---

## 12. Parked stubs

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Rust/Tauri UIA port | Built — Needs Wiring | `rustUiaStub()` in `product-surface.ts` | Returns `parked`. Not on the roadmap; the P1 sidecar is a small helper, not this port |
| PiP / RDP virtual desktop | Built — Needs Wiring | `pipDesktopStub()` | Returns `parked`. Out of scope for the six pillars |
| Recipe marketplace import/export | Built — Needs Wiring | `exportRecipe`, `importRecipe` | JSON round-trip helpers only |
| Pricing waitlist copy | Built — Needs Wiring | `PRICING_COPY` | Copy only; no payment processor. Non-goal |

---

## 13. How to read a row during implementation

1. If the status is **Implemented**, a change must not regress the acceptance cell.
2. If the status is **Built — Needs Wiring**, the first commit calls the existing function from the product path and adds a test at that call site. Do not rewrite the primitive unless the acceptance cell requires new behavior.
3. If the status is **Planned**, the acceptance cell is the definition of done for that priority.
4. A row moves to **Implemented** only when the product path calls it and the acceptance check passes. Exporting the function is not enough.

---

## 14. Control and desktop

| Feature | Status | Where | Acceptance |
| --- | --- | --- | --- |
| Decision API v2 records | Implemented | `packages/shared/src/types/decision-api.ts` | Task, Observation, Decision, Policy verdict, Result, and Route validate at runtime. Older clients may omit the fields |
| Exact inference session IDs | Implemented | `packages/inference/src/decision-router.ts`, `fallback.ts` | Ranking uses session and model, not provider ID. An empty eligible chain stays empty. Adaptive ranking stays off |
| Observation identity | Implemented | `host-session.ts`, `host-observation.ts` | Capture, marks, OCR, window, tab, and coordinate transform share one observation ID. A numbered mark is valid only for that observation |
| Invoice fixture demonstration | Implemented | `bench/invoice-demo.ts` | Three fixture trials append `INV-085 · $7 due 9 May` once. Live Notepad on this PC was not run |
| Host platform capability gaps | Implemented | [HOST_PLATFORM_CAPABILITIES.md](./HOST_PLATFORM_CAPABILITIES.md) | Windows is the validated host path. macOS and Linux are not independently validated |
| Targeted host captures | Planned P2 | `host-session.ts` `grabScreen` | Host capture still grabs the full display. `screenshotCrop` is unused by that path |
