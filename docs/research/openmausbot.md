# OpenMausBot comparison

Reviewed OpenMausBot at `milind-soni/OpenMausBot` (shallow checkout, commit `46467d4`), including its README, `DESIGN.md`, memory and agents-tool-bridge docs, package scripts, server/browser tree, Electron modules, and eval documentation. Its root `LICENSE` is Apache-2.0.

## Architecture

OpenMausBot is a local-first Electron/React client connected to a TypeScript server that owns agent drivers, per-bot workspaces, browser/computer resources, and a permission broker. Its server turn loop handles dispatch, prompts, tools, memory, and persisted sessions. Tools are split across server, connector, and Electron layers. The browser uses a dedicated CDP implementation; computer access can be cloud, local VM, or explicitly granted host control. Its evals have deterministic fixture scenarios, redacted golden-thread replay, and separately gated live-model runs.

## Comparison

OpenMausBot is stronger in local CLI/ACP agent integration, per-bot filesystem workspaces, per-thread Markdown memory with atomic edits/redaction/journaling, and a tiered golden-trace evaluation workflow. Its agents tool bridge can reduce catalog context, but it requires careful per-engine permission analysis and falls back to the full catalog when uncertain.

DeadLettersBot already has the stronger fit for this project’s safety-critical computer workflow: accessibility snapshots with `@eN` references, verified `set_field`/`fill_form`, settle waits, explicit budgets and confirmation gates, `vault_fill`, replay/heal, and desktop control. It also has a typed provider-neutral agent loop, scoped user/project/agent memory, MCP discovery, and local/VM isolation.

## Port decision

No OpenMausBot runtime code was copied. Its local workspace memory and driver topology duplicate or conflict with DeadLettersBot’s scoped database memory and VM-bound tool policy; its tool bridge would obscure tool names and could weaken the current permission/harness contract. Its golden/live evaluation split is useful as a future direction, but porting that infrastructure would be a separate project. Keep adopting those evaluation patterns only when a concrete harness regression or feature needs them. Do not run the source project’s live evals against this bot’s credentials or sites.

The vendor checkout is kept under `vendor/OpenMausBot/` for local reference and ignored by Git.
