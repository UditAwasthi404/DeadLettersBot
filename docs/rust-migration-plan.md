# Nimbus Kitty Electron → Tauri v2 + Rust migration plan

**Audit date:** 2026-12-06
**Scope:** desktop shell, existing Node/TypeScript agent and tools, existing Rust preview, packaging/CI.
**Rule:** keep the Electron release path available until packaged Tauri parity is accepted. The browser automation engine remains Node + Playwright.

## 1. Goal and non-goals

### Goal

- Move the desktop host from Electron to Tauri v2 and move native responsibilities into Rust incrementally.
- Preserve the current React/Vite UI and all user-visible behavior, especially Nimbus Kitty, approvals, desktop control, session restore, updates, and streamed agent events.
- Reduce installed memory use and installer size, measured against a recorded Electron baseline rather than assumed savings.
- Give Udit a learning path through Rust ownership, error handling, async, serialization, and Windows COM/UI Automation.
- Retain a supported Electron build during the migration, then remove it only after parity, recovery, update, and packaging acceptance.

### Non-goals

- Rewriting Playwright or Chromium in Rust. Browser automation remains in the Node sidecar.
- Moving the server-hosted AgentOS turn loop, Postgres/Redis services, or Docker VM manager into the desktop process.
- Changing tool policy, confirmation semantics, scoped-memory visibility, task budgets, computer-control behavior, or the service API as part of the shell migration.
- Claiming a RAM or installer-size improvement without a same-machine, same-workload measurement.

## 2. Current architecture

### Architecture diagram

```mermaid
flowchart LR
  subgraph Desktop[Windows/macOS desktop]
    UI[React + Vite renderer\npackages/desktop/src/renderer.tsx]
    Preload[Electron preload\ncontextBridge: window.agentOS]
    Main[Electron main process\nwindow, gateway WS, VNC, updater]
    Pet[Nimbus Kitty PetWindow\ntray, shortcut, notice queue]
    Local[local-daemon.ts\nexplicitly gated child process]
    UI <-->|typed bridge calls/events| Preload
    Preload <-->|IPC invoke/send/on| Main
    Preload <-->|pet IPC| Pet
    Main --> Local
  end
  UI <-->|HTTP/WS + bearer token| Host[box-host API + WebSocket]
  Host --> Core[agent-core + inference]
  Core --> Tools[tools: Playwright/CDP, computer, PDF, forms]
  Core --> DB[(Postgres: account/bot/project memory)]
  Core --> VM[VM manager + remote desktop/VNC]
  UI -->|VNC bytes/status over IPC| Main
```

### Electron process modules and bridge

| Module | Process / responsibility | Key imports or behavior |
|---|---|---|
| `packages/desktop/src/main.ts` | Electron main; primary `BrowserWindow`, session persistence, API fetch, gateway WebSocket, VNC WebSocket, theme/window controls, external URLs, connector OAuth start, updater, lifecycle | Imports `local-daemon.ts`, `pet/icon.ts`, `pet/PetWindow.ts`, `window-state.ts`, design tokens. Writes `session.json` and `window-state.json` below `app.getPath("userData")`. |
| `packages/desktop/src/pet/PetWindow.ts` | Main-process pet coordinator; separate transparent/topmost window, tray/menu, notifications, shortcut, launch-on-login, DND schedule, settings/positions, pet event queue, IPC authorization by sender | Persists `nimbus-kitty-settings.json` and `nimbus-kitty-positions.json` in Electron userData. Relays prompts, attachments, approval decisions, local-exec decisions, and gateway events. |
| `packages/desktop/src/pet/icon.ts` | Native kitty `NativeImage` for tray/window | In current working tree, a generated ICO path is also being added for window/packaged icon use; this audit does not stage or alter that code. |
| `packages/desktop/src/local-daemon.ts` | Main-process local command execution through `node:child_process.exec`; supports policy and request/decision flow | Must remain opt-in/permission gated. It is distinct from isolated remote VM tools. |
| `packages/desktop/src/window-state.ts` | Pure parser/clamping for saved primary-window bounds | No Electron API of its own; called by main process. |
| `packages/desktop/src/design/tokens.ts` | Shared UI/native window dimensions and colors | Imported by main and React. |
| `packages/desktop/src/preload.ts` | Sole Electron preload; exposes a limited `window.agentOS` API via `contextBridge`, strips raw IPC event objects, returns unsubscribe functions | No `nodeIntegration` in either window; context isolation and sandbox are enabled. |
| `packages/desktop/src/preload.d.ts` | Type declaration for the bridge | Frontend compile-time API contract. |
| Pet renderer modules | `pet/entry.tsx`, `NimbusKitty.tsx`, `PetBubble.tsx`, `PetInput.tsx`, `usePetState.ts`, `types.ts`, CSS and SVG | React-only; receives bridge events and requests main-process actions. |

### Every current IPC channel

Directions are relative to the Electron main process. `invoke` is request/response; `send` has no response; `main → renderer` is emitted through `webContents.send`. The renderer call sites below refer to `packages/desktop/src/renderer.tsx` unless a pet file is named. `api:request` is called from many settings, connector, agent, and workspace handlers in that file. Exact payloads follow the preload and main handler types; generic `unknown` stays generic until the gateway protocol is given a generated shared type.

| Channel | Direction; payload | Callers / receivers |
|---|---|---|
| `api:request` | renderer → main `invoke`; `{baseUrl, token, path, method?, body?}` | `renderer.tsx` → main `fetch`, `/v1/*` only |
| `gateway:connect` | renderer → main `invoke`; `baseUrl, token` | `renderer.tsx` → main probes `/v1/bots`, stores session, opens WS |
| `gateway:updateToken` | renderer → main `invoke`; `token` | `renderer.tsx` → main cleans and persists token |
| `gateway:restore` | renderer → main `invoke`; no args; `{baseUrl, token} \| null` | `renderer.tsx` → main reads saved session |
| `gateway:send` | renderer → main `invoke`; protocol `frame: unknown` | `renderer.tsx` → authenticated gateway WS |
| `gateway:disconnect` | renderer → main `invoke`; no args | `renderer.tsx` → closes WS / stops reconnect |
| `gateway:frame` | main → main renderer event; protocol frame `unknown` | Main WS `message` → `renderer.tsx` `onFrame` |
| `gateway:status` | main → main renderer event; `string` | Main lifecycle → `renderer.tsx` `onStatus` |
| `vnc:open` | renderer → main `invoke`; `botId: string` (UUID) → `boolean` | `renderer.tsx` → authenticated `/vnc` WS |
| `vnc:send` | renderer → main `invoke`; `Uint8Array \| ArrayBuffer \| number[]` | `renderer.tsx` framebuffer client → VNC WS |
| `vnc:close` | renderer → main `invoke`; no args | `renderer.tsx` disconnects remote screen |
| `vnc:data` | main → renderer event; copied `Uint8Array` | Main VNC WS → `renderer.tsx` framebuffer/RFB decoder |
| `vnc:status` | main → renderer event; status `string` | Main VNC WS close → `renderer.tsx` |
| `connector:connect` | renderer → main `invoke`; `baseUrl, token, service` (`gmail`, `google-calendar`, `google-drive`, `microsoft`, `salesforce`) | `renderer.tsx` → main obtains OAuth-start URL and opens browser |
| `app:window-control` | renderer → main `invoke`; `minimize \| maximize \| close` | titlebar in `renderer.tsx` → primary window only |
| `app:set-theme` | renderer → main `invoke`; `light \| dark` | theme setup in renderer → `nativeTheme` and window background |
| `app:open-external` | renderer → main `invoke`; URL `string` | `renderer.tsx` → validated public HTTP(S) URL via `shell.openExternal` |
| `app:restart` | renderer → main `invoke`; no args | `UpdateBanner.tsx` via renderer callback → `autoUpdater.quitAndInstall` |
| `update:available` | main → renderer event; no payload | `electron-updater` → `renderer.tsx` update UI |
| `update:ready` | main → renderer event; no payload | `electron-updater` → `renderer.tsx` restart banner |
| `local:setPolicy` | renderer → main `invoke`; `botId, never \| always_confirm \| always_allow` | `renderer.tsx` local-computer settings → main in-memory policy map |
| `local:exec` | renderer → main `invoke`; `cmd, cwd?, policy?` | `main.ts` registers handler, but no `window.agentOS` wrapper or renderer caller was found; treat as orphan/legacy and decide whether to remove or expose deliberately during parity audit |
| `local:execReply` | renderer → main `invoke`; `decision, {runId?, actionId?}` | `renderer.tsx` approval UI → pending local-process decision |
| `local:execRequest` | main → renderer event; request frame `unknown` | Main pending local process → `renderer.tsx` confirmation UI |
| `pet:get-settings` | pet or main renderer → main `invoke`; no args → `PetSettings` | `pet/entry.tsx`, `renderer.tsx`; main accepts only the two known webContents |
| `pet:update-settings` | main renderer → main `invoke`; `Partial<PetSettings>` → `PetSettings` | Nimbus Kitty settings in `renderer.tsx` |
| `pet:set-context` | main renderer → main `invoke`; `agentId: string` | Agent selection in `renderer.tsx` → pet coordinator |
| `pet:submit` | pet renderer → main `invoke`; `{prompt, attachments[]}` → `boolean` | `PetInput.tsx`; main sends normal task frame through gateway callback |
| `pet:add-attachment` | pet renderer → main `invoke`; `{name, mimeType, dataBase64}` → attachment metadata/URI | `PetInput.tsx`; main attachment callback |
| `pet:decision` | pet renderer → main `invoke`; `{agentId, runId, actionId, decision: allow_once \| deny}` → `boolean` | Pet bubble action in `pet/entry.tsx` → gateway `approve` frame |
| `pet:local-decision` | pet renderer → main `invoke`; choice `allow \| deny \| allow_session`, `{runId, actionId}` | Pet local approval bubble in `pet/entry.tsx` → main pending local command |
| `pet:recent-prompt` | pet renderer → main `invoke`; prompt `string` → `PetSettings` | `pet/entry.tsx` prompt chips → persisted recent prompts |
| `pet:set-expanded` | pet renderer → main `invoke`; `boolean` | `pet/entry.tsx` → pet window bounds |
| `pet:set-interactive` | pet renderer → main `invoke`; `boolean` | `pet/entry.tsx` hover/input state → click-through setting |
| `pet:drag-start` | pet renderer → main `invoke`; `{x,y}` screen point | `pet/entry.tsx` pointer handler → drag state |
| `pet:drag-move` | pet renderer → main `invoke`; `{x,y}` screen point | `pet/entry.tsx` pointer handler → display-clamped move |
| `pet:drag-end` | pet renderer → main `invoke`; no args | `pet/entry.tsx` pointer handler → save position |
| `pet:focus-main` | pet renderer → main `invoke`; no args | Pet actions → focus primary window |
| `pet:focus-task` | pet renderer → main `invoke`; `{agentId?, runId?}` | Pet Open action → primary app/task selection |
| `pet:reset-position` | main renderer → main `invoke`; no args | Pet settings in `renderer.tsx` → reset to primary display corner |
| `pet:open-settings` | pet renderer → main `send`; no payload; **same string** is separately main → main-renderer event | Pet tray/menu → main `PetWindow.openSettings`; main emits to renderer; `renderer.tsx` opens pet settings |
| `pet:main-settings-opened` | main renderer → main `send`; no payload | `renderer.tsx` tells PetWindow to publish fresh settings |
| `pet:event` | main → pet renderer event; `PetBridgeEvent` | `PetWindow.publish` → `usePetState.ts`/`pet/entry.tsx` |
| `pet:settings` | main → main renderer event; `PetSettings` | `PetWindow` updates → `renderer.tsx` |
| `pet:focus-task` | main → main renderer event; `{agentId?, runId?}` | Pet Open → `renderer.tsx` selects/focuses task |

**Count:** 45 bridge operations/events across **44 distinct channel strings**; `pet:open-settings` is used in both directions, and `pet:focus-task` is both a pet→main command and main→main-renderer event. Add a parity test that enumerates channel/direction pairs, not just unique strings, before deleting Electron. There is no `ipcMain` channel for every `agentOS` wrapper: several wrappers are events or operations implemented in the main process; preserve their API behavior, not implementation shape.

### Native capabilities currently in use

| Capability | Current implementation / migration note |
|---|---|
| Windows | Primary BrowserWindow, separate transparent always-on-top pet window, frameless Windows primary window, monitor enumeration, work-area clamping, display-change events, bounds persistence. `window-state.ts`, `main.ts`, `PetWindow.ts`. |
| Tray/menu | `Tray`, `Menu`; Show/Hide pet, DND, settings, quit. `PetWindow.ts`. |
| Notifications | `Notification` OS notifications when pet is hidden / app unfocused according to pet preference gates. |
| Global shortcuts | Electron `globalShortcut`, configurable in pet settings. |
| Auto-start | `app.setLoginItemSettings({openAtLogin})`; per-user setting. |
| File system/settings | Node `fs` reads/writes only for userData session, window geometry, pet settings/positions, and local-agent attachments/flows; plus gated local process execution. Main-process storage is JSON, not a general filesystem bridge. Frontend uses web APIs for user-selected file attachments. |
| Clipboard | No Electron clipboard module use found. Browser page clipboard permissions are granted in `packages/tools/src/browser-actions.ts`; frontend web clipboard usage is in renderer/browser APIs and must be audited separately during phase 2. |
| Screen capture | No `desktopCapturer` use found. Browser screenshots come from Playwright; remote VM screen comes over VNC/RFB bytes. Do not silently replace these with host screen capture. |
| Child processes | `local-daemon.ts` uses `node:child_process.exec`, only with the local computer feature and confirmation/policy path. Docker/container child processes are server-side, not Electron-main capability. |
| UI Automation / desktop control | Desktop control is primarily agent VM browser/CDP + remote desktop/VNC, `@eN` accessibility snapshots and computer actions in `packages/tools`. The desktop app also exposes explicitly gated local shell execution. No host Windows UIA package/API call was found in Electron main. Phase 4 introduces native Windows UIA as an additional/local backend; it must not be mistaken for an already-existing Electron capability. |
| Auto-update | `electron-updater` checks update availability and installs after user restart; GitHub release metadata is configured in desktop package. |
| Deep links | No custom URL protocol registration or `open-url` handler found. OAuth redirects are browser HTTP(S) links, not app deep links. Treat app deep links as a new capability/open question. |
| Settings storage | JSON below Electron userData for session/window/pet; React also persists view preferences in localStorage. Tauri store plugin is optional for UI preferences; secure token persistence requires a deliberate OS-protected storage decision, not plain JSON migration. |
| External URL/OAuth | `shell.openExternal` after URL allow checks; connector OAuth begin endpoint opens the system browser. |
| Theme / login / display | `nativeTheme`, login item, `screen` APIs. |

### Agent runtime and safety invariants

| Area | Audited implementation |
|---|---|
| Playwright | `packages/tools/src/browser-tools.ts`, `browser-actions.ts`; `playwright` dependency is 1.55.1 and browser/CDP connection is from Node tools, not Electron renderer. Local launch and CDP attach paths exist. Browser contexts and pages are owned by `BrowserSession`. |
| Screenshot/accessibility marks | `packages/tools/src/a11y-snapshot.ts`, `browser-actions.ts`, `computer-use.ts`: screenshot/AX snapshots expose stable `@eN` refs; actions resolve refs against the current snapshot, with pagination/expand and recovery. Preserve exact ref semantics. |
| Settle waits | `browser-actions.ts` helpers `settleElements`, page wait/settle in `harness-session.ts` and `browser-tools.ts`; preserve wait timing/settled observation before action verification. |
| Budgets | `packages/box-host/src/config.ts` and `runner.ts`: `BOT_STEP_BUDGET` (default 50), `BOT_TOKEN_BUDGET` (200,000), `BOT_TIME_BUDGET_MS` (900,000). Validate/configure at host; do not substitute user-mentioned names or reset budget across a sidecar call. |
| PDF | `packages/tools/src/pdf-text.ts`, `agent-harness.ts`: pdfjs-dist 4.10.38 reads compressed documents with literal-text fallback. |
| Hover/drag | `browser-actions.ts` uses Playwright DOM hover/drag and screenshot-coordinate mouse fallback. Coordinate mapping and retries have focused tests. |
| Forked browser context | `BrowserSession.fork(intent = "")` creates an isolated Playwright browser context/page, and optionally saves task recipe; document/session state is not implicitly shared. Confirm intended cookie/storage sharing before migrating. |
| Recipes/recovery | `packages/tools/src/agent-harness.ts` `RecipeBook`, `healLabel`, retry helpers, `computer-recovery.ts`, `browser-tools.ts`; in-memory learned recipes are not equivalent to permanent user memory. |
| Permissions/tool identity | `packages/agent-core/src/permissions.ts`, `tools/catalog.ts`, `dispatcher.ts`; `packages/box-host/src/runner.ts` calls `checkPermission(tc.name, ...)` before approval/dispatch. Approval events/logging and first-use rules use actual tool name. Sidecar protocol must preserve `toolName` as a first-class immutable field; never hide behind a generic `CallTool`. |
| Scoped memory | `packages/shared/src/db/schema.ts`, `packages/memory/src/index.ts`, runner prompt assembly: `agent`, `user`, `project` scopes with bot/project IDs in Postgres. Runtime setting determines allowed visible scopes. SQLite in the desktop must not become a competing memory authority; use it for local prefs/cache only unless an explicit sync/migration is designed. |
| LLM client | `packages/inference`: provider-neutral client adapters, streaming, usage accounting, structured tool-call protocol. Primary turn loop is server `packages/box-host/src/runner.ts`, not Electron. Keep API-compatible rather than moving server credentials/model calls to end-user desktop by default. |
| Live checklist | runner derives checklist/plan and step statuses from computer/task state and sends them in shared protocol events; `packages/desktop/src/components/PlanChecklist.tsx` and `renderer.tsx` display it. Keep event ordering/replay behavior through migration. |
| Nimbus Kitty | `packages/desktop/src/pet/PetWindow.ts`, `pet/entry.tsx`, components/state/types/CSS/SVG. Tray, shortcut, DND/schedule, settings, multi-display position, click-through, drag, task submission, file attachment, confirmation/takeover/info bubbles, sound setting and queue. Pet uses the same agent gateway path as chat. |

### Build, scripts, tests, lint, CI, packaging

| Concern | Current baseline |
|---|---|
| JS package manager / runtime | Root `package.json`: pnpm 9.15.0, Node 22 in CI; workspace TypeScript, React 19, Vite 6.4.6, Electron 42.11.16. Bun 1.4.5 used for tools tests. |
| Desktop commands | `packages/desktop/package.json`: `dev`, `electron`, `build`, `typecheck`, `test`, `test:ui`, `lint`, `pack:dir`, `dist`. Root uses Turbo (`dev`, `build`, `typecheck`, `test`), Biome (`lint`), API types, eval suite. |
| Rust preview | Root `Cargo.toml` has workspace crates `crates/agentos-{shared,agent-core,inference,tools,box-host,rfb}`; default members exclude `apps/agentos-tauri`. `apps/agentos-tauri/src-tauri` has a minimal Tauri 2 shell and one `agentos_capabilities` command. `apps/agentos-tauri/README.md` provides manual cargo commands. The root workspace comment says Tauri stays out until crate versions are pinned in CI. There is no Tauri job in `.github/workflows/ci.yml`. |
| Tests | Root CI `pnpm test` runs workspace tests and `node scripts/run-eval-suite.mjs`; desktop tests include local-daemon/RFB and Vitest UI tests. `packages/tools` has focused harness tests (`agent-harness`, `a11y-snapshot`, `interaction-harness`, `computer-use`, etc.), local browser fixture/eval tests, plus explicitly public/live tests such as `webvoyager-bench` / public smoke (must be separately gated). Unit/local fixture suites are fast; browser eval and live providers/sites are not part of the requested fast test command. |
| Lint / types | Root CI runs `pnpm lint` (Biome), `pnpm typecheck`, and package builds. Desktop lint additionally runs Stylelint and selected Biome paths. New Rust CI should use stable toolchain, `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`; Tauri requires platform runners for packaged verification. |
| Current CI | `.github/workflows/ci.yml`: Ubuntu; pnpm install, OpenAPI generated-file check, Helm lint/template, lint, typecheck, build, workspace tests, eval suite. `.github/workflows/release-desktop.yml`: macOS universal DMG/ZIP and Windows x64 NSIS on tags, release upload; no signing configuration. |
| Packaging | Electron Builder `packages/desktop/package.json`: appId `dev.agentos.desktop`, product `Kitty`, Windows NSIS, macOS DMG; auto-update release configured. Current development package has no measured official installer baseline. |

### Baselines

No checked-in baseline exists for desktop idle RAM, cold-start duration, or installer size. Do not use server/VM sizing docs as a desktop measurement. A local `packages/desktop/release/win-unpacked` artifact measured 453,271,226 bytes (432.3 MiB) during this audit; it is an unpacked local build, not installer/download size, contains build outputs, and has working-tree icon changes, so it is only a rough snapshot and not the baseline for claims. No Kitty/Electron process was running during the memory check, so idle RAM and cold-start values were not measurable in this audit. Phase 0 must record, on the same Windows machine:

1. installed bytes and download bytes of a clean Electron release installer and unpacked install;
2. median process-tree private working set/commit at 30 seconds idle after sign-in, excluding server containers and measuring Electron main/renderer/GPU separately;
3. cold launch from process start to usable chat and pet, 10 runs after reboot/cache policy is documented;
4. identical Tauri numbers with WebView2 runtime/version and sidecar included/excluded stated.

Do not set numeric improvement targets until this baseline is taken; initial acceptance is “no regression,” then agree a target using measured values.

## 3. Target architecture

```mermaid
flowchart LR
  UI[Existing React/Vite UI\nwindow.agentOS adapter → Tauri invoke/listen]
  Core[Tauri v2 Rust host\ncommands, windows, event routing, auth boundary]
  Native[Rust native modules\ntray, notification, shortcut, autostart, updater]
  WinUIA[Windows UI Automation\nwindows crate + COM STA worker]
  Config[config + budgets\nserde + validation]
  Memory[local scoped cache/prefs\nrusqlite; server Postgres remains source of truth]
  LLM[Rust LLM client\nonly if/when a local client is approved]
  Sidecar[Node sidecar\nPlaywright + computer/harness/PDF]
  Gateway[AgentOS gateway / box-host\ncurrent authoritative agent loop + approvals]
  VM[VM manager / remote browser + VNC]
  UI -->|allowlisted Tauri commands/events| Core
  Core --> Native
  Core --> WinUIA
  Core --> Config
  Core --> Memory
  Core -. Phase 5, only by decision .-> LLM
  Core <-->|stdio JSON-RPC 2.0| Sidecar
  Sidecar <-->|authenticated HTTP/WS, actual ToolCall names| Gateway
  Gateway --> VM
  UI <-->|current React rendering / task events| Gateway
```

**Authority rule:** current remote `box-host` remains the owner of tool policy, approval gates, agent turns, model tokens, and scoped Postgres memory throughout Phases 0–4. A local sidecar executes only the browser/computer subset explicitly requested by an authorized turn. Rust commands validate all requests; frontend capabilities do not grant policy. If Phase 5 moves a responsibility, do it as a separate tested proposal with a single source of truth.

### Sidecar protocol decision

Use **stdio, newline-delimited JSON-RPC 2.0** over the Tauri shell plugin sidecar. Do not listen on an unauthenticated localhost port. Tauri’s official shell plugin supports bundling/launching a sidecar; pin `tauri-plugin-shell` at the verified `2.6.0` baseline and exact executable target names per OS. If stdio proves unsuitable for VNC-sized binary frames, send binary VNC over the existing authenticated gateway WebSocket, not JSON base64 through RPC.

```json
{"jsonrpc":"2.0","id":"uuid","method":"browser.action","params":{
  "requestId":"uuid","turnId":"...","toolName":"Computer",
  "args":{"action":"screenshot"},"deadlineMs":30000,
  "budget":{"stepsRemaining":12,"tokensRemaining":4000,"deadlineUnixMs":0},
  "approval":{"approvalId":null,"approvedToolName":null}
}}
{"jsonrpc":"2.0","id":"uuid","result":{
  "requestId":"uuid","toolName":"Computer","ok":true,"result":{},
  "usage":{"steps":1,"tokens":0,"durationMs":312},"images":[]
}}
```

- Notifications use `method: "agent.event"` with `{eventId, runId, turnId, seq, toolName?, type, payload}`. The sidecar must echo the **same** `toolName` for tool start/result/error. Rust validates equality with the issued request and rejects unknown tools, duplicate IDs, stale sequence numbers, over-budget responses, and oversized frames.
- Schema source: add JSON Schema/Zod-compatible definitions generated from `packages/shared`; no independent TS and Rust handwritten shapes. Use serde tagged enums for event kinds and a checked-in protocol version; fail closed on incompatible major versions.
- Authentication: private inherited stdin/stdout pipes plus a one-time 256-bit launch nonce passed via an inherited private environment/pipe handshake; never command-line args or logs. Restrict sidecar cwd, environment, and filesystem access; scrub credentials. Reject any message before handshake; rotate nonce per process. Since same-user local processes can inspect environment, prefer a pipe-delivered nonce where feasible and document the platform threat model.
- Lifecycle: Rust owns one child per desktop instance; handshake includes protocol/schema version and capabilities. Use bounded request timeouts, cancellation, graceful shutdown, wait/reap child. On crash, surface unavailable state, restart with capped exponential backoff, reattach only to a recoverable browser profile, revalidate current DOM/snapshot and permissions, then ask the existing gateway to reissue/retry; never replay a click/submit automatically.
- Tool identity / gates: gateway owns `toolName` and approval. Sidecar receives a signed/nonce-bound request containing `toolName`, cannot change it, and returns it unchanged. Rust is a transport/host gate, not a substitute for `checkPermission(tc.name, catalog, policy)`. All approve/deny decisions remain bound to `agentId + runId + actionId + toolName`; test name-confusion and replay cases.
- Node packaging: prototype Node SEA first; Playwright needs a matching browser distribution and native/runtime assets that SEA may not embed conveniently. Keep Playwright browser payload separately addressable in the installer or use a reproducible Node runtime + sidecar package. Do not assume `pkg` supports the current Node version, ESM graph, native modules, or browser binaries; compare SEA, node runtime bundle, and an installer-managed sidecar using measured size/build reliability.

### Versions verified for planning (refresh before pinning)

Verified against the official Tauri `plugins-workspace` `v2` Cargo example and workspace manifest on 2026-12-06; these are concrete starting versions, not a promise they remain latest at implementation time. The official workspace currently declares `tauri = 2.13`, `tauri-build = 2.8`; its API example pins plugin releases shown below. Keep Rust and JavaScript plugin majors aligned and commit `Cargo.lock` / `pnpm-lock.yaml` changes intentionally.

| Crate | Starting version | Use |
|---|---:|---|
| `tauri` | `2.13` | Window/runtime/core |
| `tauri-build` | `2.8` | build script/context |
| `tauri-plugin-notification` | `2.8.1` | native notifications |
| `tauri-plugin-global-shortcut` | `2.4.1` | configurable shortcut |
| `tauri-plugin-autostart` | `2.5.1` | launch on login |
| `tauri-plugin-store` | `2.5.1` | non-secret UI settings only |
| `tauri-plugin-updater` | `2.14.1` | signed update flow |
| `tauri-plugin-shell` | `2.6.0` | allowlisted Node sidecar |
| `tauri-plugin-deep-link` | `2.4.10` | only if product decides to add deep links |
| `tauri-plugin-opener` | `2.7.3` | validated external URLs |
| `tauri-plugin-window-state` | `2.2.0` | optional primary-window bounds; pet still needs custom display-aware bounds |
| `tauri-plugin-clipboard-manager` | `2.5.0` | only if audit confirms native clipboard access is required |
| `windows` | select current stable crate at Phase 4 and pin | Windows UIA / COM; feature-gate to Windows target |
| `rusqlite` | select current stable crate at Phase 5 and pin | local cache/preferences only; enable bundled SQLite only if size/build tradeoff wins |

Sources: [Tauri v2 docs](https://v2.tauri.app/), [official plugin workspace versions](https://github.com/tauri-apps/plugins-workspace/blob/v2/examples/api/src-tauri/Cargo.toml), [workspace Tauri and Rust requirements](https://github.com/tauri-apps/plugins-workspace/blob/v2/Cargo.toml), [Tauri sidecar guide](https://v2.tauri.app/develop/sidecar/), [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/). The official plugin workspace currently requires Rust 1.94; use the project’s pinned stable toolchain at or above that MSRV and verify each selected plugin’s MSRV before Phase 0 locks dependencies.

## 4. IPC migration map

`Tauri command` means `#[tauri::command]` registered in `apps/agentos-tauri/src-tauri/src/lib.rs`; `event` means a typed Tauri event/listener. TS adapter stays in `packages/desktop/src/tauri-bridge.ts` and preserves the existing `window.agentOS` API until all UI callers are migrated. `S` = shell/basic, `N` = native/pet, `B` = browser/sidecar, `P` = parity/hardening.

| Electron channel/API | Tauri command or event | Rust signature (planned) | TS adapter / caller | Owner phase |
|---|---|---|---|---|
| `api:request` | retain frontend HTTP; no command unless auth proxy chosen | n/a (prefer Rust client only after threat review) | `agentOS.apiRequest`; `renderer.tsx` | S/P |
| `gateway:connect` | `gateway_connect` | `async fn gateway_connect(state: State<Gateway>, base_url: String, token: SecretString) -> Result<bool, BridgeError>` | `connect`; renderer auth flow | S |
| `gateway:updateToken` | `gateway_update_token` | `async fn gateway_update_token(state, token: SecretString) -> Result<bool, BridgeError>` | `updateToken`; renderer session refresh | S |
| `gateway:restore` | `gateway_restore` | `fn gateway_restore(state) -> Result<Option<SessionInfo>, BridgeError>` | `restoreSession`; renderer startup | S |
| `gateway:send` | `gateway_send` | `async fn gateway_send(state, frame: ClientFrame) -> Result<(), BridgeError>` | `send`; renderer task/chat actions | S |
| `gateway:disconnect` | `gateway_disconnect` | `async fn gateway_disconnect(state) -> Result<(), BridgeError>` | `disconnect`; renderer logout/close | S |
| `gateway:frame` | `gateway-frame` typed event | `GatewayFrame` payload with server event enum | `onFrame`; renderer | S |
| `gateway:status` | `gateway-status` typed event | `GatewayStatus` enum | `onStatus`; renderer | S |
| `vnc:open` | `vnc_open` (or retain gateway WS in Rust) | `async fn vnc_open(state, bot_id: Uuid) -> Result<(), BridgeError>` | `openVnc`; `AgentScreen.tsx`/renderer | S |
| `vnc:send` | binary sidecar/gateway transport, not JSON command | `async fn vnc_send(state, bytes: Vec<u8>) -> Result<(), BridgeError>` if Rust owns socket | `sendVnc`; RFB renderer | S |
| `vnc:close` | `vnc_close` | `async fn vnc_close(state) -> Result<(), BridgeError>` | `closeVnc`; RFB renderer | S |
| `vnc:data` | `vnc-data` event or existing WS | `Vec<u8>` binary payload; prefer WS for frame volume | `onVncData`; RFB renderer | S |
| `vnc:status` | `vnc-status` event | `VncStatus` enum | `onVncStatus`; `AgentScreen.tsx` | S |
| `connector:connect` | `connector_oauth_start` + opener | `async fn connector_oauth_start(state, service: ConnectorService) -> Result<Url, BridgeError>` | `connectService`; renderer | S |
| `app:window-control` | `window_control` | `fn window_control(window: WebviewWindow, action: WindowAction) -> Result<(), BridgeError>` | `windowControl`; `renderer.tsx` titlebar | S |
| `app:set-theme` | `set_theme` | `fn set_theme(app: AppHandle, theme: Theme) -> Result<(), BridgeError>` | `setNativeTheme`; renderer theme | S |
| `app:open-external` | `open_external` + `tauri-plugin-opener` | `async fn open_external(app: AppHandle, url: Url) -> Result<(), BridgeError>`; allow only validated public HTTP(S) | `openExternal`; renderer links | S |
| `app:restart` | `install_update` (plugin updater) | `async fn install_update(app: AppHandle) -> Result<(), BridgeError>` | `restartToUpdate`; UpdateBanner | N |
| `update:available` | `update-available` event | `{version, notes?}` | `onUpdateAvailable`; renderer | N |
| `update:ready` | `update-ready` event | `{version}` | `onUpdateReady`; renderer | N |
| `local:setPolicy` | `local_set_policy` | `fn local_set_policy(state, bot_id: Uuid, policy: LocalPolicy) -> Result<(), BridgeError>` | `setLocalPolicy`; renderer local-computer settings | S/P |
| `local:exec` | `local_exec` (strictly gated) | `async fn local_exec(state, request: LocalExecRequest) -> Result<LocalExecResult, BridgeError>` | `localExec`; renderer/settings if enabled | N/P |
| `local:execReply` | `local_exec_reply` | `fn local_exec_reply(state, decision: LocalDecision, request: ApprovalRef) -> Result<(), BridgeError>` | `replyLocalExec`; approval UI | N/P |
| `local:execRequest` | `local-exec-request` event | `LocalExecRequest` without secret/command duplication beyond current contract | `onLocalExec`; renderer approval card | N/P |
| `pet:get-settings` | `pet_get_settings` | `fn pet_get_settings(state) -> Result<PetSettings, BridgeError>` | `pet.getSettings`; main + pet entry | N |
| `pet:update-settings` | `pet_update_settings` | `fn pet_update_settings(state, patch: PetSettingsPatch) -> Result<PetSettings, BridgeError>` | `pet.updateSettings`; renderer settings | N |
| `pet:set-context` | `pet_set_context` | `fn pet_set_context(state, agent_id: Uuid) -> Result<(), BridgeError>` | `pet.setContext`; renderer agent selection | N |
| `pet:submit` | `pet_submit` | `async fn pet_submit(state, request: PetSubmit) -> Result<bool, BridgeError>`; route normal task submission | `pet.submit`; `PetInput.tsx` | N |
| `pet:add-attachment` | `pet_add_attachment` | `async fn pet_add_attachment(state, file: PetFile) -> Result<AttachmentRef, BridgeError>` | `pet.addAttachment`; `PetInput.tsx` | N |
| `pet:decision` | `pet_decision` | `async fn pet_decision(state, approval: ApprovalRef, decision: ApprovalDecision) -> Result<bool, BridgeError>` | `pet.decide`; pet bubble | N/P |
| `pet:local-decision` | `pet_local_decision` | `fn pet_local_decision(state, decision: LocalDecision, approval: ApprovalRef) -> Result<(), BridgeError>` | `pet.localDecision`; pet bubble | N/P |
| `pet:recent-prompt` | `pet_recent_prompt` | `fn pet_recent_prompt(state, prompt: String) -> Result<PetSettings, BridgeError>` | `pet.updateRecentPrompt`; pet renderer | N |
| `pet:set-expanded` | `pet_set_expanded` | `fn pet_set_expanded(window: WebviewWindow, expanded: bool) -> Result<(), BridgeError>` | `pet.setExpanded`; pet entry | N |
| `pet:set-interactive` | `pet_set_interactive` | `fn pet_set_interactive(window: WebviewWindow, interactive: bool) -> Result<(), BridgeError>`; platform-specific click-through | `pet.setInteractive`; pet entry | N |
| `pet:drag-start` | `pet_drag_start` | `fn pet_drag_start(state, screen_point: ScreenPoint) -> Result<(), BridgeError>` | `pet.dragStart`; pet entry | N |
| `pet:drag-move` | `pet_drag_move` | `fn pet_drag_move(state, screen_point: ScreenPoint) -> Result<(), BridgeError>` | `pet.dragMove`; pet entry | N |
| `pet:drag-end` | `pet_drag_end` | `fn pet_drag_end(state) -> Result<(), BridgeError>` | `pet.dragEnd`; pet entry | N |
| `pet:focus-main` | `focus_main` | `fn focus_main(window: WebviewWindow) -> Result<(), BridgeError>` | `pet.focusMain`; pet action | N |
| `pet:focus-task` | `focus_task` | `fn focus_task(state, task: TaskRef) -> Result<(), BridgeError>` | `pet.focusTask`; pet action | N |
| `pet:reset-position` | `pet_reset_position` | `fn pet_reset_position(app: AppHandle, state) -> Result<(), BridgeError>` | `pet.resetPosition`; renderer settings | N |
| `pet:open-settings` | `pet_open_settings` command + `pet-open-settings` event | `fn pet_open_settings(app: AppHandle) -> Result<(), BridgeError>` | `pet.openSettings`; pet entry/tray; main renderer listens | N |
| `pet:main-settings-opened` | `pet_settings_opened` | `fn pet_settings_opened(app: AppHandle) -> Result<(), BridgeError>` | `pet.settingsOpened`; renderer | N |
| `pet:event` | `pet-event` event | tagged `PetEvent` enum incl. notice/approval/takeover/state | `pet.onEvent`; `usePetState.ts` and pet entry | N/P |
| `pet:settings` | `pet-settings` event | `PetSettings` | `pet.onSettings`; renderer | N |
| `pet:focus-task` | `pet-focus-task` event | `TaskRef` | `pet.onFocusTask`; renderer | N |

The table names an intended adapter contract, not a claim that the existing minimal Rust command already implements it. `agentos_capabilities` remains a migration probe and should be replaced by real command registration. IPC phase ownership: Phase 1 proves equivalent transport/hello/events; Phase 2 migrates normal gateway/window functions and native settings; Phase 3 pet; Phase 4 local UIA/desktop; Phase 5 shared runtime/budget state; Phase 6 deletes the compatibility adapter only after searches/tests prove all calls migrated.

## 5. Phased plan

Effort assumes one Rust beginner familiar with this TypeScript repo, includes code/review/local debugging, excludes release approval waits and new product requirements. Ranges are planning estimates, not promises. Each phase uses all applicable checks: `cargo fmt --check`; `cargo check`; `cargo clippy --workspace --all-targets -- -D warnings`; `cargo test`; `pnpm --filter @agentos/desktop typecheck`; `pnpm exec biome check` on changed TS; `pnpm --filter @agentos/desktop build`; `bun test` fast tools files; desktop/Rust integration tests. Tests requiring a live service, public website, external credentials, or real submission are gated and never run on ordinary CI.

### Phase 0 — Tooling, workspace, and baseline (20–32 h)

**Progress (2026-12-06):** `rust-toolchain.toml` (stable), nested Tauri workspace + root `exclude`, CI `rust` job, `scripts/measure-desktop.ps1`, sidecar hello stub, `tauri-bridge.ts`, and pure Rust ports in `agentos-{shared,agent-core,tools,config,inference,box-host}` (catalog levels, budgets, normalize, recovery, window-state, peer hops). Remaining Phase 0: Windows/Linux Tauri package CI matrix, signed Electron cold-start sample numbers, WebView2 version capture.

**Scope/files:** `rust-toolchain.toml`, root `Cargo.toml`, `Cargo.lock`, `.cargo/config.toml` if needed, `apps/agentos-tauri/src-tauri/Cargo.toml`, `package.json`, `pnpm-lock.yaml`, `.github/workflows/ci.yml`, `docs/rust-migration-plan.md` baseline section.

**Tasks:**

1. Install/pin Rust stable ≥1.94; install Tauri CLI, WebView2 Evergreen runtime/SDK, Visual Studio C++ Build Tools and Windows SDK; document Linux/macOS prerequisites for CI.
2. Resolve workspace boundary deliberately: add Tauri crate as a member or explicit `exclude` plus a nested workspace; ensure `workspace.package` inheritance and existing Cargo commands work from clean checkout. Avoid duplicate lockfiles without a written reason.
3. Pin Tauri/plugins and `@tauri-apps/api`/CLI versions; generate lockfiles and record `rustc -Vv`, `cargo tauri --version`, WebView2 version.
4. Add CI matrix for Rust core on Ubuntu/Windows and Tauri build on Windows; keep existing CI intact and add `cargo fmt/check/clippy/test` plus existing pnpm checks.
5. Measure Electron baseline on a clean release artifact using the four metrics in §2; record machine/OS/Node/Electron version/method/sample count.
6. Add `scripts/measure-desktop.ps1` (or documented commands) and a stable performance report location, not committed run-specific logs.

**Acceptance:** clean checkout runs `cargo metadata`, existing Tauri dev command and existing Electron build; CI reports both green; baseline artifact and methodology recorded; no change to production default.

**Tests/checks:** all common checks above; `cargo metadata --manifest-path apps/agentos-tauri/src-tauri/Cargo.toml`; desktop typecheck/build; `pnpm lint`; no live-site tests.

**Rollback:** revert workspace/CI/tool pin commit; keep the ignored/unreferenced scaffold out of root defaults and preserve the Electron scripts.

**Effort:** 20–32 h.

### Phase 1 — Tauri shell + bundled Node agent/browser sidecar (44–68 h)

**Scope/files:** `apps/agentos-tauri/src-tauri/{Cargo.toml,build.rs,tauri.conf.json,capabilities/default.json,src/lib.rs}`, `apps/agentos-tauri/package.json` or scripts, `packages/desktop/src/tauri-bridge.ts`, `preload.d.ts`, root/package scripts, sidecar directory e.g. `apps/agentos-tauri/sidecar/`, protocol schemas under `packages/shared/src/protocol/`, `.github/workflows/ci.yml`.

**Tasks:**

1. Render existing `packages/desktop` React/Vite build in Tauri; set explicit CSP/capabilities instead of existing `csp: null`; preserve routing/assets and auth.
2. Add `@tauri-apps/api` listener/invoke adapter exposing the same `window.agentOS` interface behind an implementation selector (`electron` or `tauri`) so React does not bifurcate.
3. Implement typed hello/shutdown/health JSON-RPC sidecar first. Run a packaged Node runtime and test Playwright import, browser binary resolution, per-user cache/profile, CDP and browser restart before choosing SEA vs loose runtime. Bundle only the minimal Node/Playwright graph; do not bundle `box-host` services or credentials.
4. Preserve tool names, args, run/turn IDs, nonce, sequence and cancellation across the protocol. Gateway remains authoritative for permission decision/approval. Add protocol mismatch and malicious-sidecar tests.
5. Move gateway auth/WS transport from `main.ts` into Rust or preserve it as adapter-owned Rust only after hello is stable; publish typed events with sequence numbers. Keep an Electron build using old preload during this phase.
6. Add sidecar version/resource resolution for development and packaged builds, graceful shutdown, child restart/backoff, bounded stderr logs with secrets scrubbed, and no automatic replay of mutating browser actions.

**Acceptance:** Tauri launches with current chat and agent list; mock gateway login and real local gateway connectivity work; Node sidecar launches with Playwright and local fixture tests; Electron remains buildable and can run side-by-side against a separate test profile; no permission bypass or duplicate submission on sidecar restart.

**Tests/checks:** common checks; protocol unit/integration tests against fake sidecar; Tauri webview smoke in Windows CI; desktop fast tests (`agent-harness`, `a11y-snapshot`, `interaction-harness`, `computer-use`, pet tests); local Playwright fixture only.

**Rollback:** switch desktop launcher back to Electron; leave the Tauri profile/cache isolated; no database migration or API change in Phase 1.

**Effort:** 44–68 h.

### Phase 2 — Native shell features (52–80 h)

**Scope/files:** `apps/agentos-tauri/src-tauri/src/{lib.rs,commands/}`, capabilities, `packages/desktop/src/tauri-bridge.ts`, settings adapter, update/release config, build assets/icons, tests.

**Tasks:**

1. Migrate primary window lifecycle, min/max/close, theme, external opener, multi-window, window geometry. Use `tauri-plugin-window-state` only for basic main-window bounds; retain a custom display-aware pet position store.
2. Add native tray/menu and exit/show/hide behavior; map keyboard access and DND menu without losing the existing tray commands.
3. Add `tauri-plugin-notification`; route pet notices; verify notification actions/platform behavior. If Approve/Deny/Take over OS notification actions are inconsistent, open the corresponding in-app bubble on click and keep authoritative decision in the app.
4. Add `tauri-plugin-global-shortcut`, `tauri-plugin-autostart`; preserve user-configurable shortcut/launch-on-login semantics, registration failure setting UI and unregistration on shutdown.
5. Store nonsecret settings with `tauri-plugin-store`; keep secrets out of plain store. Decide DPAPI/Keychain/libsecret credential storage or rely on signed-in server token refresh. Migrate existing Electron userData once with backup, atomic write, schema/version, and corruption fallback.
6. Add updater (`tauri-plugin-updater`) only after signing keys/release metadata, signature validation, rollback and channel strategy are agreed. Implement signed update feed and restart action; do not ship unsigned auto-update.
7. There is no current app deep-link handler: treat `tauri-plugin-deep-link` as optional/new behavior. Do not register URL schemes without product decision. Use `tauri-plugin-opener` for existing validated external URL/OAuth flow.
8. Apply least privilege capabilities per main and pet windows; do not grant general shell/FS to webview. Sidecar execute only explicit allowlisted binary.

**Acceptance:** feature parity table passes on Windows; menu, notification and action approvals reach existing tool gate; old preferences migrate once and can rollback; update is disabled until signed artifacts validate; no secret appears in store/logs.

**Tests/checks:** common checks; plugin permission tests; setting migration tests; tray/notification/shortcut manual Windows acceptance; updater verification with local signed test key; existing tests.

**Rollback:** feature flags per native capability; restore old Electron app data from backup; keep updater off and Electron release available until Tauri stable.

**Effort:** 52–80 h.

### Phase 3 — Nimbus Kitty pet window (28–44 h)

**Scope/files:** Tauri window setup and capabilities; new `apps/agentos-tauri/src-tauri/src/pet/`; `packages/desktop/src/pet/**`, `pet.html`, SVG/CSS, bridge adapters, pet tests/docs.

**Tasks:**

1. Create named second Tauri webview/window `pet` with transparent background, undecorated, always-on-top, taskbar skip, focus/show/hide and platform-specific click-through. Test actual Windows WebView2 composition/transparency; do not infer from Electron.
2. Move tray/shortcut/notifications ownership to Phase 2 native host; pet service owns position and per-display persisted bounds and reads actual work areas on display scale changes.
3. Implement drag, snap, click-through toggling on hover, expansion, DND, sleep timer, launch-at-login. Establish TS/Rust logical and physical pixel conventions; avoid DPI scaling double application.
4. Bridge event queue/approval state using typed `PetEvent`, monotonic sequence, queue count, and recovery snapshot when pet webview reloads. Keep Approve/Deny/Take over routed to actual `actionId` and tool identity.
5. Preserve current animations/art/input/attachments/recent prompts/sound setting. CSS transitions only transform/opacity for motion; pause when hidden/sleeping; obey reduced motion; avoid 60fps JS render loops.
6. Add pet-specific release screenshots and accessibility/manual tests on 100/125/150/200% DPI and multi-monitor mixed DPI.

**Acceptance:** all states and actions documented in `docs/nimbus-kitty-pet.md` work; pet persists display position; transparent areas pass through; no lost/duplicated approval after app or pet reload; latency of event display within agreed target.

**Tests/checks:** common checks; pet reducer/state tests; protocol replay/out-of-order tests; manual packaged window/transparency/input/drag/notification test on Windows.

**Rollback:** turn off Tauri pet feature flag and keep Electron PetWindow usable; do not rewrite pet settings in place before successful parse/backup.

**Effort:** 28–44 h.

### Phase 4 — Windows desktop control / UI Automation (80–128 h)

**Scope/files:** `apps/agentos-tauri/src-tauri/src/uia/`, Windows-target Cargo dependency `windows`, command/event schemas, `packages/tools/src/computer-use.ts`, desktop protocol integration, `crates/agentos-tools` only for portable pure types where justified, Windows tests/docs.

**Tasks:**

1. Treat this as a new local desktop backend plus an adapter; keep VM browser/computer path and VNC intact. Confirm product needs host UIA at all (current desktop mainly controls isolated remote VM).
2. Prototype Windows UIA with `windows` crate, Windows SDK interfaces, COM initialized on a dedicated STA worker. Return normalized tree/refs, bounds, role, label, enabled/focused state, and screenshot coordinate mapping; do not pass raw COM pointers across async threads.
3. Define lifetime-safe node handles as short-lived snapshot ID + node ID; reject stale references. Add bounded traversal, timeouts, cancellation, sensitive-control filtering, and process/window allowlist.
4. Keep screenshots, `@eN`, `set_field`/`fill_form`, settle waits, budgets, confirmation gates, `vault_fill`, replay/heal and permission decisions contract-compatible. One action must resolve actual named tool before reaching UIA.
5. Fallback policy: UIA unavailable/permission denied → explicit error and existing supported computer backend; never fall through to arbitrary shell/input without gate.
6. Build unit tests with synthetic provider and Windows integration tests on a disposable test window; test elevation boundary, secure desktop, UAC, stale element, DPI, password fields, multi-monitor.

**Acceptance:** UIA works for allowed standard controls with stable snapshot IDs, never accesses password/secure-desktop content, correct element actions are verified after settle; tests prove denial and stale-node failures; existing VM computer harness unchanged.

**Tests/checks:** common checks; Windows UIA test job; unit simulation on all platforms; manual Windows desktop fixture. No public forms/live user desktop and no real submits.

**Rollback:** keep UIA behind `native_uia` feature flag and use existing VM/remote desktop controller; remove flag only after production acceptance.

**Effort:** 80–128 h.

### Phase 5 — Rust core (120–192 h)

**Scope/files:** existing `crates/agentos-{shared,agent-core,inference,tools,box-host}`; Tauri `commands`, config/budget/memory modules; sidecar protocol; root Cargo workspace/lock; types generated/shared from schemas. Existing Postgres remains authoritative for cross-device account data.

**Tasks:**

1. Audit existing Rust crate implementations/tests vs TS behavior and write behavior parity vectors before porting additional runtime work. Avoid parallel type definitions with similar names.
2. Port config schema/env validation to typed serde structs and return aggregated startup errors; preserve defaults and max clamps exactly. Centralize `BOT_STEP_BUDGET`, `BOT_TOKEN_BUDGET`, `BOT_TIME_BUDGET_MS` at the authoritative agent runtime. Do not let desktop local budgets reset an in-flight server budget.
3. Port step/token/time accounting as a pure Rust module with deterministic clock/test token accounting and cancellation; protocol passes remaining budget/deadline to Node per task.
4. Port live checklist state reducer and event sequence; maintain current status transitions and renderer serialization, add golden protocol tests.
5. Memory: use `rusqlite` only for local preference/cache/offline queue with scoped ownership and migration; do **not** duplicate `agent/user/project` Postgres memories in local SQLite. If feature is offline-first, write explicit sync conflict/ACL policy and user deletion/export semantics before implementing. Otherwise existing `packages/memory` stays authoritative Node/server service.
6. LLM client: inventory `packages/inference` feature parity, streaming/tool calls, timeout/retry, usage reporting, provider capability matrices and error taxonomy. Port only if deployment requires local LLM access; keep providers/API key policy and named tool/permission provenance. Do not put account-wide secrets in desktop logs or sidecar environment.
7. Move pure logic first; use serde DTOs and TS schema generation; test numeric budgets, scope ACLs, provider errors, stream interruption, malformed tool calls and backwards-compatible events.
8. Stop TS runtime portions only when contract tests compare the TypeScript and Rust implementations against the same fixtures and production telemetry shows parity.

**Acceptance:** Rust config/budget/checklist tests match TS golden vectors; memory cannot broaden scope or become a second source of truth; provider streaming/tool identity passes contract suite; current agent turn loop remains supported and no feature regression.

**Tests/checks:** common checks; Rust unit/property tests; TS unit golden vector tests; sidecar boundary integration; local mock inference only. Live LLM/provider checks separate and opt-in.

**Rollback:** feature flag each migrated reducer/client; keep TypeScript implementation as fallback until one stable release; DB schema changes are additive and reversible with backup.

**Effort:** 120–192 h.

### Phase 6 — Parity, remove Electron, release (44–72 h)

**Scope/files:** `packages/desktop/package.json` remove Electron only here; remove `main.ts`, `preload.ts`, Electron-specific build config after parity; `apps/agentos-tauri` release config/icons; `.github/workflows/{ci,release-desktop}.yml`; docs, telemetry/perf report, installer tests.

**Tasks:**

1. Run full parity matrix: sign-in, session restoration, agent list/chat/stream, all permission gates, local/VM computer, VNC, file attachments, connectors/OAuth, live checklist, pet states, tray/shortcut/autostart, notifications/actions, settings migration, signed updater, crash recovery, offline behavior.
2. Run release candidate on clean supported Windows versions with/without WebView2 installed (bootstrap/download path), fresh and upgraded user data, standard and limited users, non-ASCII/long paths, high DPI/multiple monitors. Confirm macOS/Linux support policy; current release workflow has macOS and Windows but no Linux package target.
3. Compare baseline installer bytes and process-tree memory/cold start using Phase 0 method; include WebView2/runtime and Node/Playwright/browser sidecar in total installed footprint. Publish honest comparison, including any regression.
4. Switch release workflow to Tauri MSI/NSIS target(s), attach update metadata and signatures. Decide MSI vs NSIS with install/upgrade/uninstall tests; retain versioned rollback artifact.
5. Sign Windows binaries and installer with trusted Authenticode certificate; keep signing credentials in GitHub protected environment; timestamp signatures. For macOS sign/notarize with Developer ID, hardened runtime and notarization credentials; validate auto-update signatures.
6. After at least one stable Tauri release and upgrade path accepted, delete Electron dependencies/source/scripts and old IPC compatibility adapter; remove only code proven unused. Keep backend Node sidecar.
7. Monitor crash rate, launch duration, sidecar restarts, update failures, permission denials, and support reports for one release; retain rollback workflow.

**Acceptance:** all gates signed off; zero missing IPC functions; no loss of browser/desktop harness safety invariants; clean install, upgrade, rollback and uninstall pass; measured performance reviewed; tagged Tauri release installs and updates on supported platforms.

**Tests/checks:** all common checks and full CI; packaged end-to-end/manual release candidate; sidecar integration; UIA tests; updater signed test and production staging metadata; live login only with test account, website fixtures preferred, no public or real form submission.

**Rollback:** keep previous signed Electron release downloadable; document user-data backup/restore; if update/approval/browser parity fails, pause Tauri distribution and re-enable Electron release without destructive data migration.

**Effort:** 44–72 h.

### Total effort estimate

| Phase | Hours |
|---|---:|
| 0. Tooling/baseline | 20–32 |
| 1. Tauri shell/Node sidecar | 44–68 |
| 2. Native features | 52–80 |
| 3. Nimbus Kitty | 28–44 |
| 4. Windows UIA | 80–128 |
| 5. Rust core | 120–192 |
| 6. Parity/release | 44–72 |
| **Total** | **388–616 h** |

Add 15–25% contingency for WebView2 differences, signatures, and sidecar packaging, especially because Playwright’s browser binaries are large. These estimates assume preserving the Rust preview and existing test patterns; they exclude open-question-driven feature work.

## 6. Risk register

| Risk | Likelihood / impact | Mitigation / exit criterion |
|---|---|---|
| WebView2 vs Chromium rendering/font/input differences | Medium / high | Snapshot key screens at DPI/themes; test selection, IME, drag, clipboard, transparency; preserve Electron fallback until visual+interaction acceptance. |
| WebView2 absent or stale on Windows | Medium / high | Choose installer bootstrap/runtime policy; test offline and restricted-user installs; document minimum version and repair. |
| Node sidecar/bundled Playwright inflates size or breaks | High / high | Compare SEA, embedded Node runtime, and loose signed sidecar; measure full browser install. Test ESM, native modules, worker files, browser download path, updates, path with spaces/non-ASCII. Pin browser version and cache location. |
| Antivirus/SmartScreen flags sidecar/installer | Medium / high | Sign each executable and installer, stable publisher, reproducible build metadata, scan release candidates; avoid self-modifying/packed binaries where possible. |
| UIA COM apartment / threading and secure desktop | High / high | Dedicated STA thread, cancellation and bounded calls; UIA feature-gated. Never bypass UAC/secure desktop; fixture-based Windows CI. |
| Permission/tool identity changes across bridge | Medium / critical | Immutable `toolName`, signed request tuple and approval ref; server is authoritative; contract tests reject mismatched/unknown tool; no generic wrapper obscuring identity. |
| Approval/request replay after sidecar crash | Medium / critical | request/turn/action IDs, sequence numbers, idempotency only for reads; never replay mutating action without reauthorization and fresh screenshot. |
| IPC latency for screenshot/video | Medium / medium | Keep VNC binary on WS/binary channel; benchmark payload p50/p95; avoid base64 JSON and duplicate screenshot copies. |
| Pet transparency/click-through/window behavior differs by OS | Medium / high | Separate feature matrix, target Windows first; verify mixed DPI/multi-monitor and accessibility; documented fallback to integrated pet panel if OS restrictions block transparent window. |
| Data migration/token leakage | Medium / critical | versioned migration, atomic write, backup, ACLs, secret store decision, redact logs, test downgrade/rollback; never put token in localStorage or debug event payload. |
| SQLite conflicts with authoritative scoped memory | Medium / high | Default rusqlite to cache/settings only; keep remote Postgres for user/project/agent memory and scope checks; no silent offline merge. |
| Updater signing/release mismatch | Medium / high | Pin updater plugin, signing key custody, protected CI environment, staged signed feed, verify signature/install/rollback before enabling auto-update. |
| Build/toolchain/workspace versions drift | Medium / medium | rust-toolchain, lockfiles, cargo metadata and CI matrix; run plugin MSRV check and pin Rust ≥ verified plugin MSRV. |
| Feature pressure leads to moving LLM/server services client-side | Low / high | Keep box-host authority and server credentials on server unless threat model/product architecture is explicitly reapproved. |

## 7. Testing strategy

### Unit and contract tests

- Rust `cargo test --workspace`: pure config/budget reducers, settings migration, event sequence, protocol validation, permission tuple invariants, state/position transforms, sidecar lifecycle.
- Existing Bun/TypeScript harness tests remain required: `packages/tools` fast named files are `src/agent-harness.test.ts`, `src/a11y-snapshot.test.ts`, `src/interaction-harness.test.ts`, `src/computer-use.test.ts`; include new golden fixtures and pet tests when touched.
- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build` continue while Electron exists. Build Tauri plus browser assets in a separate matrix job.
- Golden protocol cases compare Rust and TypeScript encodings for gateway events, `@eN`, checklist, approval decisions, budget end, and pet notices. Include malformed, stale, duplicate, oversized, wrong-tool, and out-of-order frames.
- Use Playwright against local fixtures for browser interactions; assert no public network and verify exact tool identity in approval decision.

### Integration and manual acceptance

- Spawn a fake sidecar in tests; inject clean exit, crash, stdout corruption, timeout, dropped event, and restart. Assert no write/submit action is replayed.
- Start local Compose or test service and sign in with `CLERK_MOCK`/test auth; verify gateway HTTP/WS and approval. Avoid production credentials.
- Windows UIA integration operates a dedicated local fixture window only; test secure/password fields are excluded and stale `@eN` fails safely.
- Pet manual suite: transparency, click-through, DND, tray, notifications, takeover, Approve/Deny, drag/snap, DPI, multi-monitor, launch-on-login and settings import.
- Signed update tested against staging/private release first; verify bad signature, interrupted download, downgrade and rollback.

### Live smoke tests (explicitly gated)

The current request calls for live smoke planning, but no live sites or forms are part of routine CI. “Google Form fill” must use a project-owned/local Google-Forms-like fixture, or a dedicated disposable form created solely for this test with a test account and no real submit. The default live smoke stops before submit and asserts the confirmation gate is shown. Login flow uses mock auth or a dedicated nonproduction account; no user password, production mailbox, public form, purchase, or deletion. Any later true public-site test requires a named owner, disposable data, credentials isolation, and an explicit approval step.

### Performance comparison

Run 10 cold launches and 3-minute idle captures on the same Windows 11 machine, same display/DPI, same backend, same account state, same active agent, after one warm-up run. Record median and p90: launch-to-ready, main process tree private bytes/working set, CPU after 30/180 seconds idle, installed bytes, download bytes, WebView2/Node/Playwright/browser bytes, pet animation CPU/GPU. Compare like-for-like and publish raw anonymized run CSV; no credentials/task content. Do not claim “lower RAM/size” if sidecar/browser dominates or if variance overlaps.

## 8. Target repository layout

```text
apps/
  agentos-tauri/
    package.json                    # Tauri dev/build scripts; React stays workspace package
    sidecar/                         # Node entry + build/package manifests (not browser cache)
    src-tauri/
      Cargo.toml
      tauri.conf.json
      capabilities/
        main.json
        pet.json
      icons/
      binaries/                      # target-triple sidecar artifact at package time
      src/
        lib.rs                       # builder/plugins/commands/events
        main.rs
        commands/
        pet/
        settings/
        sidecar/
        uia/                          # Windows-only, cfg gated
packages/
  desktop/                            # existing React/Vite UI and pet renderers
    src/tauri-bridge.ts               # stable window.agentOS adapter during transition
  shared/src/protocol/                # versioned schemas/golden protocol fixtures
crates/
  agentos-shared/                     # existing protocol/types and expanded DTOs
  agentos-agent-core/                 # existing Rust permission/catalog baseline
  agentos-tools/                      # existing Rust tool-side pure helpers
  agentos-inference/                  # existing minimal Rust inference crate
  agentos-box-host/                   # existing minimal Rust host crate; not server rewrite by default
  agentos-rfb/                        # existing Rust remote framebuffer crate
  agentos-config/                     # new typed config, settings migration
  agentos-budgets/                    # new tested step/token/time accounting
  agentos-memory-cache/               # optional SQLite local cache only; remote scoped memory stays authoritative
```

Do not create `agentos-config`, `agentos-budgets`, or `agentos-memory-cache` until their APIs are needed; this tree is the expected end-state shape, not a Phase 0 scaffold task. Existing `apps/agentos-tauri` already has icons/config/build files and one capability command; extend it rather than creating a duplicate Tauri app.

## 9. Learning track for Udit

| Phase | Concepts / exercise | Rust Book / Tauri reference |
|---|---|---|
| 0 | Cargo workspace, crates, exact dependency locks, compiler errors | [Cargo and packages](https://doc.rust-lang.org/book/ch01-03-hello-cargo.html), [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) |
| 1 | ownership/borrowing for protocol buffers; `Result<T,E>`; serde DTOs; `Arc<Mutex<State>>` only where justified; async sidecar supervision | [Ownership](https://doc.rust-lang.org/book/ch04-00-understanding-ownership.html), [Error handling](https://doc.rust-lang.org/book/ch09-00-error-handling.html), [Serde/Tauri commands](https://v2.tauri.app/develop/calling-rust/) |
| 2 | enums, traits, platform modules, builder/configuration and capabilities | [Enums](https://doc.rust-lang.org/book/ch06-00-enums.html), [Traits](https://doc.rust-lang.org/book/ch10-02-traits.html), [Tauri capabilities](https://v2.tauri.app/security/capabilities/) |
| 3 | event-driven state, command/event distinction, concurrency and UI window ownership | [Shared-state concurrency](https://doc.rust-lang.org/book/ch16-00-concurrency.html), [Tauri system tray](https://v2.tauri.app/learn/system-tray/) |
| 4 | `windows` crate, COM STA, FFI boundary, unsafe blocks, lifetime-safe handles | [Unsafe Rust](https://doc.rust-lang.org/book/ch20-01-unsafe-rust.html), [Tauri commands](https://v2.tauri.app/develop/calling-rust/) |
| 5 | async with tokio where needed; traits for inference backend; serde config; testable deterministic reducers; SQL transactions | [Async Rust chapter overview](https://doc.rust-lang.org/book/), [Tauri sidecars](https://v2.tauri.app/develop/sidecar/) |
| 6 | release profiles, code signing, reproducible builds, operational rollback | [Tauri Windows installer](https://v2.tauri.app/distribute/windows-installer/), [Tauri Windows signing](https://v2.tauri.app/distribute/sign/windows/) |

The Rust Book is principally synchronous and does not teach Tokio deeply; use Tokio’s official tutorial after ownership/error chapters if the sidecar supervisor or native service needs async. Prefer one small Rust module/test per session; do not learn COM and async on the same first task.

## 10. Milestone checklist

### Audit and tooling

- [ ] Confirm IPC channel inventory against automated preload/handler contract test.
- [ ] Record Electron package/browser versions from lockfiles and runtime.
- [ ] Record installer bytes, installed bytes, idle process-tree memory, and cold-start baseline.
- [ ] Pin Rust, Tauri CLI, Tauri/plugin crates, JS API packages, Node, Playwright, and browser revision.
- [ ] Resolve Cargo workspace membership/lockfile and clean-checkout build.
- [ ] Add CI Rust checks without removing existing JS/Helm/eval checks.

### Shell and sidecar

- [ ] Launch current React frontend in Tauri with explicit capabilities/CSP.
- [ ] Implement versioned serde/TS sidecar protocol and generated/shared schema.
- [ ] Add private authenticated sidecar startup handshake, no token in args/logs.
- [ ] Confirm Node and Playwright packaging, browser path, offline installer size, and crash behavior.
- [ ] Preserve original tool identity, approval ID, budgets, and cancellation end-to-end.
- [ ] Keep Electron dev/build/release working in parallel.

### Native features and pet

- [ ] Migrate window lifecycle/theme/opener and main-window state.
- [ ] Migrate tray, notifications, notification action fallback, global shortcut, autostart.
- [ ] Design safe token storage and versioned Electron settings migration.
- [ ] Establish signed updater feed before enabling Tauri updater.
- [ ] Decide whether app deep links are needed; none exist in current Electron app.
- [ ] Migrate pet window, transparent/click-through behavior, bounds, DPI, tray/shortcut.
- [ ] Preserve pet queue, approval/takeover buttons, task path, sound/DND settings.
- [ ] Meet reduced-motion/performance rules and pass mixed-DPI multi-monitor tests.

### Runtime parity and release

- [ ] Prove UIA is needed for host desktop; implement feature-gated STA UIA worker if approved.
- [ ] Preserve `@eN`, settle/recovery, `vault_fill`, budgets, confirmations, and actual tool-name checks.
- [ ] Add Rust config/budget/checklist protocol parity vectors.
- [ ] Keep Postgres scoped memory authoritative; explicitly approve any offline memory design.
- [ ] Finish packaged parity matrix and signed Windows/macOS release candidate.
- [ ] Compare measured RAM, cold start, installer and installed size with identical method.
- [ ] Test clean install, upgrade, rollback, updater invalid signature, and user-data recovery.
- [ ] After stable Tauri release, remove Electron-only source/dependencies and compatibility bridge.
- [ ] Publish migration guide and Udit's measured results/lessons.

## 11. Open questions before coding

1. **Platform scope:** Is Windows the first and required migration target, or must macOS parity ship in Phase 1? Is Linux desktop support a goal when current release workflow omits Linux?
2. **Tauri foothold ownership:** Should `apps/agentos-tauri` join the root Cargo workspace, or be an explicitly nested workspace? Who owns one shared lockfile and Rust CI?
3. **Node sidecar boundary:** Should the sidecar contain only Playwright/browser harness, while gateway/LLM stay remote, or is a local AgentOS server intended? The latter changes security, memory, install size and this estimate materially.
4. **Node packaging:** What supported Node version and Playwright browser revision? Is a separately installed/downloaded browser acceptable, or must the installer be fully offline/self-contained?
5. **Local desktop control:** Does the product truly need host Windows UIA, given existing isolated VM desktop/browser control and explicit local shell? Which apps/processes may UIA access, and is elevated access prohibited?
6. **Memory ownership:** Is SQLite intended only for pet/preferences/offline cache, or is a real offline-first local agent memory requirement approved? How should server `agent/user/project` scope, sync, deletion and export work?
7. **Credentials:** Keep bearer session secrets server-issued and in OS secure storage, or require persistent local connector credentials? Pick Windows DPAPI/macOS Keychain/Linux secret service policy and recovery behavior.
8. **Approvals:** Should OS notifications expose Approve/Deny/Take over actions, or merely reopen the in-app approval bubble? Confirm notification lock-screen privacy policy.
9. **Deep links:** Which URI scheme/host/path is needed? Current repo has OAuth external browser flow but no app URL protocol.
10. **Updater and signing:** Which legal publisher identity/certificate, private key custody, macOS Developer ID/notarization account, stable/beta channels, and fallback version policy?
11. **Install formats:** Windows NSIS (current) vs MSI or both; per-user vs per-machine. Keep macOS DMG+ZIP? Any Linux target/format?
12. **Performance targets:** After baseline, what maximum installer/installed size and idle RAM are acceptable? Is WebView2 runtime counted as preinstalled OS dependency or installer footprint?
13. **Offline behavior:** What should the shell/pet do when API, Node sidecar, browser binary, or server is unavailable? Which operations can queue, and which must fail closed?
14. **Security review:** Who signs off shell plugin allowlist, filesystem scope, nonce strategy, local exec/UIA policy, update signatures, and data migration before release?
