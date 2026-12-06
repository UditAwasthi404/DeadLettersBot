# Rust migration (Tauri v2)

AgentOS is moving backend and core logic from TypeScript to a Rust workspace while keeping the React UI as the Tauri webview frontend. **Electron + pnpm remain the supported desktop path** until the Rust gateway and Tauri shell reach parity.

Detailed phased plan: [`docs/rust-migration-plan.md`](./rust-migration-plan.md).

## Phase 0 baseline (2026-12-06)

| Item | Value |
|------|-------|
| `rustc` (local Windows) | 1.100.1 (stable) |
| Toolchain pin | `rust-toolchain.toml` → `stable` + `rustfmt`/`clippy` |
| Workspace | crates under `crates/*` including `agentos-config`; Tauri nested outside default members |
| CI | `.github/workflows/ci.yml` job `rust` (`fmt` / `check` / `clippy -D warnings` / `test` + Tauri `cargo metadata`) |
| Measure script | `scripts/measure-desktop.ps1` → `docs/perf/electron-baseline-*.md` |
| Sidecar hello stub | `apps/agentos-tauri/sidecar/hello.mjs` |
| Desktop adapter stub | `packages/desktop/src/tauri-bridge.ts` |

## Workspace layout

| Crate | TypeScript source | Status |
|-------|-------------------|--------|
| `crates/agentos-shared` | `packages/shared` | **Started** — policy, `AgentEvent`, sidecar hello, peer hops |
| `crates/agentos-agent-core` | `packages/agent-core` | **Started** — `check_permission`, full tool-name catalog levels |
| `crates/agentos-tools` | `packages/tools` | **Started** — VM geometry, task budgets, form normalize/fuzzy match |
| `crates/agentos-config` | `packages/desktop` window-state | **Started** — `parse_window_state` + schema version |
| `crates/agentos-rfb` | `packages/desktop/src/rfb.ts` | **Started** — Raw + CopyRect decode helpers + tests |
| `crates/agentos-inference` | `packages/inference` | **Started** — provider kind enum |
| `crates/agentos-box-host` | `packages/box-host` | **Started** — peer hop gate; gateway still Bun |
| `crates/agentos-sidecar` | Node browser sidecar | **Phase 1** — hello/health/shutdown, crash drops mutating actions, log scrub |
| `apps/agentos-tauri` | `packages/desktop` (shell only) | **Phase 1** — CSP, sidecar commands, capabilities probe. Electron remains the default host |

Spec layout aliases (`shared/`, `rfb/`, …) map 1:1 to the `agentos-*` crate names above.

TypeScript packages are **not removed** until each area has passing Rust tests and a wired integration.

## Build and test

```sh
rustc --version  # stable via rust-toolchain.toml (MSRV target ≥1.94 for Tauri plugins)
cargo build --workspace
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --all -- --check
```

Tauri shell (GTK/WebKit dev libs required on Linux):

```sh
sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf
cargo install tauri-cli --version "^2.0" --locked
cargo tauri dev --manifest-path apps/agentos-tauri/src-tauri/Cargo.toml
```

## Remaining work (by crate)

1. **shared** — Full protocol frames, Drizzle schema → `sqlx` migrations, Redis/blob clients.
2. **tools** — Computer-use X11/CDP, Playwright sidecar packaging, file/shell tools.
3. **inference** — OpenAI/Anthropic/xAI/Ollama HTTP streaming (replace Vercel AI SDK).
4. **agent-core** — Prompt assembly, tool parameter schemas, dispatcher.
5. **box-host** — Hono-equivalent axum/hyper gateway, WebSocket turns, workers.
6. **config** — Settings migration from Electron userData, secret store decision.
7. **Tauri** — Full `window.agentOS` parity, pet window, updater, Clerk bridge.

## FFI / process boundaries

Until browser automation ports:

- VM CDP proxy and VNC stay in the Linux VM image (`infra/docker`).
- Playwright remains a Node sidecar (`apps/agentos-tauri/sidecar/`) invoked from Rust, then retires.

Document behavioral parity in this file as each subsystem lands.
