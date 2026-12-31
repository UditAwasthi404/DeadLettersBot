# Project Status

**Updated:** 29 December 2026  
**Tree:** `main` at `0c2e4f5`, plus uncommitted control-and-desktop work  
**Product docs:** [PRD.md](./PRD.md) · [TRD.md](./TRD.md) · [UI_DESIGN_SPEC.md](./UI_DESIGN_SPEC.md) · [ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md) · [FEATURE_MATRIX.md](./FEATURE_MATRIX.md)

This page is the December 2026 snapshot. The November 2026 phase diary that previously lived here described an earlier tree and is superseded by the documents above. Older design notes ([ARCHITECTURE.md](./ARCHITECTURE.md), [BUILD_PLAN.md](./BUILD_PLAN.md), [AGENTS.md](./AGENTS.md)) remain as history. Where they disagree with the PRD or the feature matrix, the matrix wins because it is tied to current file paths.

---

## Roadmap complete

All eight roadmap PRs are complete on `main`, including the bonus polish pass:

| PR | Scope | What landed |
| --- | --- | --- |
| #21 | Docs | Industry-grade PRD, TRD, UI design spec, onboarding spec, and feature matrix |
| #22 | Fast grounding | SQLite action cache, default CDP, 4-tier hybrid grounding, micro-batching, latency telemetry |
| #23 | Security / sandbox | Deterministic L0–L3 policy gateway, 2FA/password auto-pause, secret redaction, Sandbox VM vs Protected PC |
| #24 | Traces / evals | `.dlbtrace.zip` replay bundles and the 3-tier automated eval suite |
| #25 | Skills / routines / memory | Save as Skill, plain-English routines, 3-layer persistent memory |
| #26 | Modular 120fps+ UI | Split renderer, Raycast/Claude tokens, Simple/Pro settings, composer typing isolation |
| #27 | Onboarding / companion / voice | 3-step live tour, companion pill, voice dictation, skills UI |
| #28 | File library / uploads | File Library, drag-and-drop and clipboard uploads, 120fps+ isolation with the library mounted |
| Bonus | Premium polish | `⌘K` / `Ctrl+K` command palette, crafted empty states, shimmer skeletons, quiet toasts, tabular metrics, specular chrome |

The consumer contract — hybrid grounding, replay zips, a policy gateway, Save as Skill, Simple/Pro settings, the Raycast/Claude visual system, the live tour, the file library, and the polish pass — is on the product path.

---

## What landed most recently

**PR #28 — File Library and uploads.** `packages/desktop/src/features/files/FileLibrary.tsx` lists local uploads and agent files with search, type filters, preview, attach, rename, copy path, reveal, and delete-with-undo. Uploads stay off the renderer via native paths or ArrayBuffers.

**Bonus polish.** `packages/desktop/src/features/command-palette/` owns the global `⌘K` / `Ctrl+K` palette. Empty chat, File Library, Skills, Routines, and Memory use crafted empty states. Library IPC loads show CSS shimmer rows. `ToastHost` sits in the bottom-right for quiet micro-feedback.

---

## Current shape of the product

DeadLettersBot is a self-hostable agent runtime (`@agentos/*`) with an Electron shell. The shell chats, shows approvals, and can drive the user’s Windows PC through a PowerShell helper. The gateway also runs VM browser tasks, skills, routines, connectors, MCP, and subagents.

---

## Implemented and in use

- Eleven packages: shared, inference, agent-core, tools, box-host, memory, routines, connectors, vm-manager, sdk, desktop.
- Multi-provider inference, role routing, fallback, and the Decision API.
- Tool catalog covering files, shell, VM computer use, `HostComputer`, web, memory, skills, connectors, MCP, subagents, `SecureHandoff`, and `PublishApp`.
- Permission levels 0–3, Auto Review rules, host confirm categories, and the L0–L3 policy gateway. Password UIA values are not read back.
- Postgres/Redis/MinIO data plane, Docker and Kubernetes VM managers, egress allowlists.
- Desktop workspace: three-pane layout, isolated composer, activity card with stop and pause, Esc interrupt, Take over, host opt-in, pet window, companion pill, point-and-chat, voice VAD, update banner, run-timing panel, File Library, command palette.
- Skills, routines (cron, webhook, connector events, file watch, inter-bot), memory scopes with review suggestions.
- Guided onboarding with a live Notepad test. Simple settings and the Pro toggle. `.dlbtrace.zip` export from Pro.
- CI: lint, typecheck, build, perf budget, unit tests, eval suite, and `pass^3` / cost gate under mock inference.

---

## First-run experience today

The guided tour in `packages/desktop/src/Onboarding.tsx` walks local or API model setup, Sandbox VM vs Protected PC, and a live Notepad test. Empty chat offers starter prompts such as “Organize my Downloads folder”, “Check my system health”, and “Draft a quick note in Notepad”. Spec: [ONBOARDING_SPEC.md](./ONBOARDING_SPEC.md).

---

## Desktop UI

- Renderer surfaces are split under `packages/desktop/src/features/`: composer, chat, shell, files, library, settings, onboarding, companion, voice, command palette, empty states, and toasts.
- Visual language is the `--dlb-*` Raycast soft dark translucent tokens with Claude/Amie borderless cards.
- Composer typing does not re-render ChatTimeline, Sidebar, LiveStage, or FileLibrary.
- Command palette, crafted empty states, shimmer skeletons, and quiet toasts are part of the default chrome.

---

## Control and desktop

Delivery order 1–6 from [CONTROL_AND_DESKTOP_PLAN.md](./CONTROL_AND_DESKTOP_PLAN.md) is in the working tree:

- P0 host risks: foreground-tab CDP binding, capture reuse and masking, drag press at the source, explicit Resume, and Protected PC opt-in after a successful grant.
- Decision API v2 records, exact inference session IDs, structured screen reading, and observation identity.
- Invoice fixture demonstration, including the correction to INV-085 and the four safe-stop variants. The live Notepad trial was not run on this PC.
- VM unique targets, document coverage, held dialogs, verified downloads, long-document reads, multi-monitor drag checks, skill replay, and reconnect that stays paused until Resume.
- Night Mail as an opt-in preview for existing profiles, with Screen / Steps / Files inspector tabs and a labeled Chat / VM / This PC destination picker.
- Windows mini-suite fixtures with independent app-state checks. Mock scores are not desktop reliability.
- Platform gaps: [HOST_PLATFORM_CAPABILITIES.md](./HOST_PLATFORM_CAPABILITIES.md). macOS and Linux are not independently validated.
- Phase 6 measurements kept configured-order ranking, digest-checked cache reuse, and full-display capture. See `bench/results/phase6-tune.md`.

---

## Operational gates still open

These are deployment and acceptance items, separate from the eight roadmap PRs:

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
