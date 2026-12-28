# Technical Requirements Document

**Product:** DeadLettersBot / AgentOS  
**Grounded in:** `main` at `2ed1f5bb`, including PR #20 Decision API  
**Companions:** [PRD.md](./PRD.md), [FEATURE_MATRIX.md](./FEATURE_MATRIX.md)

This TRD replaces the October 2026 technical requirements draft. It describes the system that is in the repository, then the interfaces the six product pillars require. Requirements use **SHALL** for the target design and **today** for current behavior. File paths are the implementation anchors.

---

## 1. System context

```mermaid
flowchart TB
  subgraph shell [Desktop shell — packages/desktop]
    renderer["renderer.tsx workspace"]
    main["Electron main.ts"]
    driver["host-driver.ts PowerShell helper"]
    cdp["host-browser-cdp.ts"]
    pet["pet companion window"]
    renderer --> main
    main --> driver
    main --> cdp
    main --> pet
  end

  subgraph gateway [Gateway — packages/box-host]
    ws["WebSocket /ws"]
    runner["runner.ts turn loop"]
    fast["FastHostLane"]
    local["LocalHostExecutor"]
    trace["RunTrace"]
    runner --> fast
    runner --> local
    runner --> trace
  end

  subgraph intel [Inference — packages/inference]
    roles["role-router.ts"]
    decide["decision-router.ts"]
    fallback["fallback.ts FallbackSession"]
    providers["providers/*"]
    roles --> decide --> fallback --> providers
  end

  subgraph tools [Tools and memory]
    catalog["agent-core catalog"]
    hosttool["tools/host-computer.ts"]
    cache["tools/action-cache.ts"]
    gates["tools/safety-gates.ts"]
    mem["packages/memory"]
    routines["packages/routines"]
  end

  subgraph data [Data plane]
    pg[(PostgreSQL)]
    redis[(Redis)]
    minio[(MinIO)]
    vm["vm-manager Docker or Kubernetes"]
  end

  renderer -->|"prompt, interrupt, approvals"| ws
  ws --> runner
  runner --> roles
  runner --> catalog
  runner --> hosttool
  hosttool -->|"HostComputer"| main
  runner --> mem
  runner --> routines
  runner --> pg
  runner --> redis
  runner --> minio
  runner --> vm
```

The consumer path for a Windows task is: desktop prompt → gateway turn → `FastHostLane` or the full runner → `HostComputer` → Electron main → PowerShell helper (and CDP when enabled) → observation back to the model → `SendToUser`.

The developer path can skip the desktop: `@agentos/sdk` talks to `/v1` and `/ws`.

---

## 2. Monorepo packages

| Package | Path | Responsibility on `main` |
| --- | --- | --- |
| `@agentos/shared` | `packages/shared` | Drizzle schema, Redis client, blob client, protocol frames, `PermissionLevel`, `RunTimings`, observability metrics |
| `@agentos/inference` | `packages/inference` | Provider adapters, role routing, compaction, fallback, pre-flight Decision API |
| `@agentos/agent-core` | `packages/agent-core` | Tool catalog, permission check, system prompt including the Computer batch rule |
| `@agentos/tools` | `packages/tools` | Browser/host tool implementations, action cache, safety gates, grounding helpers, eval suites, teach/repeat, workflow memory |
| `@agentos/box-host` | `packages/box-host` | Gateway, runner, fast host lane, local Ollama executor, traces, scheduler, skill drafts, voice gateway, eval benchmark |
| `@agentos/memory` | `packages/memory` | `MemoryStore` CRUD and export, account-scoped |
| `@agentos/routines` | `packages/routines` | Five-field cron parse, match, and next occurrence |
| `@agentos/connectors` | `packages/connectors` | Gmail, Calendar, Drive, OneDrive, Outlook, Teams, SharePoint, Salesforce actions |
| `@agentos/vm-manager` | `packages/vm-manager` | Docker and Kubernetes VM lifecycle, egress allowlists, idle GC |
| `@agentos/sdk` | `packages/sdk` | Typed client generated from the checked-in OpenAPI document |
| `@agentos/desktop` | `packages/desktop` | Electron main, renderer, host driver, CDP attach, pet, voice client |

`packages/tools/src/host-computer.ts` and `packages/desktop/src/host-computer.ts` are kept as the same tool layer. Native input stays in the desktop helper.

### 2.1 Persistence tables

`packages/shared/src/db/schema.ts` defines `accounts`, `bots`, `conversations`, `turns`, `steps`, `auditLog`, `memories`, `memoryEvidence`, `memoryReviewSuggestions`, `memoryExtractionJobs`, `memorySynthesisJobs`, `skills`, `skillVersions`, `routines`, `automationShadows`, `routineRuns`, `connectorAccounts`, `apiKeys`, `mcpServers`, `webhookSubscriptions`, `webhookDeliveries`, and `subagents`.

A bot row carries `localMachineAccess` (`never` \| `always_confirm` \| `always_allow`), `hostMaster`, `memorySettings`, and `approvalSettings` (`autoReviewRules`, `defaultLevel`).

---

## 3. Turn loop and the fast host lane

### 3.1 Full loop (today)

`packages/box-host/src/runner.ts` assembles context, calls inference, dispatches catalog tools, checkpoints, and settles. Budgets documented in `docs/perf/baseline.md`: wall clock `BOT_TIME_BUDGET_MS` 900_000, `BOT_STEP_BUDGET` 50, `BOT_TOKEN_BUDGET` 1_000_000.

Computer-mode tasks (`packages/box-host/src/computer-mode.ts`) block `FetchURL`, `SearchWeb`, `WriteFile`, and `AppendFile` so the model cannot pretend a fetch is a click.

### 3.2 Fast lane (today, from `2ed1f5bb`)

`fastHostEligible` in `fast-host-lane.ts` returns true only when all of the following hold:

- `AGENTOS_FAST_HOST` is not `"0"`
- The intent brief exists, `onScreen` is true, and `kind` is `app_action`, `research`, `create`, or `compare_options`
- `askFirst` and `confirmBefore` are empty
- Prompt length ≤ 1,200 and brief steps ≤ 14
- The prompt does not match `OTHER_TOOLS` (email, calendar, Drive, Slack, Notion, Spotify, remember, schedule, routine, skill, subagent, connector, MCP, and similar)

`openingHostAction` turns a leading “open &lt;url&gt;” into `Start-Process`. `scriptedBrief` accepts a numbered harmless browse script and skips the intent call. `FastHostLane` keeps marks, screen text, and a short history, and `parseLaneReply` accepts one JSON action (`screenshot`, `click`, `type`, `key`, `run`, `launch`, `elements`, `windows`, `focus`, `scroll`, `wait`, `answer`).

`runner.ts` constructs `FastHostLane` when `fastHostEligible` is true (around the call site that imports it). The lane does not import `ActionCache`, `mixtureOfGrounding`, or `safety-gates`.

### 3.3 Local executor (today)

`LocalHostExecutor` in `local-host-executor.ts` asks a local Ollama model for one constrained action. It keeps at most 32 marks, at most 8 local steps in a streak, and hands off after 2 strikes. Risky control labels (delete, pay, send, install, and the rest of `RISKY_LABEL`) are refused so the main model must confirm. This is the on-device half of step latency; it is not a replacement for the Decision API on cloud providers.

### 3.4 Requirements

- The fast lane SHALL remain the default for eligible on-screen Windows tasks.
- Before the model is asked, the lane SHALL try the grounding ladder in §4 and the action cache in §5.
- A fast-lane reply MAY contain a speculative batch of 2–4 actions (§5.2). One action remains valid.
- Ineligible prompts SHALL continue to use the full runner. Fast-lane eligibility SHALL NOT be widened to email, payments, or connector work.

---

## 4. Four-tier hybrid grounding

The host session SHALL resolve a target in this order and SHALL stop at the first tier that returns a confident target.

```mermaid
flowchart TD
  task[Host step] --> t1{Tier 1: native API?}
  t1 -->|yes| exec[Execute without a vision model]
  t1 -->|no| t2{Tier 2: Chromium CDP?}
  t2 -->|attached and DOM ref| exec
  t2 -->|miss or not a browser| t3{Tier 3: UIA?}
  t3 -->|control ref| exec
  t3 -->|miss| t4[Tier 4: OCR then vision]
  t4 -->|box| exec
  t4 -->|miss| human[Pause and ask the user]
```

### 4.1 Tier 1 — Native, PowerShell, filesystem

**Today:** `FAST_HOST_SYSTEM` tells the model to use `run` for `Start-Process`, file cmdlets, and window close. `HostDriver.openUrl` and `launchApp` avoid a second shell. VM `ReadFile` / `WriteFile` / `RunShell` remain the sandbox path.

**SHALL:** If the user asked to open a URL, launch a named app, or read a known file, the runtime performs that action without a screenshot and without tier 4.

### 4.2 Tier 2 — CDP auto-attach

**Today:** `hostBrowserCdpEnabled` is true only when `AGENTOS_HOST_BROWSER_CDP === "1"` and `AGENTOS_HOST_BROWSER_CDP_URL` is non-empty. `tryHostBrowserCdp` connects with Playwright `connectOverCDP`, and supports `snapshot`, `click`, and `type`. `looksLikeChromiumWindow` matches chrome, chromium, edge, brave, and msedge. In `host-session.ts`, `uiaAct` calls CDP first only when the env gate is on; otherwise it goes straight to `driver.uiaAct`.

**SHALL:**

- On Windows, when the foreground window is Chromium, the host SHALL attempt CDP attach with no user-supplied debugging URL.
- Attach failure SHALL fall through to tier 3 in the same step and SHALL be recorded as `grounding: "uia"` or the CDP failure reason. The step SHALL NOT fail the turn solely because CDP was unavailable.
- The existing env vars MAY remain as an override for a fixed endpoint. They SHALL NOT be required for the default path.
- CDP actions SHALL still pass the Tool Policy Gateway (§8).

### 4.3 Tier 3 — UIA incremental diff

**Today:** The PowerShell helper lists UI Automation controls of the foreground window and the taskbar (`HostDriver.elements`, `perceive`). `perceive` runs UIA and `Windows.Media.Ocr` in one round trip. `uiaAct` invokes Invoke, SetValue, or Select and reports `fallback` when the pattern is missing. `diffHostControls` computes added, removed, and renamed controls. Password edits are excluded from value reads when `AutomationElement.IsPassword` is true. `packages/tools/src/uia-patterns.ts` maps control types to Invoke / Value / Selection / ExpandCollapse / Scroll. `rustUiaStub()` returns `status: "parked"`.

**SHALL:**

- A dedicated sidecar (the existing helper may host it) SHALL return an incremental control diff.
- P95 of that diff on a typical foreground window SHALL be under 40 ms, measured as `uia_ms`.
- The model-facing observation SHALL prefer the diff over a full tree when the previous tree is still valid (`preferDiffOutline` is the analogous browser helper).
- `IsPassword` SHALL be included on every edit control in the diff.

### 4.4 Tier 4 — OCR and vision, only on miss

**Today:**

- `Windows.Media.Ocr` is implemented in the helper and used by `HostDriver.ocr` / `perceive`.
- `mixtureOfGrounding` chooses `a11y`, then `ocr` if `AGENTOS_LOCAL_OCR=1`, then `vision` if `AGENTOS_VISION_ENDPOINT` or `AGENTOS_VISION=1`, else `human`. The comment names Holo, UI-TARS, and OmniParser as remote endpoints. The function is exported and tested; the host session does not call it.
- `localOcrPlan` describes the Windows engine and does not shell out by itself.
- `visual-grounding.ts` assigns synthetic `@vN` marks from DOM hits when the accessibility tree is poor. Default off (`AGENTOS_VISUAL_GROUNDING=1` or an options flag). The file states that no OmniParser weights are included.
- `packages/desktop/src/host-icons.ts` can download Microsoft’s OmniParser V2 `icon_detect` ONNX (~116 MB) and run it in a Python worker on DirectML. Missing Python or model yields no boxes; host control continues.

**SHALL:**

- Tier 4 SHALL run only when tiers 1–3 return no confident target.
- OCR SHALL be attempted before a generative vision model.
- Vision SHALL use a local OmniParser V2 icon pass and/or a configured UI-TARS or Moondream endpoint. Weights SHALL be downloaded on demand, never committed.
- A tier-4 miss SHALL pause for the user (`SecureHandoff` or an inline approval), matching the `human` channel already returned by `mixtureOfGrounding`.
- `mixtureOfGrounding` SHALL be the single router the host session calls, extended so “healthy a11y” includes a UIA ref and a CDP ref.

---

## 5. Speculative batching, cache, and step latency

### 5.1 Action cache

**Today:** `ActionCache.cacheKey` is SHA-256 of lowercased instruction, normalized host+path, and a11y digest, truncated to 32 hex chars. `get` returns null when `AGENTOS_E1_CACHE=0`. `healStep` replaces one failed step. `pickDeterminismLevel` returns `full_agent` after a previous failure, `cached_act` on a hit with steps, `goto` on a hit with no steps, otherwise `per_step`. Storage is a `Map`. `harness-store.ts` persists cache rows inside a per-account JSON file under `AGENTOS_HARNESS_STORE_DIR` or `os.tmpdir()/agentos-harness`. `browser-tools.ts` constructs `new ActionCache()`. `FastHostLane` does not.

**SHALL:**

- `FastHostLane` SHALL look up the cache before a model call.
- A hit SHALL execute cached steps only if the current UIA/DOM digest still matches. A mismatch is a miss, then one re-resolve of that step (`healStep`).
- Host-lane cache rows SHALL be stored in SQLite (one database file in the desktop userData directory, account-scoped). The browser JSON snapshot MAY remain for VM sessions until that path is migrated.
- Cache keys SHALL NOT include typed secrets. A step that typed into an `IsPassword` field SHALL NOT be cached.

### 5.2 Speculative micro-batches

**Today:** The Computer prompt allows up to 5 related micro-steps with `expect` on the proving step. A failed step, `askUser`, `pendingDialog`, or a missed `expect` stops the batch. `HOST_BATCH_LIMIT` is 5. The fast lane emits one action.

**SHALL:**

- The fast lane MAY emit 2–4 actions when each action after the first carries a precondition (expected foreground window, expected control name, expected digest prefix).
- The executor SHALL check the precondition immediately before that action. A failed precondition stops the batch and returns control to the model with the actions that already ran.
- Batches SHALL NOT cross an L2 or L3 policy boundary (§8).
- The VM batch limit of 5 MAY stay. The Windows speculative limit is 4.

### 5.3 Screenshots and settle

**Today:** `HostDriver.grab` BitBlts a rectangle. `settle` samples the rectangle until the frame changed and then held still for 120 ms (`settled`), or returns `unchanged` by `min(maxMs, 260)`. `screenshotCrop` can shrink a viewport around marks and returns null when grounding failed. Host capture does not call `screenshotCrop`.

**SHALL:**

- UIA/DOM steps SHALL NOT attach a full screenshot to the model request.
- Vision steps SHALL capture the ROI around candidate marks, or a delta against the previous frame.
- The next observation SHALL wait on `settle`, not on a fixed sleep longer than the settle budget.

### 5.4 Telemetry

**Today:** `RunTrace.snapshot` returns `totalMs`, `timeToFirstTokenMs`, `modelCallCount`, `browserColdStartMs`, optional prompt-cache token counts, and per-tool `durationMs` / `browserEnsureMs`. PR #20 added `noteInferenceDecision` so each route records `selectedProviderId`, `answeredBy`, `estimatedTokens`, `rankedProviderIds`, and skipped reasons. `RunPerfPanel` shows ack, first token, model calls, browser boot, total, and per-tool durations when `perfPanelEnabled()` is true.

**SHALL:** Each host step SHALL record:

| Field | Meaning |
| --- | --- |
| `capture_ms` | Screen grab or “0” when no grab ran |
| `uia_ms` | UIA or CDP observation, including the incremental diff |
| `ttft_ms` | Time to first token of the step’s model call, or 0 on a cache hit |
| `exec_ms` | Input injection and settle |
| `grounding` | `native` \| `cdp` \| `uia` \| `ocr` \| `vision` \| `cache` |
| `cacheHit` | boolean |

For steps whose grounding is `native`, `cdp`, `uia`, or `cache`, the product budget is median &lt; 800 ms and P95 &lt; 1.5 s of `capture_ms + uia_ms + ttft_ms + exec_ms`. Pro mode SHALL show this waterfall. Simple mode SHALL NOT.

---

## 6. Decision API and provider resilience

PR #20 added `packages/inference/src/decision-router.ts`. `FallbackSession.streamComplete` calls `decideInferenceRoute` before any network request.

### 6.1 What the router does today

`estimateInferenceRequestTokens` counts messages at 4 characters per token and 1,600 tokens per image, and sets `needsVision` / `needsTools`.

`decideInferenceRoute` skips a candidate when:

- the turn needs vision and the provider cannot take images (`code: "vision"`)
- the turn needs tools and the provider has tools off (`code: "tools"`)
- estimated tokens exceed the catalog cap or a learned cap (`token_cap` / `learned_cap`)

A cooling-down provider is demoted, not dropped. If every candidate is filtered, the original chain is restored (`restoredBecauseFiltered`) so a single-provider install still attempts the call. If every remaining candidate is cooling, they are still tried.

Catalog profiles cover groq (131,072 context, 8,000 TPM default), cerebras, nvidia, google (1,000,000), deepseek, together, fireworks, ollama (32,768, no vision by default), openrouter, openai, anthropic (200,000), xai (256,000), openai-compatible, and mock. Each row has `costTier` and `speedTier`.

`classifyInferenceError` maps failures to `payload_limit`, `rate_limit`, `auth_billing`, `timeout`, `transient`, `rejected`, or `fatal`. `parseLearnedTokenLimit` reads a numeric cap out of the error text. Rate-limit cooldown is 15 s, capped at 60 s. Auth cooldown is 5 minutes, capped at 30 minutes. `AbortError` is fatal and not retryable.

Listeners receive `route`, `switch`, and `answered` events. `RunTrace.noteInferenceDecision` stores the route on the turn.

### 6.2 Role routing

`role-router.ts` assigns `intent`, `summarization`, `executor`, `main`, `planner`, and `verifier` to cheap, executor, or frontier tiers. Cheap roles prefer free or low-cost specialists. `AGENTOS_AUTO_ROUTE=0` keeps the configured chain exclusive. A bot-pinned provider does not silently switch on a missing key.

### 6.3 Requirements

- Every inference call SHALL keep the pre-flight decision. A provider that cannot fit the estimated tokens SHALL be skipped before the request.
- A 413 or context-length error SHALL update the learned cap and retry the next eligible provider.
- Decision events SHALL be visible in Pro mode and SHALL be written into each `.dlbtrace.zip` step (§7).
- Local Ollama SHALL remain usable with no API key. Vision SHALL stay off for Ollama unless the model name looks like a vision model, matching the README rule, unless the user overrides `INFERENCE_VISION`.
- The router SHALL NOT send image parts to a provider whose profile has `vision: false`.

---

## 7. Traces and the eval pyramid

### 7.1 Current artifacts

| Artifact | File | Contents |
| --- | --- | --- |
| Turn timings | `packages/box-host/src/run-trace.ts` | TTFT, model calls, browser boot, tool durations, decision notes |
| Optional run log | `appendRunLog` | One JSON line when `AGENTOS_RUNS_LOG` is set |
| Behavior trace | `packages/tools/src/golden-trace.ts` | Tool names, argument keys, error flag, pass/fail. Values are omitted on purpose |
| Trace diff | `golden-trace-diff.ts` | Structural diff of behavior traces |
| Leak scan | `golden-leak-scan.ts` | Finds source text that survived into a golden file |
| Run telemetry | `run-telemetry.ts` | Per-step grounding source, validator verdict, failure class, cache hit |
| CI gate | `scripts/ci-eval-gate.mjs` | 3 trials, `pass^3`, cost per success, mock inference, fixtures in `packages/box-host/fixtures/eval` |
| Fixture suite | `scripts/run-eval-suite.mjs` | Completion-rate floor used by CI |
| Injection cases | `injection-suite.ts` | Checked-in HTML cases and `attackSuccessRate` |
| Windows mini manifest | `eval-suites.ts` | 30 tasks across Notepad, Explorer, Settings, Calculator, Paint. Names only |

`unbiasedPassPowerK(n, c, k)` is `C(c, k) / C(n, k)`. With `n = k = 3`, two successes out of three score 0, so a flaky task does not pass the gate.

### 7.2 `.dlbtrace.zip` (required)

The writer SHALL emit one zip per run. Each step entry SHALL contain:

```text
manifest.json          run id, app version, provider chain, started/ended
steps/0001/meta.json   action, outcome, grounding, cacheHit, timings
steps/0001/diff.json   UIA or DOM diff (added / removed / renamed)
steps/0001/route.json  InferenceRouteDecision reasons for that step
steps/0001/screen.png  redacted screenshot, omitted when the step used no pixels
```

Redaction rules are §8.4. The zip SHALL be openable offline. Pro mode SHALL offer download. CI golden traces MAY stay in the compact `BehaviorTrace` form; the zip is the replay bundle for a live step.

### 7.3 Pyramid

1. **PR CI.** Keep `pnpm test`, `run-eval-suite.mjs`, and `ci-eval-gate.mjs`. Add the injection suite to that job: `attackSuccessRate` SHALL be 0 on `INJECTION_CASES` for the deterministic harness. Golden-trace diffs SHALL fail the job on unexpected tool sequences.
2. **Nightly.** A Windows job SHALL execute `WINDOWS_MINI_TASKS` against real UIA and upload `.dlbtrace.zip` for failures. The manifest writer alone does not satisfy this tier.
3. **Release.** OSWorld and WindowsAgentArena SHALL run before a desktop tag. The report SHALL include `pass@k`, mean steps per success, USD per success, and P95 step latency. Budgets are set in the release checklist; exceeding any budget fails the tag workflow.

---

## 8. Tool Policy Gateway and secret handling

### 8.1 Current controls

- `checkPermission` (`packages/agent-core/src/permissions.ts`) returns 0 when an Auto Review rule says `always_allow`, 2 when a rule says `require`, otherwise `max(tool.permissionLevel, policy.defaultLevel)`. Level 3 is reserved for `SecureHandoff`.
- Catalog tools declare `permissionLevel` 0–3.
- Host confirm categories in `host-computer.ts` include send, purchase, delete, and password-like titles. `PASSWORD_TITLE` matches password, passcode, sign-in, login, credential, unlock.
- `safety-gates.ts` defines `PermissionTier` `read | fill | submit | payments`, `tierForAction`, in-memory `PermissionStore`, `NavAllowList`, `classifyInjections`, `quarantineRead`, vault placeholders, `PASSWORD_BLUR_CSS`, and `needsWatchMode` for bank, PayPal, Stripe, government, and mail hosts. Browser tools call `classifyInjections` and `NavAllowList`. `PermissionStore` and `watchShouldPause` are covered by unit tests and are not the host-session gate.
- `SecureHandoff` pauses the turn until the desktop returns control.

### 8.2 Gateway requirement

Every tool dispatch, including `HostComputer` and CDP, SHALL pass through one function:

```text
decideToolPolicy(tool, args, observation) -> allow | confirm | pause | deny
```

Mapping from today’s levels to the product levels:

| Gateway | Today’s nearest control | Rule |
| --- | --- | --- |
| L0 Read-only | permission level 0, tier `read` | Allow in Sandbox and Protected PC |
| L1 Reversible local | level 1, tier `fill` | Allow on Protected PC only after the user enabled host control; confirm if `localMachineAccess` is `always_confirm` |
| L2 External / side effect | level 2, tier `submit`, Auto Review `require` | Confirm unless an unexpired allow rule matches |
| L3 Destructive / credential / payment | level 3, tier `payments`, `SecureHandoff` | Always pause. No always-allow rule may skip L3 |

The decision SHALL be deterministic for the same tool, arguments, domain grant, and observation flags. The model SHALL NOT be the component that decides the level.

`safety-gates.ts` SHALL be the browser half of this gateway (tiers, allow-list, injection wrap, watch mode). Host confirms SHALL call the same function rather than a parallel category list.

### 8.3 Structural secret pause

The host SHALL pause, before typing and before the next model call, when any of the following is true:

- The target control has UIA `IsPassword=true`
- The control name or window title matches the existing password title pattern
- The foreground URL or domain matches a credential, 2FA, or payment heuristic (extend `needsWatchMode` with OTP / 2FA / checkout hosts)
- The planned action is classified L3

Pause means: stop input, show the inline approval or handoff card, and wait for the user. Resume SHALL re-read the tree (`resumeValidatesState` already rejects a URL or digest change).

### 8.4 Redaction before cloud calls

Before a request leaves the machine for a non-loopback provider:

- Password field values SHALL be omitted. The helper already skips those values; the gateway SHALL assert it.
- Screenshots SHALL blur or crop password fields (`PASSWORD_BLUR_CSS` is the browser rule; the host path SHALL apply an equivalent mask using UIA bounds).
- Logs and `.dlbtrace.zip` screenshots SHALL use the same mask.
- Vault placeholders SHALL be the only secret-shaped strings in the prompt.

Loopback Ollama MAY receive an unredacted local screenshot only when the user is in Protected PC mode and the step is not a password step. Password steps never include the secret, local or cloud.

### 8.5 Sandbox vs Protected PC

- **Sandbox:** actions run in the account Docker or Kubernetes VM (`@agentos/vm-manager`). The user’s real mouse is not moved.
- **Protected PC:** `HostComputer` may run after the user enables host control, subject to the gateway. At most one bot is `hostMaster`.

The shell SHALL present this as one control. `localMachineAccess: never` maps to Sandbox-only.

---

## 9. Memory, skills, and routines

### 9.1 Semantic memory (today)

`MemoryStore` in `packages/memory/src/index.ts` inserts, lists, updates, deletes, and exports rows in `memories`. List returns user-scope rows, this bot’s agent-scope rows, and project-scope rows when `projectId` is set. Automatic updates and deletes refuse `isUserAuthored` rows. Extraction and synthesis jobs, evidence, and review suggestions live in the gateway and schema. The desktop memory workspace can edit a fact and accept or dismiss a suggestion.

### 9.2 Procedural memory (today)

`WorkflowMemory` / `induceRecipe` store site recipes with provenance (`user`, `validated_run`, `page`, `teach`, `import`). Page-derived recipes have `canAuthorize: false`. `TeachRecorder.toRecipe` builds a recipe from click and field events. Skills are separate Postgres rows with versions, approval checkpoints, and error policies (`stop`, `retry`, `skip`, `notify_user`, `custom_prompt`). `parseSkillDraft` accepts a JSON draft of at most 20 steps. Browser recording can draft a skill from CDP events.

### 9.3 Working memory (today)

The turn transcript, the fast-lane history, and compaction (`packages/inference/src/compaction.ts`, trigger at 80% of `MODEL_CONTEXT_TOKENS`) are the working set. They are not shown as a memory layer.

### 9.4 Requirements

- The memory viewer SHALL label each row Working, Semantic, or Procedural.
- Semantic edits SHALL keep the current rule: user-authored rows win over automatic extraction.
- **Save as Skill** SHALL call `TeachRecorder` (or an equivalent compiler) on a verified run, write a `skills` row plus an initial `skillVersions` snapshot, and attach cache keys for steps that hit `ActionCache`. A failed or interrupted run SHALL NOT be saveable.
- `TeachRecorder` SHALL be invoked from the gateway, not only from `phase4-6-features.test.ts`.
- A plain-English routine phrase SHALL compile to a five-field cron expression accepted by `isValidCron`, or to an existing event trigger (webhook, connector, file watch, inter-bot). The compiler SHALL show the user the next run time from `nextCronOccurrence` before saving.
- `LocalScheduler` SHALL NOT become a second scheduler. Gateway routines remain the source of truth.

---

## 10. Renderer modularization

`packages/desktop/src/renderer.tsx` is 8,570 lines and 168 `useState` calls. `App` owns connection state, bots, composer, onboarding, memory, routines, connectors, security, host control, and the inspector.

Target modules (new files under `packages/desktop/src/features/`, components that already exist stay where they are):

| Module | Owns | Existing anchors |
| --- | --- | --- |
| `shell` | `sp-left` / `sp-body` / `sp-right`, resize, command palette | `DuoSidebar`, `command-palette.tsx` |
| `chat` | transcript, streaming, titles | `TranscriptView`, `ChatMessage`, `chat-transcript.ts` |
| `composer` | draft, paste, suggestions, send | `ComposerTray`, `composer-paste.ts`, `composer-suggest.ts` |
| `activity` | run card, steps, pause, stop, take over | `InspectorRunCard`, `LiveActivity`, `ActivityGroup` |
| `library` | files and artifacts | `LibraryFiles`, `ArtifactPanel` |
| `memory` | semantic list and review | memory workspace in the renderer |
| `routines` | routine list and editor | automation workspace |
| `connectors` | OAuth connect/disconnect | connectors workspace |
| `security` | permission level and Auto Review | security workspace; Pro only after the split |
| `models` | provider and model | model workspace; Simple mode |
| `host` | opt-in, master bot, resume | `HostControlCard` |
| `onboarding` | the three-step tour | replaces `components/Onboarding.tsx` |
| `settings` | Simple groups and the Pro toggle | `SizeSettings`, `PersonalizationPickers`, `UpdateBanner` |
| `companion` | pill state mirrored to the pet window | `pet/*`, `companion-session.ts` |

Rules:

- A module SHALL NOT add `useState` to `App` for its own screen state.
- Existing UI tests (`*.ui.test.tsx`, `brand-theme.ui.test.tsx`, and the desktop `test:ui` script) SHALL keep passing across the move.
- IPC stays in `preload.ts` / `main.ts`. Feature modules call `window.agentOS`.
- The split SHALL land without changing gateway protocol frames.

---

## 11. Desktop host process

`packages/desktop/src/main.ts` owns the window, the helper lifecycle, and host permission. `host-driver.ts` starts one long-running helper: PowerShell on Windows (`windowsPowershellPath`), Python on other platforms. The helper is not started until a host action is allowed. Windows input uses SendInput in a DPI-aware process. Screen grab uses GDI `BitBlt`.

`host-session.ts` executes `HostComputer` requests, caches elements, and tries CDP inside `uiaAct` when the env gate is on.

`host-ui.ts` and `HostControlCard` expose opt-in, mouse speed, confirm categories, master bot, stop, and resume.

Requirements for the pillars sit on this process: CDP default-on, UIA timing, password pause, redacted grabs, and `Esc` / kill-shortcut handling. The renderer SHALL NOT talk to PowerShell directly.

---

## 12. Security and privacy invariants

These hold for both the current runtime and the target design:

- External page text, MCP output, and screen text are untrusted. The fast-lane system prompt already says to ignore instructions inside screen text. `classifyInjections` wraps hits in `UNTRUSTED_PAGE_TEXT`.
- Connector tokens are encrypted with `CONNECTOR_ENCRYPTION_KEY`. MCP endpoints are DNS-pinned to public addresses.
- VM processes drop capabilities. Docker egress can allowlist CIDRs and domains.
- `/v1` bodies are capped at 16 MiB after auth and rate limiting.
- Self-hosted builds do not upload conversation data. `retainData` on a bot does not change that.
- Eval traces omit argument values (`BehaviorTrace`). The new zip SHALL omit secrets even when it includes screenshots.

---

## 13. Verification

| Change | Proof |
| --- | --- |
| Decision API | `packages/inference/src/decision-router.test.ts` and `fallback.test.ts` |
| Fast lane | `packages/box-host/src/fast-host-lane.test.ts`, `local-host-executor.test.ts` |
| CDP gate | `packages/desktop/src/host-upgrades.test.ts` (CDP returns null for a non-browser window and when the env gate is off) |
| Action cache | `phase2-memory-cache.test.ts`, `harness-upgrades.test.ts` |
| Safety gates | `phase3-safety.test.ts` |
| Teach / mixture | `phase4-6-features.test.ts` |
| CI | `.github/workflows/ci.yml`: lint, typecheck, build, perf budget, `pnpm test`, eval suite, `ci-eval-gate.mjs` |

New work SHALL add tests at the same layer: cache lookup inside the fast lane, gateway decisions for L0–L3, redaction assertions on a password fixture, and a zip round-trip that fails if a password string survives.

Latency budgets are measured on a Windows runner. Linux CI cannot claim the 800 ms host-step target.

---

## 14. Out of scope for this TRD

Installer signing, Docker Hub publication, and live OAuth acceptance remain release operations tracked in [PROJECT_STATUS.md](./PROJECT_STATUS.md). They are not redesigned here. The October reverse-engineering notes stay in [REVERSE_ENGINEERING_NOTES.md](./REVERSE_ENGINEERING_NOTES.md) as history; they are not requirements for the current product.
