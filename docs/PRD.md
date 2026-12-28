# Product Requirements Document

**Product:** DeadLettersBot (desktop shell) on the AgentOS runtime (`@agentos/*`)  
**Document status:** Current product contract  
**Grounded in:** `main` at `2ed1f5bb` (`speed upgrade`), including merged PR #20 (`7acee54`, Decision API commit `c26b36b`)  
**Audience:** Product, design, and engineering  
**Companions:** [TRD.md](./TRD.md), [UI_DESIGN_SPEC.md](./UI_DESIGN_SPEC.md), [ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md), [FEATURE_MATRIX.md](./FEATURE_MATRIX.md), [PROJECT_STATUS.md](./PROJECT_STATUS.md)

This document replaces the October 2026 “Grok Bot Clone — AgentOS” PRD. That draft described a cloud-VM clone of a closed agent product. The product that is in the repository today is a self-hostable agent runtime with a Windows-first desktop that can drive the user’s own PC. The sections below separate **what the code does now** from **what this contract requires next**. Status labels match [FEATURE_MATRIX.md](./FEATURE_MATRIX.md): Implemented, Built — Needs Wiring, Planned.

---

## 1. Vision

DeadLettersBot is a computer-using agent people can trust with a real Windows desktop, fast enough that a step feels like a click and clear enough that a first-time user can watch it succeed before they ever open settings.

Two products share one repository:

1. **Developer core.** The `@agentos/*` packages, the headless gateway, the typed SDK, and replayable run records. A developer can self-host the stack, pin a model, call the HTTP and WebSocket API, and inspect why a turn chose a provider and a tool.
2. **Consumer shell.** The Electron app in `packages/desktop`. It should feel like a calm companion on Windows: one model choice, one safety control, a live narration of what the agent is doing, and an instant stop.

The open-source core stays headless and replayable. The desktop shell hides that machinery until the user turns on Pro.

---

## 2. Personas

### 2.1 Consumer operator (primary desktop persona)

Someone on Windows who wants a task finished on their computer: open a site, fill a form they already understand, file a document, read a number off the screen. They will paste one API key or use a local model. They will not configure CDP ports, provider chains, or Auto Review regexes on day one.

They need:

- A first success on their own PC in under 60 seconds ([ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md)).
- Plain-English narration of the current step.
- Pause, Take Over, and Resume, plus `Esc` as an emergency stop.
- A hard stop before passwords, 2FA, and payments.
- A way to save a run that worked and run it again later.

### 2.2 Developer / self-hoster (primary core persona)

Someone who runs the monorepo, the Docker Compose stack, or the Helm chart, and extends tools, providers, or evals. They need:

- Stable package boundaries (`@agentos/box-host`, `@agentos/inference`, `@agentos/tools`, `@agentos/sdk`, and the rest in §4 of the TRD).
- A pre-flight Decision API they can unit-test without a network call.
- Golden traces and a CI eval gate that fail closed.
- Permission levels, audit rows, and redaction rules that are deterministic.

The desktop Pro toggle exists for this persona when they are using the shell: Decision Router reasons, latency waterfalls, the grounding inspector, and Auto Review rules.

### 2.3 Explicitly secondary

Multi-bot “chief of staff” coordination, connector-heavy office automation, and Kubernetes multi-host operation remain supported by the runtime. They are not the story the first-run shell tells.

---

## 3. Problem statement

Three failures define the product gap. Each one is visible in the current tree.

### 3.1 Speed

A desktop step still round-trips a model, a screen read, and an input injection. The fast path added in `2ed1f5bb` (`packages/box-host/src/fast-host-lane.ts`, `packages/box-host/src/local-host-executor.ts`) cuts the prompt to the task, the plan, and a short mark list, and it can open a URL with `Start-Process` before a model call. It still issues **one** JSON action per model reply.

The VM `Computer` tool already allows a batch of up to five micro-steps (`HOST_BATCH_LIMIT` in `packages/tools/src/host-computer.ts`, prompt rule in `packages/agent-core/src/prompt.ts`). That batch is not speculative, and it is not what the Windows fast lane uses.

Timing today is a turn clock, not a step waterfall. `packages/box-host/src/run-trace.ts` records time to first token, model-call count, browser cold start, and per-tool duration. It does not record `capture_ms`, `uia_ms`, `ttft_ms`, and `exec_ms` per host step. `docs/perf/baseline.md` documents turns that can run for many minutes inside `BOT_TIME_BUDGET_MS` (900s) and `BOT_STEP_BUDGET` (50).

**Target:** median under 800 ms and P95 under 1.5 s for steps resolved by UI Automation or DOM, with the waterfall above on every such step.

### 3.2 Accuracy

Grounding is split across several mechanisms that do not yet form one ladder:

| Layer | Where it lives now | Gap |
| --- | --- | --- |
| Native / PowerShell / filesystem | `HostComputer` action `run` and `launch` in the fast-lane system prompt; `host-driver.ts` `openUrl` / `launchApp` | Strong for “open this URL” and file commands. Not chosen by a router that prefers it over vision. |
| Edge / Chrome CDP | `packages/desktop/src/host-browser-cdp.ts` | Off unless `AGENTOS_HOST_BROWSER_CDP=1` **and** `AGENTOS_HOST_BROWSER_CDP_URL` is set. `host-session.ts` tries it inside `uiaAct` for Chromium windows, then falls back. |
| Windows UIA | Long-running PowerShell helper in `host-driver.ts` (`elements`, `perceive`, `uiaAct`); `diffHostControls` in `host-computer.ts` | Real UIA, including `IsPassword`. It is not a separate incremental sidecar with a &lt;40 ms budget. `rustUiaStub()` in `product-surface.ts` is parked. |
| OCR and vision | `Windows.Media.Ocr` inside `perceive`; optional OmniParser V2 icon ONNX in `host-icons.ts`; `mixtureOfGrounding` in `mixture-grounding.ts` | OCR runs on Windows inside the helper. The mixture router (a11y → OCR → vision endpoint → human) is a library used by tests, not the host session. Vision weights are not bundled. `AGENTOS_VISUAL_GROUNDING` and `AGENTOS_LOCAL_OCR` default off. |

The contract is a single 4-tier ladder. Vision (OmniParser V2, UI-TARS, or Moondream, local or remote) runs only after UIA and DOM miss.

### 3.3 Fighter-jet UX

`packages/desktop/src/renderer.tsx` is 8,570 lines and holds 168 `useState` hooks. Settings, chat, memory, routines, connectors, security, host control, and onboarding all live in that component.

Personalization exposes **14 palettes** (`PALETTES` in `packages/desktop/src/design/personalization.ts`; 12 of them are `LEGACY_PALETTE_IDS`), **17 chat backgrounds**, and **25 companion marks**, on top of four brand themes (`deadletter`, `kitty`, `ultron`, `glass`) and three pet skins (`pet/skins/deadletter.tsx`, `kitty.tsx`, `ultron.tsx`). Competing stylesheets include `grok.css` (1,572 lines), `design/google.css` (2,289), `design/spotify.css` (1,492), `design/product.css`, `style.css` (4,564), `ultron.css`, `liquid-glass.css`, and `glass.css`.

First run today is an account wall (`AuthShell` plus Clerk or local create/token) and then `Onboarding.tsx`, which is three steps: connect the gateway, name an agent, pick a **chat** suggestion from `WELCOME_SUGGESTIONS`. Those suggestions (“What can you help me with?”, “Review my connected accounts”, “Plan a recurring routine”, “Look something up”) do not drive a Windows demo. The user can skip.

**Target:** Simple mode shows four settings. Pro reveals the instruments. One visual system. A three-step tour that ends with a live Windows success. See §7 and §8.

---

## 4. Product principles

1. **Do the cheap, deterministic thing first.** PowerShell, filesystem, and CDP outrank a screenshot model.
2. **One action the user can see, one sentence that explains it.** Narration is part of the step, not a log dumped at the end.
3. **Secrets never enter a cloud prompt.** Password fields, 2FA, and payment surfaces pause before a provider call. Redaction happens before the request is built.
4. **A run that worked should be replayable and saveable.** Traces and skills come from verified steps, not from a prompt the user has to rewrite.
5. **Simple is the default.** Pro is one toggle, not a second product.
6. **The core stays headless.** Every desktop behavior that matters has a package-level function an SDK caller or a CI fixture can run without Electron.

---

## 5. What exists today (scope baseline)

The runtime on `main` already includes:

- A Hono gateway, WebSocket turns, Postgres/Redis/MinIO, Docker and Kubernetes VM backends, and a typed `@agentos/sdk` generated from OpenAPI.
- Multi-provider inference (xAI, OpenAI, Anthropic, Google, NVIDIA NIM, Groq, DeepSeek, Cerebras, Together, Fireworks, OpenRouter, OpenAI-compatible, Ollama) with per-role routing (`packages/inference/src/role-router.ts`) and a pre-flight Decision API (`packages/inference/src/decision-router.ts`) called from `FallbackSession` before any network request.
- Tools for files, shell, VM browser (`Computer` and `Browser*`), the user’s real PC (`HostComputer`), web search/fetch, memory, skills, routines, Google/Microsoft/Salesforce connectors, MCP, subagents, and `PublishApp`.
- Approvals at permission levels 0–3 (`packages/shared/src/types/bot.ts`), Auto Review rules, and `SecureHandoff`. Level 3 is reserved for handoff; a “require” rule forces level 2 (`packages/agent-core/src/permissions.ts`).
- Desktop chat, a right-hand activity panel (`InspectorRunCard` with Stop, Pause, Save routine, Schedule daily), host opt-in (`HostControlCard`), a floating pet (`packages/desktop/src/pet`), point-and-chat, voice activity detection (`voice-steer.ts`) and a voice gateway, a dev run-timing panel (`RunPerfPanel`), and an update banner.
- CI that typechecks, lints, builds, runs unit tests, `scripts/run-eval-suite.mjs`, and `scripts/ci-eval-gate.mjs` (`pass^3` floor 0.8, cost per success ceiling $0.25, mock inference).

That baseline is necessary and it is not the consumer product this PRD specifies. The six pillars below are the delta.

---

## 6. The six pillars

Each pillar states the user outcome, the current code, and the required outcome. Engineering design is in the TRD. Acceptance rows are in the feature matrix.

### Pillar 1 — Hybrid UIA/DOM and vision grounding

**Outcome:** The agent hits the right control without a screenshot whenever the OS or the browser can name it.

**Ladder (required order):**

1. **Native / PowerShell / filesystem APIs.** Open apps and URLs, read and write files, and query processes with `HostComputer` `run` / `launch` before any pixel model.
2. **Zero-config Edge/Chrome CDP.** Auto-attach to the user’s Edge or Chrome. `host-browser-cdp.ts` becomes the default for Chromium windows, not an env-var opt-in that also requires a debugging URL.
3. **Lightweight Windows UIA incremental diff.** A sidecar that reports control changes in under 40 ms. Today’s PowerShell `perceive` plus `diffHostControls` is the behavior to preserve; the sidecar is the latency shape to reach. `IsPassword` stays a first-class property.
4. **Vision last.** `Windows.Media.Ocr` (already in the helper) and a local or remote vision model — OmniParser V2 (the icon detector in `host-icons.ts` is the in-repo piece), UI-TARS, or Moondream — only when tiers 1–3 miss. `mixtureOfGrounding` is the router to call from the host session. No detector weights ship inside the git tree.

**Non-negotiable:** A healthy UIA or DOM ref is never replaced by a vision guess.

### Pillar 2 — Speculative action batching, caching, and a sub-second step pipeline

**Outcome:** Predictable UI steps run as a short batch. Repeated steps skip the model. The user can see which slice of the second was spent on capture, UIA, the model, and input.

**Required:**

- Speculative micro-batches of 2–4 actions with explicit preconditions, on the Windows fast lane. The existing VM `Computer` batch (up to 5, stop on failed `expect`) is the precedent, not the implementation.
- `ActionCache` (`packages/tools/src/action-cache.ts`) consulted by `FastHostLane`. The class is an in-memory map keyed by instruction, normalized URL, and accessibility digest. Browser tools already construct one (`packages/tools/src/browser-tools.ts`) and `harness-store.ts` can snapshot it to JSON. The fast lane does not. Durability for the host lane is SQLite, not another JSON file in `tmpdir`.
- Screenshots are delta or region-of-interest only when the step actually needs vision. `screenshotCrop` and `preferDiffOutline` in `token-hygiene.ts` are the library functions; host `grab` still captures a rectangle the caller chooses.
- Settle detection stays event-driven. The helper already returns `settled` after 120 ms of stillness or `unchanged` by `min(maxMs, 260)` (`HostDriver.settle` in `host-driver.ts`). Fixed multi-second sleeps are not the success path.
- Every UIA/DOM step emits `capture_ms`, `uia_ms`, `ttft_ms`, and `exec_ms`. Product target: **median &lt; 800 ms, P95 &lt; 1.5 s**.

### Pillar 3 — Automated evals and replayable traces

**Outcome:** A regression is a file you can diff, and a release cannot ship if the Windows suite or the public benchmark slips.

**Required artifact:** `.dlbtrace.zip` per step bundle containing a redacted screenshot, the UIA or DOM diff, the decision-route record, timings, the action, and the outcome. This format does not exist yet. What exists:

- `RunTrace` timings and optional `AGENTOS_RUNS_LOG` JSONL (`run-trace.ts`).
- `BehaviorTrace` golden traces that keep tool name and argument **keys**, not values (`golden-trace.ts`), plus `diffTrace` and `golden-leak-scan.ts`.
- `packages/box-host/src/eval-benchmark.ts` with unbiased `pass^k` (`unbiasedPassPowerK`) and a provider price table.
- `INJECTION_CASES` and `attackSuccessRate` (`injection-suite.ts`).
- `WINDOWS_MINI_TASKS`: 30 named tasks in `eval-suites.ts`. `writeWindowsMiniManifest` writes JSON. Nothing in CI executes them against Windows UIA.
- WebVoyager task metadata and a two-task Mind2Web sample. No OSWorld or WindowsAgentArena runner.

**Eval pyramid:**

| Tier | When | What | Gate |
| --- | --- | --- | --- |
| 1. PR | Every pull request | Deterministic golden traces on the existing fixture runner, plus the prompt-injection suite | `pass^3` and cost ceiling already enforced by `scripts/ci-eval-gate.mjs` for mock fixtures. Injection ASR is part of the same required gate once wired into that script. |
| 2. Nightly | Scheduled Windows runner | The 30-task mini-suite actually executed | Pass rate, step count, and the step-latency budget |
| 3. Release | Before a tagged desktop release | OSWorld and WindowsAgentArena regression | `pass@k`, step efficiency, and cost/latency budgets. A miss blocks the release. |

### Pillar 4 — OS sandbox, granular approval, and secret guardrails

**Outcome:** The agent can work on the real PC only inside a policy the user can explain in one sentence, and it cannot see or transmit a secret.

**Required Tool Policy Gateway**, deterministic, in front of every tool:

| Level | Name | Examples |
| --- | --- | --- |
| L0 | Read-only | Screenshot, UIA tree, file read, web search |
| L1 | Reversible local | Launch an app, type into Notepad, create a file in the workspace |
| L2 | External or side effect | Send mail, post, submit a form, connector writes |
| L3 | Destructive, credential, or payment | Delete, pay, password, 2FA, install |

Today’s levels 0–3 and `safety-gates.ts` (`read | fill | submit | payments`, in-memory `PermissionStore`, `NavAllowList`, `PASSWORD_BLUR_CSS`, watch-mode on bank/mail/gov hosts) are the pieces. `safety-gates.ts` is used by browser tools for injection wrapping and nav allow-lists. It is not the gateway for `HostComputer`.

**Also required:**

- Structural pause when UIA `IsPassword=true` or the URL/domain matches a credential, 2FA, or payment heuristic. The helper already refuses to read password values (`IsPassword` in `host-driver.ts`). The product pause is the missing half: stop the turn and hand the keyboard back.
- Screenshot and log redaction **before** a cloud model call. Vault placeholders (`{{vault:domain:password}}`) must remain placeholders in prompts.
- One click chooses **Sandbox** (the existing Docker VM, `packages/vm-manager`) or **Protected PC** (host control with the gateway above). `localMachineAccess` is already `never | always_confirm | always_allow`, and only one bot may be `hostMaster`. The shell does not present that choice as the onboarding toggle.

### Pillar 5 — Skills, routines, and cross-task memory

**Outcome:** A verified run becomes a skill. A sentence becomes a schedule. The user can see and edit what the agent remembers.

**Required:**

- **Save as Skill.** `TeachRecorder` (`packages/tools/src/teach-repeat.ts`) compiles recorded events into a recipe via `induceRecipe`. Nothing in the runner or the desktop calls it. The button compiles a verified host or browser run into a parameterized skill (`skills` / `skillVersions` already exist; `skill-draft.ts` parses a model-written draft; the desktop can already create skills from a description). Cached steps from Pillar 2 ride along.
- **Routines in plain English.** `packages/routines` parses five-field cron. The gateway schedules cron, webhooks, connector events, file watches, and inter-bot messages (`scheduler.ts`, `routine-trigger.ts`). The activity panel can prefill cron `0 9 * * *`. The compiler from “every weekday at 9” to that cron expression is the product gap. `LocalScheduler` in `product-surface.ts` only understands the literals `hourly` and `daily` and is not the gateway scheduler.
- **Three memory layers, one viewer.**

  | Layer | Meaning | Code to build on |
  | --- | --- | --- |
  | Working | This turn’s plan, marks, and recent tool results | Turn transcript, `RunTrace`, `packages/inference/src/compaction.ts` |
  | Semantic | Durable facts about the user, the project, and the bot | `MemoryStore` scopes `agent` \| `user` \| `project` (`packages/memory`), evidence and review suggestions |
  | Procedural | How to do a task on a site or app | `WorkflowMemory` / `InducedRecipe`, skills, `ActionCache` entries |

  The desktop already has a memory workspace (list, edit, accept/dismiss suggestions). It does not label these three layers or show procedural recipes beside facts.

### Pillar 6 — Smooth UX

**Outcome:** While the agent works, the user always knows what is happening and can take the mouse back in one gesture.

**Required shell:**

- A floating companion pill (the pet window in `packages/desktop/src/pet` is the surface to reshape; `LivePill` is only a status chip).
- Live plain-English step narration (the activity panel and `ActivityGroup` / `live-steps.css` are the content; the copy must stay in user language, not tool names, in Simple mode).
- `Esc` stops the run immediately. The renderer already sends an `interrupt` frame on Escape, and `host-computer.ts` defines `ESC_DOUBLE_MS` (450) plus `KILL_SHORTCUT` (`CommandOrControl+Alt+Shift+K`). The product requirement is one obvious `Esc`, demonstrated during onboarding.
- One-click Pause, Take Over, and Resume. `InspectorRunCard` already has stop and pause. Take over exists as a control in `renderer.tsx`. They become first-class on the pill and in the tour, not only inside the agent panel.
- Push-to-talk. `voice-steer.ts` does client VAD and sends `voiceUtterance` frames; `voice-gateway.ts` can transcribe. The consumer gesture is hold-to-talk on the pill, not a settings page.

Visual rules for these widgets are in [UI_DESIGN_SPEC.md](./UI_DESIGN_SPEC.md).

---

## 7. Onboarding

**Locked flow:** a guided three-step tour with a live Windows test **before** the main workspace. Full screens, fallbacks, and telemetry are in [ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md).

| Step | User does | Done when |
| --- | --- | --- |
| 1. Model | Accept a detected local Ollama, or paste one cloud API key | A one-token or one-tool probe succeeds. No account is required. |
| 2. Protected PC | Read Sandbox vs Protected PC, turn host control on, and press `Esc` once in a demo | The kill path is proven on this machine |
| 3. Live test | Click one safe Windows task | The user sees the agent finish in under 60 seconds, then lands in the workspace |

`Onboarding.tsx` today is a different three steps (gateway, agent name, chat suggestion) and it sits behind `AuthShell`. That gate is what this tour replaces. Skip remains available and must be recorded; the success metric below counts only people who finish step 3.

---

## 8. Simple settings and a smaller renderer

**Simple mode (default)** shows four groups:

1. Model / provider
2. PC control and safety tier (Sandbox vs Protected PC, plus the L0–L3 default)
3. Theme / companion (one theme, one companion, light or dark)
4. Updates

**Pro** is a single toggle. It reveals Decision Router telemetry, the step latency waterfall, the UIA/CDP grounding inspector, and Auto Review rules. Those screens can keep using `RunPerfPanel`, `run-trace.ts` decision notes, and the existing security workspace. They must not appear in Simple mode.

**Architecture:** split `renderer.tsx` into feature modules along the boundaries that already exist as components or workspaces: shell layout, chat thread, composer, activity/inspector, library, memory, routines, connectors, security, model settings, host control, onboarding, and pet. The TRD lists the target modules. Behavior stays the same until a module is moved; this is a decomposition, not a redesign of information architecture. The layout regions `sp-left`, `sp-body`, and `sp-right` stay.

---

## 9. Visual system

One theme. The primary theme is a Raycast-style soft dark translucent charcoal (`#111111`–`#161616`), large radii (14–18 px), 1 px hairlines at `rgba(255,255,255,0.08)`, deep soft shadows, muted labels, and quiet hover fills.

Widgets follow a Claude/Amie pattern: borderless soft cards, faint dividers, circular controls, a floating hairline composer. The 14 palettes, the three mascot families, and the legacy skins listed in §3.3 are retired behind that system. Spec and migration order: [UI_DESIGN_SPEC.md](./UI_DESIGN_SPEC.md).

The layout structure stays: left library, center thread and composer, right activity panel, floating companion.

---

## 10. North-star metrics

| Metric | Definition | Target |
| --- | --- | --- |
| Time to first success | Onboarding step 1 start → step 3 task success, cold app | &lt; 60 s median on a reference Windows 11 laptop |
| UIA/DOM step latency | Sum of `capture_ms + uia_ms + ttft_ms + exec_ms` when vision was not used | Median &lt; 800 ms, P95 &lt; 1.5 s |
| Vision resort rate | Share of host steps that reach tier 4 | Reported; a rise is a grounding regression, not a win |
| First-week skill saves | Verified runs saved as skills / successful host runs | Rising; no numeric floor until the button exists |
| Secret egress | Cloud requests that contain password, OTP, or raw payment PAN | Zero |
| PR eval gate | `pass^3` on the fixture suite, injection ASR | `pass^3` ≥ 0.8 (already the CI floor); ASR 0 on the checked-in injection cases |
| Release benchmark | OSWorld / WindowsAgentArena `pass@k`, steps per success, USD and ms per success | Budgets set in the release checklist before the first gated tag; a miss blocks the tag |
| Simple-mode settings depth | Visible settings groups before Pro | 4 |

Latency and secret-egress metrics are release blockers for the P0 host path. Benchmark budgets are release blockers for P2.

---

## 11. Non-goals

- A mandatory DeadLettersBot account, Clerk wall, or license server on the consumer path. Clerk remains available for deployments that already set the keys. Local token login stays for tests.
- Bundling OmniParser, UI-TARS, or Moondream weights in the git repository or the default installer.
- Replacing the Docker/Kubernetes VM, connectors, MCP, or multi-bot roster. They stay in the core.
- A native mobile app, a voice **call** product, or a payments processor. `PRICING_COPY` in `product-surface.ts` is waitlist copy, not a billing system.
- Per-bot isolated VMs. Bots on an account still share one VM. Host control stays one `hostMaster` bot.
- A ground-up visual redesign that throws away the three-pane layout.
- Rewriting UIA in Rust/Tauri. `rustUiaStub` stays parked. The sidecar can be a small native helper beside the existing PowerShell host.
- Teaching the model to type passwords “just this once.”

---

## 12. Roadmap

Phases are dependency order, not a calendar.

### P0 — First success and a safe, faster host step

- Guided onboarding (Pillar-adjacent §7) with Ollama autodetect or one API key, the `Esc` demo, and one live Windows task.
- CDP auto-attach on by default for Edge/Chrome, with UIA fallback when attach fails.
- Fast-lane consultation of `ActionCache` for repeated host/browser steps; record `capture_ms`, `uia_ms`, `ttft_ms`, `exec_ms`.
- Structural password / 2FA / payment pause on the host path, and redaction before cloud calls.
- Simple mode: four settings. Pro toggle hides the rest.
- Apply the design tokens in the UI spec to the existing layout (skins can be deleted in the same change or immediately after; they must not remain selectable).

### P1 — Replay, policy, and reuse

- Speculative 2–4 action batches with preconditions on `FastHostLane`.
- SQLite-backed action cache.
- UIA incremental sidecar and the &lt;40 ms diff budget.
- `.dlbtrace.zip` writer and a desktop “open trace” affordance in Pro.
- Nightly execution of `WINDOWS_MINI_TASKS`.
- Tool Policy Gateway unifying permission levels and `safety-gates.ts`.
- Sandbox vs Protected PC as the single PC-control control.
- Save as Skill from a verified run, wired through `TeachRecorder`.
- Split `renderer.tsx` into the modules in the TRD, with the existing UI tests still passing.

### P2 — Benchmarks, memory, and routines people can say out loud

- OSWorld and WindowsAgentArena release gate.
- Vision endpoint (UI-TARS / Moondream / hosted OmniParser) invoked only on UIA/DOM miss, behind `mixtureOfGrounding`.
- Plain-English routine compiler in front of `packages/routines`.
- Memory viewer that shows working, semantic, and procedural layers and lets the user edit or delete each row.
- Companion pill narration and push-to-talk polished to the UI spec.
- Delta/ROI screenshots as the only vision capture path.

---

## 13. Release acceptance for this contract

A build matches this PRD when:

1. A new Windows user with Ollama, or with one valid cloud key, finishes the guided tour and sees the demo task succeed in under 60 seconds without creating an account.
2. A repeated UIA/DOM task on that machine reports a median step time under 800 ms in the Pro waterfall.
3. Focusing a password field pauses the agent and the following model request contains no password pixels or characters.
4. Simple mode shows four setting groups. Pro reveals router, waterfall, grounding, and Auto Review.
5. CI still runs the fixture `pass^3` gate, and the injection suite is part of that job.
6. The desktop no longer offers the 14 legacy palettes or the three competing mascot themes as equal skins.

Items 1–4 are P0. Item 5’s injection leg and item 6’s full skin deletion can land with P0 or at the start of P1, and they are required before the contract is marked done.
