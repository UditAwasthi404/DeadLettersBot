# OpenMausBot comparison

Reviewed the fresh source archive of `milind-soni/OpenMausBot` from its `main` branch. The archive contains 11,333 entries; its root `LICENSE` is Apache-2.0. I inspected the architecture and relevant source in the agent turn loop, browser prompt, memory implementation, agents tool bridge, and golden eval/redaction modules, along with the server, browser, Electron, and eval source inventories.

## Architecture

OpenMausBot is a local-first Electron/React client connected to a TypeScript server that owns agent drivers, per-bot workspaces, browser/computer resources, and a permission broker. Its server turn loop handles dispatch, prompts, tools, memory, and persisted sessions. Tools are split across server, connector, and Electron layers. The browser uses a dedicated CDP implementation; computer access can be cloud, local VM, or explicitly granted host control. Its evals have deterministic fixture scenarios, redacted golden-thread replay, and separately gated live-model runs.

## Comparison

OpenMausBot is stronger in local CLI/ACP agent integration, per-bot filesystem workspaces, per-thread Markdown memory with atomic edits/redaction/journaling, and a tiered golden-trace evaluation workflow. Its agents tool bridge can reduce catalog context, but it requires careful per-engine permission analysis and falls back to the full catalog when uncertain.

DeadLettersBot already has the stronger fit for this project’s safety-critical computer workflow: accessibility snapshots with `@eN` references, verified `set_field`/`fill_form`, settle waits, explicit budgets and confirmation gates, `vault_fill`, replay/heal, and desktop control. It also has a typed provider-neutral agent loop, scoped user/project/agent memory, MCP discovery, and local/VM isolation.

## Ported

Three Apache-2.0 evaluation modules were adapted, each marked with SPDX and its upstream path:

- `packages/tools/src/golden-trace.ts` adapts `evals/golden/trace/behavior-trace.ts`: records stable turn/tool sequence, exact tool names, sorted argument key shapes, and pass/fail without argument values.
- `packages/tools/src/golden-trace-diff.ts` adapts `evals/golden/trace/diff-trace.ts`: identifies missing/extra turns and calls, tool identity changes, argument-shape drift, error changes, and outcome changes.
- `packages/tools/src/golden-leak-scan.ts` adapts `evals/golden/redact/leak-scan.ts`: scans parsed and serialized fixtures for sensitive patterns, reports only categories/paths/counts, and checks that source text did not survive redaction.
- `packages/tools/src/golden-trace.test.ts` adds local unit coverage for the privacy and regression behavior.
- `packages/tools/src/index.ts` exports the new helpers.
- `THIRD_PARTY_NOTICES.md` records the Apache-2.0 license and exact upstream/local paths.

The tool bridge was not ported as a model-facing wrapper. Its tool identity must remain explicit through permission lookup, first-use approval, handoff, event reporting, and dispatch. Our current loop already advertises the named tools it can execute and checks `checkPermission(tc.name, ...)` before dispatch; a bridge would not reduce the relevant catalog safely without a larger provider-specific design. The existing `GetDynamicTools`/`CallDynamicTool` path remains explicit about the actual MCP tool name at approval time.

The per-thread Markdown workspace memory was not copied. DeadLettersBot already persists memory in account-scoped PostgreSQL records with `agent`, `user`, and `project` scopes, while conversation history is turn-specific. Thread facts should continue to live in the existing conversation context or be promoted through these scoped memory tools; a parallel file store would create conflicting sources of truth and weaker ownership boundaries.

The upstream eval split into deterministic fixtures, redacted golden traces, and separately gated live-model runs informed this port. Only deterministic helpers and local unit tests were added. No upstream live eval or live-site test was run.

The source archive is kept under `vendor/OpenMausBot/` for local reference and ignored by Git.
