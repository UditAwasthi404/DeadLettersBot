# BUILD_PLAN Phase 5 acceptance measurements

Recorded 2026-12-29 at `0c2e4f5`. Full numbers are in `build-plan-phase5.json`.

The live stack was inspected read-only. Write-heavy checks ran on a separate Docker network with its own Postgres, Redis, MinIO, and VM, using the same box-host image as the live gateway (`sha256:88269bb98d11`). That harness used a scripted mock model and a VM adapter that forwarded commands to the disposable VM. The isolated stack was removed afterward. Scratch scripts and logs are in `tmp/phase5/`.

## Results

| Check | Status | Evidence |
| --- | --- | --- |
| Docker VM smoke | passed | `agentos/vm-manager:latest` present. Disposable VM started two CDP browsers in 1.2–1.6 s, rendered a page, and served VNC. Existing VM answered CDP on 9224. |
| VM RunShell | failed | Exit 127: `setpriv: apply bounding set: Operation not permitted`. |
| Memory across turns | passed | Fact extracted from turn 1 appeared in the turn 2 system prompt of a fresh conversation. |
| Memory CRUD API | passed | List, edit, export, and delete worked. |
| Approval | failed | Approval prompt and deny worked. Allow Once dispatched RunShell, which exited 127. Live UI skipped. |
| Secure Handoff | passed | Paused, `/vnc` relayed RFB 003.008, `returnToBot` resumed, and the turn settled. Protocol level only. |
| Compaction | passed | 50 turns at 64000 context tokens compacted 5 times and recalled the turn 1 fact from the summary. |
| Subagent | failed | Child finished its browser task. Completion hit `subagents_completion_turn_id_fkey`, so the parent never resumed. |
| Two-bot coordination | passed | A sent to B, B replied, and A resumed in a new peer turn with the result. |
| `integration.test.ts` | failed | Timed out on `RUN_SHELL`. Stale scripted model and `trigger.expression` field. |
| Skill from description | passed | Draft, two steps, approval checkpoint, settled. Scripted model only. |
| Teach a task | passed | Recorded navigation, click, and type. Edited to v2 and executed. |
| Cron routine | passed | Fired 53 ms after the scheduled minute, once, and logged to history. |
| Webhook | passed | Bad secret 401, good secret 202, settled in 415 ms. |
| Gmail, Google Calendar | blocked | OAuth client is configured, but no connector account is linked. |
| Salesforce | blocked | No credentials. |
| MCP | passed | Local fixture server discovered and called `echo`. |
| Routine error notice | failed | Live frame arrived, but the notice is missing from chat history. |
| Checkpoint writes | failed | P95 18 ms sequential, 41 ms at 10 concurrent, 686 ms at 100 concurrent. |
| 3-step latency, mock | passed | P95 164 ms over 40 turns. |
| 3-step latency, live history | failed | P95 71 s over 2 turns; 66 s over 7 turns with up to 3 steps. |
| Load test | passed | P95 7.7 s at 100 concurrent three-step turns, 0 errors. |
| OWASP review | failed | SQL, body cap, and path traversal passed. Route and desktop findings remain. |
| README quickstart | failed | Documented `.env` setup fails production config validation. |
| Eval suite | passed | 3/3 seed fixtures. Too small to judge completion rate. |
| Selected unit tests | passed | 114 passed across 8 packages. |
| Live Windows eval | skipped | Left disabled. |

## Performance

| Scenario | Turns | Turn P50 | Turn P95 | Checkpoint P95 |
| --- | ---: | ---: | ---: | ---: |
| 3-step, 1 worker | 40 | 117 ms | 164 ms | 18 ms |
| 3-step, 10 workers | 303 | 260 ms | 583 ms | 41 ms |
| 3-step, 100 workers | 400 | 5533 ms | 7735 ms | 686 ms |
| Mock provider, 100 workers | 500 | 2944 ms | 3985 ms | 686 ms |

Each worker had its own bot. The host container was limited to 4 CPUs and used the default postgres.js pool of 10. k6 is not installed, and `infra/load/turns.js` would not give a valid result because every virtual user shares one bot and accepts any `settled` frame.

## Defects

- `packages/tools/src/shell-tool.ts`: `--bounding-set=-all` fails in the capability-dropped VM, and the audit log records the failure as success.
- `packages/box-host/src/worker.ts`: subagent completion sets `completionTurnId` before inserting that turn.
- `packages/box-host/src/worker.ts`: the routine failure wake turn has no `conversationId`, so history omits it.
- `DELETE /v1/bots/:botId` returns 500 when the bot has history (`audit_log_turn_id_turns_id_fk`).
- Malformed UUIDs on bot and webhook routes return 500.
- The vm-template container and the existing account VM use an older image than `agentos/vm-manager:latest`.

## Safety notes

This was a targeted review and is not a full audit.

- Compose defaults `BOT_AUTO_ALLOW_ALL` to 1, and the live stack uses 1, which skips approval prompts.
- Published-app records are unauthenticated and uncapped, all local apps share one origin, and `PublishApp` needs no approval.
- The desktop PDF preview uses an unsandboxed blob iframe with a caller-supplied MIME type. CSP allows inline scripts.
- In mock auth mode an API key can be exchanged for a 24-hour JWT that outlives key revocation.
- MCP accepts HTTP loopback endpoints in every environment.

## README gaps

- `.env.example` omits `NODE_ENV`, so Compose starts in production mode and rejects the default config.
- The health check and desktop launch steps are filed under "Choosing a model provider".
- `localhost` and `127.0.0.1` are mixed, and several commands hardcode `D:\CODE\DeadLettersBot`.
- There is no guidance for getting a token after the first account exists.
- The release download link has no published releases behind it.

## BUILD_PLAN

Candidates with evidence: L218, L219, L220, L222, L223, L313, L314, L315, L319, L453. See the caveats in the JSON file.

Still open: L124, L147, L221, L224, L312, L316, L317, L318, L321, L409, L424, L441, L442, L443, L448, L449, L450, L452, L454, L455.
