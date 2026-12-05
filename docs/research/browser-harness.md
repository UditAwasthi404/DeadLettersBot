# Kitty browser harness

Kitty drives a real Chromium through Playwright. The accessibility tree is the primary observation. Screenshots are the fallback when the tree is empty, the page is a canvas, or the same check fails twice. High-level form actions verify the field they changed and roll back other fields that moved.

This note records what was read, what was copied (nothing), and what the harness does now. It is not a claim that Kitty is ahead of Operator, Claude, Mariner, Comet, Manus, or Grok.

## How the survey was done

Shallow clones were read on 2026-12-05. Commit ids are in `THIRD_PARTY_NOTICES.md`. No source from those trees was copied. AGPL (Skyvern), Elastic License 2.0 (Suna/Kortix), OpenRAIL-S (SeeAct), and CC-BY-4.0 (OmniParser) were treated as ideas only. MIT, Apache-2.0, and BSD would have allowed a vendored snippet with the license kept; the useful pieces were small enough to reimplement next to Kitty's existing tree and form model.

Closed products have no public agent source. Rows for them use public product descriptions, not a code reading.

## Techniques worth taking

Each item is a technique and the file it lives in. Line numbers are from the checkout above.

### browser-use (MIT) — `browser_use/ax.py`

- New controls are marked with a leading `*` when their id was absent from the previous tree (`ax.py` around the line that prefixes `'*' if previous and id not in previous`). Kitty's `freshInteractive` in `packages/tools/src/a11y-snapshot.ts` lists added interactive lines after a click. The capability cell `fresh-controls` covers it.
- `settle()` waits until the document is parsed, in-flight requests older than 1.5s are ignored, and the DOM has been quiet, instead of a fixed sleep (`Ax.settle`). Kitty still uses short bounded waits plus one navigation retry. A full quiet-window wait is not ported.
- Date, time, and select inputs are set in the node, not by typing (`Ax.type`, the `DATE_JS` / `SELECT_JS` branch). Kitty already refuses to type into date and time widgets and uses `set_field` / `set_date` / `set_time`.
- Child frames are printed under a `--- frame <url> ---` line (`ax.py` after the walk). Kitty collects inputs from child frames, including `srcdoc`, and fills them in that frame.
- `click(id)` resolves a point from the last tree and fails if the id is gone (`Ax.click`). Kitty returns `STALE_REF` and asks for a new snapshot.

### browser-use/web-ui (MIT) — `src/browser/custom_browser.py`

- `CustomBrowser.new_context` builds a context from config instead of the default Playwright profile. Kitty's local launch takes `profileDir` and `downloadDir` the same way. No code was taken from this repo.

### Stagehand (MIT) — `packages/extension/services/actService.ts`

- `observe` returns an action with a selector. Replaying that action skips a second model call. Kitty stores a `FlowRecipe` after a successful `fill_form` and `replay` runs it first.
- If the selector misses and `selfHeal` is set, `selfHealAction` (from about line 370) re-infers once and does not loop. Kitty's `healLabel` accepts an exact label, then a containment match of at least 4 characters, once.
- The public caching notes key a hit on the instruction plus the page, not on the model. Kitty's key is domain plus the sorted field labels. A natural-language intent is not stored yet.

### Skyvern (AGPL-3.0) — ideas only, `skyvern/schemas/agent_step_tool_names.py`

- The step catalog splits `page_goto`, `page_click`, `page_fill`, `page_extract`, `file_upload`, `human_interaction`, `login`, and `wait`. Kitty already has that split (`navigate`, `click`, `set_field` / `fill_form`, `extract`, `upload`, `askUser` / handoff, `vault_fill`, `wait_for`).
- `human_interaction` is a first-class stop, not a failed click. Kitty stops on captcha, login, 2FA, HTTP auth, and on purchase, delete, and account-change clicks.
- No Skyvern source was copied.

### Agent-E (MIT)

- `ae/core/skills/get_dom_with_content_type.py` extracts either readable text or input fields, not one undifferentiated dump. Kitty's `reader` and `form_model` are the same split.
- `ae/utils/dom_mutation_observer.py` listens for added nodes and says class/style toggles are missed. Kitty's outline diff sees text that appeared. It does not install a mutation observer, so a node that only becomes visible can be missed until the next snapshot.
- `ae/core/skills/skill_registry.py` registers skills by name. Kitty's recipe book is the smaller version: one successful form fill, replayed later.
- `ae/core/skills/pdf_text_extractor.py` reads PDF text instead of screenshotting pages. Kitty can print a page to PDF. `readPdfLiterals` only sees uncompressed `Tj` strings, so Chromium's compressed PDFs do not yield text yet.

### LaVague (Apache-2.0) — `lavague-core/lavague/core/world_model.py`

- `WorldModel.get_instruction` turns a goal and a screenshot into the next instruction, and a separate actor executes it. Kitty keeps a short plan (`rememberPlan`) and then acts. There is no second model whose only job is the next instruction.
- The examples under `lavague/examples/iframe_example.py` treat an iframe as its own document. Kitty fills child frames directly.

### nanobrowser (Apache-2.0)

- `src/browser-control/core/text.ts` wraps page text in an untrusted boundary with a per-session nonce and strips bidi and zero-width characters (`untrusted`, `defuse`). Kitty flags a few injection phrases and tells the model to ignore them. It does not wrap every page string in a nonce boundary.
- `src/browser-control/core/tools/act.ts` asks before a sensitive activation and re-checks the target after approval. Kitty asks before purchase, delete, and account-change clicks, then does not click.

### steel-browser (Apache-2.0) — `api/src/plugins/browser-session.ts`

- A session is a long-lived browser with its own context, downloads, and a debugging socket, not a new browser per action. Kitty's VM Chrome already uses a persistent `--user-data-dir` in `infra/docker/ensure-bot-browser.sh`. Local runs can pass `profileDir` to `launchPersistentContext`. The capability cell `persistent-profile` checks a cookie across two launches.

### Magentic-UI (MIT) — `src/magentic_ui/approval.py`

- Approvals are an enum: user, session auto, policy auto, or a classifier that marks an action safe (`ApprovalStatus`). Kitty has two layers only: irreversible clicks stop for a person, and everything else proceeds. There is no session-wide "approve all" switch.
- Co-planning shows the plan before acting. Kitty already renders the plan as Tasks in the agent pane.

### OmniParser (CC-BY-4.0) — `util/utils.py`

- `get_yolo_model` finds icon boxes, `get_parsed_content_icon` captions each box, and `remove_overlap` drops boxes that sit inside OCR regions. That is a set-of-marks for screens the accessibility tree cannot see. Kitty's `marks` paints numbered badges on visible buttons and links. The badges are not the accessibility refs, and there is no icon detector. Weights were not downloaded.

### UI-TARS and UI-TARS-desktop (Apache-2.0)

- `codes/ui_tars/action_parser.py` parses `click`, `type`, `hotkey`, and `scroll` from point or box text and converts them to pixels. Coordinates are the model's native action, used when there is no tree.
- `packages/ui-tars/action-parser/src/actionParser.ts` accepts several box encodings for the same click. Kitty keeps coordinates as the last strategy inside `set_field`, after the DOM setter, Playwright, focused typing, and an accessible-name choice.

### Agent S / Agent S2 (Apache-2.0) — `gui_agents/s2/agents/grounding.py` and `gui_agents/s2/agents/worker.py`

- Grounding (where to click) is a different module from the worker (what to do next). `ACI` records notes between steps. Kitty's claims check is the narrow version: a final sentence that quotes text the tools never observed is flagged.
- The Ubuntu setup in `grounding.py` focuses a window by title before acting. Kitty can launch only `true`, `xdg-open`, and `gio` inside the sandbox. It does not focus arbitrary apps.

### OS-Copilot (MIT) — `oscopilot/modules/planner/friday_planner.py`

- `FridayPlanner.decompose_task` writes a sub-task list and `replan_task` rewrites it after a tool result. Kitty keeps a plan and a stuck detector (two identical page fingerprints switch recovery). It does not call a planner again on every failure.

### Open Interpreter (Apache-2.0)

- The checkout `c2bd7c7` is a coding-agent harness. The older OS mode (a computer API that screenshots the desktop and runs `pyautogui`) is not in this tree. Nothing from it was copied. Kitty's desktop path remains the existing X11 pointer plus the small sandbox file helper in `packages/tools/src/desktop-ops.ts`.

### SeeAct (OpenRAIL-S) — ideas only, `seeact_package/seeact/agent.py`

- The agent ranks candidate elements from top to bottom and chooses one, then `perform_action` clicks pixel coordinates. Published failure notes say it often hits the container instead of the link. Kitty clicks the accessibility node, not a box around its parent. No SeeAct source was copied.

### Suna / Kortix (Elastic License 2.0)

- The checkout `7d1e2eb` presents itself as CompanyOS. The README describes one persistent cloud computer per agent. This tree does not contain a single browser-agent loop that could be reused, and the license is not permissive. No code was copied. Kitty's persistent profile is the local equivalent.

### Anthropic computer-use demo (MIT) — `computer-use-demo/computer_use_demo/loop.py`

- `sampling_loop` sends a screenshot back after each tool call and tells the model to look again before claiming the screen changed.
- The prompt in that file says to download a PDF and read it with `pdftotext` instead of paging through screenshots. Kitty prints to PDF and does not yet extract compressed text.
- The same prompt tells the model to set `DISPLAY` before launching a GUI app and then screenshot to confirm it appeared. Kitty does not launch general GUI apps.

### OpenAI CUA sample app (MIT) — `javascript-app/src/browser/session.ts`

- Each step writes a numbered screenshot under `screenshotDir` and returns that image with the next model turn. Kitty attaches a JPEG only when the modality choice is screenshot, so a normal tree step stays text.
- The sample's action space is click, type, scroll, key, and wait on a screenshot. Kitty prefers a ref from the tree.

### Playwright MCP (Apache-2.0)

- This checkout's `index.js` re-exports `playwright-core`'s tool bundle. The design those tools made normal is an accessibility snapshot with stable element ids, and a click that takes the id rather than a coordinate. Kitty already did this (`@e` refs, `STALE_REF`). Nothing was copied from the bundle.

### Chrome DevTools MCP (Apache-2.0) — `src/tools/snapshot.ts`

- `take_snapshot` describes itself as a text accessibility snapshot with a uid, and says to prefer that over a screenshot. `verbose` can dump the full tree. Kitty's `chooseModality` uses text unless the tree is poor, the user asked to look, or verification missed twice.
- `src/tools/performance.ts` avoids `networkidle` because it flakes, and waits for `load`. Kitty's navigation waits for commit, then for a title or main content, and does not fail the action just because `domcontentloaded` timed out.

### vercel-labs/agent-desktop (Apache-2.0) — `crates/ffi/src/tree/get.rs`

- `ad_get_tree_exact` returns the platform accessibility tree for the focused app, with refs in `crates/ffi/src/types/ref_entry.rs`. That is the desktop analogue of the browser tree. Kitty's browser path uses Playwright's accessibility tree. The Linux desktop probe reports what it can see and does not pretend UI Automation or the macOS tree is available.

### OpenManus (MIT) — `app/prompt/browser.py` and `app/agent/browser.py`

- The browser prompt clicks and types by a numeric index (`click_element`, `input_text`) and extracts with a goal (`extract_content`). Kitty uses `@e` refs and `extract` for tables.
- The agent keeps a browser tool separate from the shell tool (`app/tool/sandbox/sb_browser_tool.py`). Kitty does the same: computer actions do not become shell commands.

### OpenMuse (Apache-2.0) — the public project named Muse that is a browser agent

Searches for a repository literally named Muse that drives a browser did not find an xAI or Grok implementation. `CelestoAI/open-muse` (`06b4ecc`, Apache-2.0) is a local computer coworker:

- `server/manager.ts` requires an approval id and a 64-character digest of the action. An approval that does not match the current request is rejected. Approvals expire.
- `server/browser-tabs.ts` types a tab owner as `agent`, `paused`, `human`, or `quarantined`. New popups are quarantined until a person adopts them (`manager.ts` registers extra pages as `quarantined`). Kitty follows the popup so later actions hit it. That is a different choice: the task continues, and a stray popup can steal the active page.
- The README distinguishes "action did not run" from "action outcome unknown" and does not automatically retry an unknown outcome. Kitty retries a form field with the next strategy only when the read-back shows the value did not stick.

No other open-source Muse browser agent was found at the obvious GitHub paths.

### Grok and other closed assistants

There is no public source for Grok's computer use, Operator's policy, Claude's Chrome extension, Mariner, or Comet. Public descriptions say they look at the screen or the page, act, and hand control back for login or payment. Those descriptions are not a recipe. Kitty does not include stealth, fingerprint spoofing, or captcha solving.

## Capability matrix

"Public" means a product page or paper describes it. It is not a measurement of that product.

| Capability | Kitty | Operator / CUA | Claude computer use | Claude for Chrome | Mariner | Comet | Manus | Grok-style desktop |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Persistent profile | Local `profileDir` and the VM user-data-dir | Remote browser session | VM desktop | The user's Chrome | Remote browser | Its own browser | Cloud computer | No public source |
| Tabs and popups | List, switch, close, follow new pages | Public: multi-step browser | Screenshot of one desktop | The user's tabs | Public: multi-step | Public: browser | Public: browser | No public source |
| Downloads and uploads | Path returned; file chooser covered | Public | Public | Public | Public | Public | Public | No public source |
| PDF | Print to PDF; compressed text not read | Public | Demo prefers `pdftotext` | Public | Public | Public | Public | No public source |
| Screenshots | Full page, element, and JPEG fallback | Primary observation | Primary observation | Public | Public | Public | Public | No public source |
| Clipboard, keys, drag, hover, right-click | Already in the computer action set | CUA sample: click, type, key, scroll | Demo: mouse and keys | Public | Public | Public | Public | No public source |
| Nested scroll, zoom | `scroll_until`, `zoom` | Public | Public | Public | Public | Public | Public | No public source |
| JS dialogs, HTTP auth, permission prompts | Prompt answer covered; geolocation stays denied; HTTP 401 asks the user | Public handoff | Public | Public | Public | Public | Public | No public source |
| Accessibility tree with refs | Primary | Sample app is screenshot-first | Screenshot-first | Public extension | Public | Public | OpenManus uses indexes | No public source |
| Set-of-marks | Numbered badges, not tied to refs | Not the sample's main path | Not the demo's main path | Unknown | Unknown | Unknown | Unknown | No public source |
| Page-change signal | Outline diff plus `fresh` | Next screenshot | Next screenshot | Unknown | Unknown | Unknown | Unknown | No public source |
| Reader and in-page find | `reader`, `find` | Public | Public | Public | Public | Public | Public | No public source |
| Plan, retries, stuck detection | Plan in the agent pane; form strategies; stuck after two identical fingerprints | Public | Public | Public | Public | Public | OpenManus planning prompt | No public source |
| Step budget | Default 500, because one eval session is about 200 calls | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | No public source |
| Wall-clock budget | Not implemented | Unknown | Unknown | Unknown | Unknown | Unknown | Unknown | No public source |
| Ask before send / pay / delete | Purchase, delete, account change. The word "submit" alone does not stop, so a form eval can still click Submit | Public confirmations | Public | Public | Public | Public | Public | No public source |
| Prompt injection | Phrase flag. Not a nonce boundary | Public risk notes | Public risk notes | Public | Public | Public | Unknown | No public source |
| Login handoff and credential vault | Handoff for captcha, login, 2FA. Vault fills without returning the password | Public handoff | Public | The user's cookies | Public | Public | Public | No public source |
| Parallel contexts | `fork()` opens another context. Closing the child must not close the shared browser | Unknown | Unknown | Unknown | Unknown | Unknown | Public swarms | No public source |
| Native apps and sandbox files | Allowlist is `true`, `xdg-open`, `gio`. Files reject `..` | Desktop CUA | Demo launches GUI apps | Browser only | Browser only | Browser only | Cloud computer | No public source |
| Action cache | Domain plus sorted labels, one heal | Not in the sample | Not in the demo | Unknown | Unknown | Unknown | Unknown | No public source |

## What was built

The form model already covered plain HTML, ARIA widgets, shadow DOM, OTP groups, radios, switches, sliders, and split dates. This round added:

- Regions (nav, main, dialog, form, table, list, banner) and whether a field is in the viewport.
- Child-frame fields, filled in that frame. A wrapping `<label>` is used even when the input has an id and no `for` attribute.
- `reader`, `scroll_until`, `wait_for`, `dismiss_overlays`, `extract`, `print_pdf`, `clipboard`, `zoom`, `marks`, `replay`, and `vault_fill`.
- A step budget, a prompt-injection flag, irreversible-click confirmation, popup following, a persistent local profile, downloads, file-chooser uploads, and a second browser context.
- `fresh` on click and snapshot results: interactive lines that were not in the previous outline.
- Claims check: a quoted string in the summary that never appeared in a tool result is flagged, and so is "submitted" or "purchase complete" without a confirmation word in the results.
- The live Google Form script now stops after verifying the filled values.

An accordion fixture had used `open` as an element id, which is `window.open` in the page. The fixture now uses `getElementById`. That was a test bug, not a site-specific workaround.

## Scoreboard

Widget cells are kind × implementation. The baseline file is the 28/28 corpus from before the extra fixtures (`packages/tools/fixtures/widgets/baseline.json`).

| Suite | Before this round | After |
| --- | --- | --- |
| Widget corpus | 28/28 on the original cells | 37/37, including iframe, wizard, tabs, accordion, validation, units, and a covering overlay |
| Capability harness | Not run (the suite did not exist). First run was 18/22 | 23/23 |
| Computer eval, tree | 38/38, 202 steps, ~82,862 tokens | 38/38, 202 steps, 121565 ms, ~82,862 tokens |
| Computer eval, screenshot | 38/38, 164 steps, ~364,814 tokens | 38/38, 164 steps, 25457 ms, ~364,814 tokens |
| Public smoke | example.com, Wikipedia, arXiv | Same three, read only |
| Live Google Form | The old script clicked Submit | Values matched. A later run did not submit |

The four capability failures on the first run were the test reading `evaluate`'s `{ ok, result }` object as a string. Prompt dialog, geolocation denied, a second context, and the persistent cookie then passed. `fresh-controls` was added with the browser-use marker and passed.

Tree mode still spends about a quarter of the tokens of screenshot mode on the same 38 tasks (82,862 vs 364,814).

## Still open

- Set-of-marks boxes are not the accessibility refs.
- No mutation observer and no network-quiet settle. A control that appears without a text change can be missed until the next snapshot.
- Recipe keys are sorted labels, not a sentence plus a page hash.
- No wall-clock budget.
- PDF text extraction does not handle compressed streams.
- `fork()` shares the browser process. `disconnect()` on the child would close the parent, so callers must not do that.
- Popup following can change the active page for later steps in the same session.
- App launch is an allowlist of three commands.
- Page text is scanned for a few injection phrases. It is not wrapped as untrusted the way nanobrowser wraps it.
- There is no 30-task WebVoyager set and no LLM judge. No provider key was required for the suites above.
- One live run of the previous script did click Submit on the public form and Google recorded a response. The script no longer does that. The response can be deleted from the form's response list.

## Running it

From the repo, with Bun and Playwright's Chromium installed (`pnpm exec playwright install chromium`):

```bash
cd packages/tools
bun test src/interaction-harness.eval.test.ts
bun test src/harness-capabilities.eval.test.ts
bun src/computer-eval.run.ts
bun src/live-gform-fill.run.ts
```

The first command rewrites `fixtures/widgets/scoreboard.json`. The second rewrites `fixtures/harness/scoreboard.json`. The live script fills the public form and must not submit. Headless Chromium is enough on Windows. The account VM's Chrome profile in `infra/docker/ensure-bot-browser.sh` is Linux-only.
