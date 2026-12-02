# Computer use

The bot drives the account browser with the `Computer` tool. A task is a loop, not a single click:

1. `plan` — one line per step, including what should be true when the step worked.
2. Act — `navigate` or `new_tab`, then `click`, `type`, `scroll`, `key`, or `wait`.
3. Observe — the result includes the element list (role, name, mark), a screenshot for vision models, and `progress` (`done`, `left`, `evidence`).
4. Verify — read `verified` and `expectation`. `expect` is a text or URL fragment the action must produce. If it did not land, follow `hint` and do not repeat the same click.
5. Adapt — cookie banners and dialogs that cover the page are dismissed before the requested target. Offscreen targets are scrolled into view. A missing control is waited for. One missed click is retried. A sign-in, password, captcha, or payment page sets `askUser` and does not type the secret; call `SecureHandoff`.
6. Report — when the task is done, `SendToUser` states what happened and the evidence.

Marks are numbers in the element list. They are not painted on the live desktop. Prefer a mark, ref, or query such as `send`. A field query matches the label, `aria-label`, `aria-labelledby`, or placeholder, including an input nested in `<label>Name <input></label>`. `x` and `y` are screenshot pixels. If the JPEG size cannot be read, those pixels are treated as device pixels and divided by `devicePixelRatio`. The OS cursor is placed in screen pixels: window origin plus CSS point times the device pixel ratio. Typing checks that the text landed in the focused field and returns a failure when it did not.

Each action returns a short `trace` (dismiss, scroll, click) and a `report` the model can hand back to the user. Older computer results in the conversation drop their element lists so a long task does not drown in stale marks. The newest screenshot is kept.

`packages/tools/src/task-loop.test.ts` runs twelve multi-step tasks on an in-memory page and compares this loop with the previous click policy. `computer-pages.test.ts` drives the Playwright path against local HTML when Chromium is installed. Neither needs an API key or a VM.

## Pointer

Clicks always go through Chrome. The cursor on the agent screen also moves when a pointer helper can reach the bot's X display.

On a current VM image, `/usr/local/bin/agentos-pointer` uses `xdotool`. If that helper or `xdotool` is missing, the runtime sends a small Node script into the container. The script uses `xdotool` when it is already on `PATH`, and otherwise speaks the X11 `WarpPointer` request to that bot's display socket. No image rebuild is required for the fallback.

The display must belong to the bot (`~/.agentos/browsers/<botId>`). If both helpers fail, clicks still land in the page and the OS cursor stays put. The failure is logged once, then pointer moves are skipped for the rest of the turn.

To put `xdotool` in new images, rebuild `infra/docker/Dockerfile.vm`. The image installs `xdotool`. As root, the shell helper can also `apt-get install xdotool` on first use. The `agent` user cannot.

## What the model should do

1. `Computer` action `plan` with a few steps and the expected result of each step.
2. `navigate` to the site. `screenshot`, then click a numbered `mark` or a query such as `send`. Pass `expect` when the step should reveal specific text.
3. Read `verified`, `expectation`, and `progress`. If `verified` is false, follow `hint`.
4. On a login, captcha, or payment wall, `SecureHandoff`. Do not type passwords.
5. `SendToUser` a short report of what was done and the evidence.

`zoom` crops a small area. `tabs` and `switch_tab` cover popups. `dialog` with `accept: true` confirms the next dialog; dialogs are dismissed until then. `upload` needs file paths the host running Playwright can read. `download` saves the latest download under the host temp directory and returns the path and size.

## Desktop

The agent screen shows the plan, the step budget, and a short timeline. Pause holds the turn between steps. Take over pauses and gives you the pointer. Resume continues the turn. `AGENTOS_DISABLE_GPU=1` forces software rendering; `0` keeps the GPU on.

## Local check

`packages/tools/src/computer-e2e.test.ts` serves a page with an icon-only send button and drives it with Playwright. It skips when Chromium cannot launch. Install the browser with `pnpm --filter @agentos/tools exec playwright install chromium` when you want that test to run.
