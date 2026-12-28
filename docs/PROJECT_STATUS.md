# Project Status

**Updated:** 28 December 2026  
**Tree:** `main` at `2ed1f5bb` (`speed upgrade`), which includes merged PR #20 (`7acee54`, Decision API commit `c26b36b`)  
**Product docs:** [PRD.md](./PRD.md) · [TRD.md](./TRD.md) · [UI_DESIGN_SPEC.md](./UI_DESIGN_SPEC.md) · [ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md) · [FEATURE_MATRIX.md](./FEATURE_MATRIX.md)

This page is the December 2026 snapshot. The November 2026 phase diary that previously lived here described an earlier tree and is superseded by the documents above. Older design notes ([ARCHITECTURE.md](./ARCHITECTURE.md), [BUILD_PLAN.md](./BUILD_PLAN.md), [AGENTS.md](./AGENTS.md)) remain as history. Where they disagree with the PRD or the feature matrix, the matrix wins because it is tied to current file paths.

---

## What landed most recently

**PR #20 — pre-flight Decision API.** `packages/inference/src/decision-router.ts` ranks the live provider chain before any network call. It skips providers that cannot fit the estimated tokens or that lack vision or tools, learns caps from provider errors, and cools down rate-limit and auth failures. `FallbackSession` calls `decideInferenceRoute` on each stream. `RunTrace` records the selected provider, the ranked list, and skip reasons.

**`2ed1f5bb` — speed upgrade.** Adds the Windows fast path:

- `packages/box-host/src/fast-host-lane.ts` — compact one-action loop for eligible on-screen tasks, URL opening via `Start-Process`, scripted harmless browse plans.
- `packages/box-host/src/local-host-executor.ts` — local Ollama executor with mark budgets, strike limits, and handoff on risky labels.
- Host helper upgrades in `packages/desktop/src/host-driver.ts` and `host-session.ts`, including parallel UIA + `Windows.Media.Ocr` perception and settle detection.
- Desktop size settings, companion session mirroring, and token/CSS updates (`design/monochrome-tokens.css`, `design/size-settings.ts`).

The fast lane still emits one action per model reply. It does not read `ActionCache`.

---

## Current shape of the product

DeadLettersBot is a self-hostable agent runtime (`@agentos/*`) with an Electron shell. The shell chats, shows approvals, and can drive the user’s Windows PC through a PowerShell helper. The gateway also runs VM browser tasks, skills, routines, connectors, MCP, and subagents.

The consumer contract — hybrid grounding, sub-second UIA steps, replay zips, a policy gateway, Save as Skill, Simple/Pro settings, the new visual system, and the three-step live tour — is specified and **not finished**. The feature matrix marks each row Implemented, Built — Needs Wiring, or Planned.

---

## Implemented and in use

- Eleven packages: shared, inference, agent-core, tools, box-host, memory, routines, connectors, vm-manager, sdk, desktop.
- Multi-provider inference, role routing, fallback, and the Decision API.
- Tool catalog covering files, shell, VM computer use, `HostComputer`, web, memory, skills, connectors, MCP, subagents, `SecureHandoff`, and `PublishApp`.
- Permission levels 0–3, Auto Review rules, and host confirm categories. Password UIA values are not read back.
- Postgres/Redis/MinIO data plane, Docker and Kubernetes VM managers, egress allowlists.
- Desktop workspace: three-pane layout, composer, activity card with stop and pause, Esc interrupt, Take over, host opt-in card, pet window, point-and-chat, voice VAD, update banner, run-timing panel.
- Skills, routines (cron, webhook, connector events, file watch, inter-bot), memory scopes with review suggestions.
- CI: lint, typecheck, build, perf budget, unit tests, eval suite, and `pass^3` / cost gate under mock inference.

---

## Built, not yet on the product path

These modules exist. The PRD path that should call them does not, or calls them only behind an opt-in flag.

| Primitive | File | Missing connection |
| --- | --- | --- |
| CDP attach | `packages/desktop/src/host-browser-cdp.ts` | Off unless `AGENTOS_HOST_BROWSER_CDP=1` and a debugging URL are set |
| Action cache | `packages/tools/src/action-cache.ts` | Used by browser tools and a JSON harness snapshot; not by `FastHostLane`; not SQLite |
| Safety gates | `packages/tools/src/safety-gates.ts` | Library and browser nav/injection use; not the host policy gateway |
| Teach recorder | `packages/tools/src/teach-repeat.ts` | Tests and exports only; no Save as Skill |
| Mixture grounding | `packages/tools/src/mixture-grounding.ts` | Tests and exports only |
| Screenshot crop / diff outline | `packages/tools/src/token-hygiene.ts` | Tests only; host grab does not call them |
| Windows mini-suite | `WINDOWS_MINI_TASKS` in `eval-suites.ts` | Manifest writer only |
| Injection suite | `packages/tools/src/injection-suite.ts` | Not a required CI failure yet |
| Local scheduler stub | `LocalScheduler` in `product-surface.ts` | Not the gateway scheduler |

---

## Planned, by priority

**P0.** Guided onboarding with a live Notepad test and no account wall. CDP auto-attach. Fast-lane cache lookup. Step timings `capture_ms`, `uia_ms`, `ttft_ms`, `exec_ms`. Password/2FA/payment pause and redaction before cloud calls. Simple settings and the Pro toggle. One visual theme.

**P1.** Speculative 2–4 action batches. SQLite cache. UIA diff sidecar under 40 ms. `.dlbtrace.zip`. Nightly 30-task Windows run. Tool Policy Gateway L0–L3. Sandbox vs Protected PC as one control. Save as Skill. Split `renderer.tsx` (8,570 lines, 168 `useState` hooks).

**P2.** OSWorld and WindowsAgentArena release gate. Vision models only on UIA/DOM miss. Plain-English routines. Three-layer memory viewer. Companion pill narration and push-to-talk. ROI screenshots.

Details and acceptance checks: [FEATURE_MATRIX.md](./FEATURE_MATRIX.md).

---

## First-run experience today

`Onboarding.tsx` is three steps: connect the gateway, name an agent, pick a chat suggestion. It opens after `AuthShell` (Clerk, or local account/token). The suggestions do not run a Windows task. The replacement tour is [ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md).

---

## Desktop UI debt

- `packages/desktop/src/renderer.tsx` owns connection, chat, onboarding, memory, routines, connectors, security, and host control.
- Personalization still offers 14 palettes, 17 chat backgrounds, 25 companion marks, and four brand themes.
- Competing stylesheets remain in the cascade, including `grok.css`, `design/google.css`, and `design/spotify.css`.
- The target system is [UI_DESIGN_SPEC.md](./UI_DESIGN_SPEC.md). Layout regions stay.

---

## Operational gates still open

These are deployment and acceptance items, separate from the six pillars:

- Signed desktop installers and update acceptance. The release workflow can publish unsigned builds.
- Live provider and OAuth acceptance against real credentials.
- Docker image runtime acceptance and fresh-cluster Kubernetes acceptance, when those engines are available.
- npm and container publication.
- Measured host-step latency on a Windows runner. Linux CI cannot certify the 800 ms target.

Self-hosting steps remain in [SELF_HOSTING.md](./SELF_HOSTING.md) and the root [README.md](../README.md).

---

## How to use this status

1. Read the PRD for the product contract.
2. Read the feature matrix before starting implementation, and update the row when a path becomes real.
3. Do not treat a parked stub (`rustUiaStub`, `pipDesktopStub`) as scheduled work.
4. Do not treat the October 2026 PRD/TRD text as current. Those files were rewritten for this snapshot.
