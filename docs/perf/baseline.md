# Run timing baseline

Measured from the turn loop in `packages/box-host/src/runner.ts` and the browser tools. This is the clock behind the desktop dev panel and `runs.jsonl`. A live “IND vs SL” turn was not executed here: the default time budget is 15 minutes, and spending that on a model-plus-VM run would not teach more than the limits already in code.

## Why a cricket score can take 873s

873 seconds is 27 seconds under the default turn limit.

| Limit | Default | Where |
| --- | --- | --- |
| Wall clock | `900_000` ms (15 min) | `BOT_TIME_BUDGET_MS` in `runner.ts` |
| Steps | 50 | `BOT_STEP_BUDGET` |
| Tokens | 1_000_000 | `BOT_TOKEN_BUDGET` |

The loop checks the clock at the **start** of a step. A step that begins at 14:20 can still navigate, snapshot, and call the model, so a finished turn can land in the high 800s without tripping the stop message. Nothing in the chat header shows that elapsed time. The thread can sit on “Thinking…” while the VM boots and the model walks a site.

`what is the score of ind vs sl today` does **not** match computer-mode (`isComputerModeTask` looks for words like browser, open, click, navigate). SearchWeb and FetchURL stay available. The model can still choose `Computer`. The first browser tool calls `ensureBrowser`, which:

1. Wakes the Docker VM (`wakeVM`: unpause or start, no separate timeout on the Docker call).
2. Runs `agentos-ensure-browser` inside the container and connects Playwright.

`navigateUsable` then waits up to 25s for `page.goto` (`waitUntil: "commit"`), retries that goto once when the tab is still `about:blank`, and polls up to 8s for readable content. One bad navigation can cost about a minute before the model plans the next step. Fifty steps at ~17s average also lands near 873s. Identical retries are blocked in the browser tools (`blockedSignature`); varied actions (new URL, scroll, snapshot, screenshot) are not, so a score lookup can still walk the whole budget.

Screenshots are JPEG, quality 40–70, with a recapture at quality 24 past 90_000 bytes (`SCREENSHOT_BYTE_BUDGET`). They are not the 15-minute cost by themselves. A factual question now searches before the browser VM starts, unless the prompt is already a computer task or the search key itself is missing. Browser actions stop at 45 seconds and other tools at 90. CI checks those limits, and the desktop JavaScript size, in `scripts/check-perf-budget.mjs`.

## What a run now records

Each turn builds a `RunTrace`:

- time to first token
- model call count (one per inference stream)
- browser cold-start (first `ensureBrowser` that actually connects, including VM wake)
- per-tool body duration, plus `browserEnsureMs` when connect time was charged to that step
- total turn time

The gateway attaches that object as `timings` on `settled` and `error` frames. The desktop recorder also measures ack (send click until the first frame) and writes:

- localStorage `agentos:runs` (last 40)
- `%APPDATA%/@agentos/desktop/runs.jsonl` when the Electron bridge is up

Set `AGENTOS_RUNS_LOG` to a file path to append the same line from the gateway process. The dev panel (top-right, “running · 0.0s”) is on in Vite dev. Set `localStorage agentos:perf` to `1` or `0` to force it on or off. Hide clears it for the session’s next load via `0`.

## Factual lookups

A short question such as “what is the score of IND vs SL today” is search-first. Computer and the other browser tools stay off that turn until SearchWeb or FetchURL returns an error or no results. A missing search API key does not unlock the browser. The same action repeated back to back is rejected in the turn loop. Browser actions time out after 45 seconds, other tools after 90.

## Fixture gallery

Dev-only page: `packages/desktop/fixtures.html` (not part of the production Vite input).

Scenes, also `?scene=` and `?theme=light|dark`: empty, streaming, long, tools, error, offline, attachments. These are the states later chat phases screenshot against.

## CI

`pnpm lint` is `biome check .`. Temp session files and test-result folders are ignored so a local token file is not part of the check. The remaining format and lint failures are pre-existing across the repo; this phase does not reformat unrelated packages.
