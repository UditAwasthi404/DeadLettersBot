# Onboarding Specification

**Flow:** Guided 3-step tour with a live Windows test, before the main workspace  
**Replaces:** The current first-run gate in `packages/desktop/src/components/Onboarding.tsx` and the account wall in `AuthShell`  
**Grounded in:** `main` at `2ed1f5bb`  
**Acceptance:** Time to first success under 60 seconds  
**Companions:** [PRD.md](./PRD.md), [UI_DESIGN_SPEC.md](./UI_DESIGN_SPEC.md)

---

## 1. Current first run

Verified behavior, so the replacement is aimed at the real gate:

1. If Clerk keys are configured, `ClerkAuthScreen` is shown inside `AuthShell`. Otherwise the local form asks the user to create an account (name and email) or paste a token. `AuthShell` copy says sessions stay on this computer.
2. After sign-in, `renderer.tsx` opens `Onboarding` with `onboardingStep` 1, 2, or 3. The component labels itself “Step {step} of 3”.
3. Step 1, “Connect the runtime”, reports whether the gateway at `gatewayLabel` is connected and offers Continue or Retry connection.
4. Step 2, “Name your agent”, creates a bot.
5. Step 3, “Try a first task”, offers the four `WELCOME_SUGGESTIONS` from `Welcome.tsx`: “What can you help me with?”, “Review my connected accounts”, “Plan a recurring routine”, “Look something up”. Those prompts are chat tasks. They do not run a Windows demo.
6. “Skip for now” calls `finishOnboarding` and drops the user into the workspace.

A new user can reach the workspace without the agent ever touching the PC, and they cannot start without an account. The tour below replaces that sequence.

---

## 2. Principles

- Three steps. No fourth “you’re all set” interstitial.
- No mandatory account, email, or Clerk wall. A deployment that already requires Clerk may still sign the user in, but the consumer installer path does not block on it.
- The user sees the agent succeed on **this** Windows PC before the workspace appears.
- `Esc` is taught by pressing it, not by reading about it.
- Every dead end has a next action on the same card. The tour never dumps the user into settings.
- Skip is allowed, recorded, and does not count as first success.

Visual treatment follows the onboarding card in the UI spec: one centered card, max width 480 px, dark translucent surface, one primary action.

---

## 3. Entry conditions

The tour opens when `localStorage` key `dlb:onboarding` is missing or not `done`.

It does not open when:

- The user already finished or skipped (`dlb:onboarding` is `done` or `skipped`).
- The process is a UI fixture or `INFERENCE_MOCK=1` test harness that sets `dlb:onboarding=done`.

Gateway connection is an implementation detail of step 1 and step 3. The user is not asked to type `http://127.0.0.1:8787`. The desktop starts or discovers the local runtime the same way the current app connects, and shows a quiet status line only if that connection fails.

---

## 4. Step 1 — Model setup

### 4.1 Screen

**Title:** Choose a model  
**Body:** DeadLettersBot needs a model to plan each step. A local model stays on this PC. A cloud key is stored on this PC.

**Primary block, in order:**

1. If Ollama answers on `http://127.0.0.1:11434` (the default `OLLAMA_BASE_URL` in the README, with `/v1` added by the provider adapter), show “Local model found” and the model name. Primary button: **Use this model**.
2. Otherwise show one field, **API key**, and a provider select defaulting to the key’s prefix when it is obvious (`sk-ant-` Anthropic, `sk-` OpenAI, `xai-` xAI, `AIza` Google). Unknown prefixes keep the select on “Detect from key” and ask the user to pick if the probe fails.
3. Secondary text button: **I have a local server** reveals a base URL field for LM Studio or another loopback OpenAI-compatible server. Loopback URLs do not require a key, matching the README.

**Footer:** Skip for now.

There is no name field, no email field, and no “Create account”.

### 4.2 Success

The step succeeds only after a probe:

- Local: `GET` the Ollama tags endpoint, then one short completion with tools disabled is enough if the tags call already proves a model is loaded. If no model is pulled, the card says so and offers the cloud-key field without leaving the step.
- Cloud: one minimal completion against the selected provider. The Decision API path is not required for this probe; a missing key must fail before a long retry chain.

On success, persist provider, model, and key through the same settings the model workspace already saves (`inferenceSettings` on the bot, created silently with a default name such as “DeadLettersBot”). Advance to step 2.

### 4.3 Edge cases

| Case | Card behavior |
| --- | --- |
| Ollama not running | Do not show an error banner. Show the API key field. A single line: “No local model detected.” |
| Ollama running, no models | “Ollama is running, but no model is installed.” Offer the key field. Do not start a model pull inside the tour. |
| Invalid key (401 / 403) | Stay on step 1. “That key was rejected. Check the key and the provider.” The field keeps the value so the user can edit it. |
| Rate limited (429) | “The provider asked us to wait. Try again in a moment.” Retry button. Do not advance. |
| Offline, and no Ollama | “This PC is offline and no local model is running. Connect to the internet, or start Ollama, then retry.” Retry button. |
| Offline, Ollama present | Continue with the local model. Cloud is not required. |
| User pastes a key with spaces or quotes | Trim whitespace and surrounding quotes before the probe. |
| Probe exceeds 8 seconds | Treat as timeout. Offer Retry. Do not mark the key invalid. |

---

## 5. Step 2 — Protected PC control

### 5.1 Screen

**Title:** Let DeadLettersBot use this PC  
**Body:** Two ways to work. You can change this later.

Two choices, one selected:

- **Protected PC** (default). The agent can move the mouse and type on this computer. Risky actions still pause for you.
- **Sandbox**. The agent works in an isolated browser desktop. Your mouse stays yours. This is the existing Docker VM path in `@agentos/vm-manager`. If Docker is not available, Sandbox stays visible and disabled, with “Sandbox needs Docker Desktop” and Protected PC remains selectable.

One toggle: **Allow control of this PC**. It maps to host opt-in and `localMachineAccess`. Turning it on is required to continue when Protected PC is selected. Sandbox can continue with the toggle off.

**Emergency stop demo.** A short panel: “Press Esc. The agent must stop immediately.” The card enters a fake “working” state (narration: “Trying the stop key”). The user presses `Esc`. The card shows “Stopped.” Continue stays disabled until that press succeeds. The demo does not move the real mouse.

**Footer:** Back, Continue, Skip for now.

### 5.2 Success

- Protected PC: toggle on, and the `Esc` demo completed.
- Sandbox: Sandbox selected, and the `Esc` demo completed. The demo still runs, because `Esc` also stops a sandbox turn.

Persist the choice. If Protected PC was chosen, the default bot becomes `hostMaster` only after the user has opted in, matching the current rule that at most one bot controls the real computer.

### 5.3 Edge cases

| Case | Card behavior |
| --- | --- |
| User denies the OS permission or UAC prompt when the helper first probes | Stay on step 2. “Windows blocked control of this PC. Allow it, or switch to Sandbox.” Retry and the Sandbox choice stay available. |
| UI Automation unavailable | “This PC’s accessibility service did not start. You can continue in Sandbox, or retry.” |
| `Esc` pressed before the demo starts | Ignore. The demo must be the thing that stops. |
| User selects Sandbox but Docker is down | Continue is disabled until they pick Protected PC or start Docker and press Retry. |
| User turns the toggle off after turning it on | Continue disables again if Protected PC is selected. |

---

## 6. Step 3 — Live Windows test

### 6.1 Screen

**Title:** Watch it do one thing  
**Body:** This task is safe. It opens Notepad, types one line, and stops. You can press Esc at any time.

Primary button: **Run the test**.

The task, fixed, not chosen from `WELCOME_SUGGESTIONS`:

> Open Notepad and type the line `DeadLettersBot is ready.` Do not save the file. Then stop.

Why this task: it uses tier 1 (launch) and tier 3 (UIA type), it writes nothing to disk, it needs no network after the model is configured, and it finishes quickly. Notepad is already one of the apps named in `WINDOWS_MINI_TASKS`.

While it runs, the card shows the same plain-English narration the companion pill will use (“Opening Notepad”, “Typing one line”, “Done”). The real Notepad window is allowed to appear. The tour card stays visible.

### 6.2 Success

The step succeeds when all of the following are true:

- Notepad is the foreground app, or was, during the run.
- The document text contains `DeadLettersBot is ready.`
- The file was not saved.
- The run settled without an unhandled error.
- Elapsed time from **Run the test** to success is recorded.

Then write `dlb:onboarding=done` and open the main workspace on the new bot’s empty thread. Do not auto-send another prompt.

### 6.3 Edge cases

| Case | Card behavior |
| --- | --- |
| Notepad missing or launch blocked | “Notepad did not open.” Offer **Retry** and **Skip for now**. Do not substitute a browser task in this release; the acceptance task is the Windows one. |
| Model key became invalid between step 1 and step 3 | Return to step 1 with the invalid-key message. Do not loop the test. |
| User presses Esc during the test | Stop the run. “Stopped. You can run the test again.” Notepad may be left open. |
| UIA cannot find the edit control | One retry using the grounding ladder. If it still fails, show the failure sentence and Retry. |
| The line was typed into the wrong window | Count as failure. The narration says which window was in front. |
| Run exceeds 60 seconds | The run may continue up to the normal step budget, but the card shows “Still working” and the telemetry event records a miss of the 60 s target. Success is still allowed if the text lands. |
| Offline and the model is cloud | “The model could not be reached.” Retry. If step 1 used Ollama, this case should not occur. |
| Sandbox mode | The same Notepad task cannot run on the host. In Sandbox, the test opens the VM browser to a local fixture page that shows a text field, types the same line, and reads it back. The 60 s clock still applies. If the VM cannot start, offer switching to Protected PC. |

---

## 7. Skip, back, and resume

- **Skip for now** on any step writes `dlb:onboarding=skipped` and opens the workspace. Settings remain reachable. The tour does not reopen on the next launch.
- **Back** from step 2 returns to step 1 without deleting a key that already probed successfully. **Back** from step 3 returns to step 2.
- If the app quits mid-tour, the next launch resumes at the first incomplete step. A successful model probe is not repeated unless the probe is older than 24 hours or the key changed.
- Completing step 3 is the only path that writes `done`.

---

## 8. Telemetry

Events are local-first. They may be written to the existing desktop run log. They SHALL NOT include the API key, the Notepad document contents beyond a boolean `typed`, or screenshots.

| Event | When | Properties |
| --- | --- | --- |
| `onboarding_started` | Tour opens | `resumed: boolean` |
| `onboarding_model_probe` | Probe finishes | `mode: local \| cloud`, `provider`, `ok`, `errorClass` (`none`, `no_ollama`, `no_model`, `auth`, `rate_limit`, `offline`, `timeout`) |
| `onboarding_pc_mode` | Step 2 continue | `mode: protected \| sandbox`, `escDemoMs` |
| `onboarding_permission_denied` | Helper or UAC failure | `reason` |
| `onboarding_test_started` | Run the test | `mode` |
| `onboarding_test_finished` | Test settles | `ok`, `elapsedMs`, `stoppedByEsc`, `failure` |
| `onboarding_skipped` | Skip | `step: 1 \| 2 \| 3` |
| `onboarding_completed` | Workspace opens after step 3 | `totalMs` from `onboarding_started` |

`errorClass` uses the same buckets as `classifyInferenceError` where they fit (`auth_billing`, `rate_limit`, `timeout`), plus the onboarding-only classes above.

---

## 9. Time-to-first-success

**Definition:** `onboarding_completed.totalMs`, from the first paint of step 1 to the moment step 3 verifies the typed line.

**Target:** median under 60 seconds on a reference Windows 11 machine with either a warm Ollama model or a reachable cloud key, Notepad available, and Protected PC allowed.

The 60 second budget is a product acceptance test, not a hard kill of the demo run. A run that succeeds at 75 seconds still completes onboarding and is counted as a miss of the target.

**Reference procedure:**

1. Fresh profile, `dlb:onboarding` unset.
2. Start the desktop. Step 1 is visible without an account form.
3. Accept the detected local model, or paste a valid key.
4. Leave Protected PC selected, enable control, press Esc when asked.
5. Run the test. Confirm Notepad contains the line and the workspace appears.
6. Read `totalMs`. Repeat enough times to report a median. A single run over 60 s is a miss for that run, not a rewrite of the target.

**Also required for acceptance:**

- Invalid key does not advance past step 1.
- Denying PC control does not advance past step 2 while Protected PC is selected.
- Esc during the test stops input within the existing kill path (`Esc` interrupt in the renderer; host kill shortcut remains `CommandOrControl+Alt+Shift+K`).
- Skip lands in the workspace and does not emit `onboarding_completed`.
- No step asks for email, password-of-account, or a gateway URL.

---

## 10. Implementation anchors

| Concern | Current file | Tour change |
| --- | --- | --- |
| Step UI | `packages/desktop/src/components/Onboarding.tsx` | Replace the three current screens. Keep focus trap and dialog semantics. |
| Step state | `onboardingStep` in `renderer.tsx` | Same 1 \| 2 \| 3 state, new meanings |
| Account wall | `AuthShell`, `ClerkAuthScreen` | Not shown on the consumer first run |
| Suggestions | `WELCOME_SUGGESTIONS` | Unused by the tour. They may remain on the empty-thread welcome after onboarding. |
| Host opt-in | `HostControlCard`, `host-session.ts` | Step 2 calls the same opt-in path |
| Model settings | model workspace in `renderer.tsx`, `packages/inference` | Step 1 writes the same provider settings |
| Local model | `packages/inference/src/providers/ollama.ts` | Step 1 probe |
| Narration | activity panel / future pill | Step 3 reuses the plain-English sentences |

The tour is a desktop feature. It does not change gateway protocol frames. The demo task is an ordinary prompt on the fast host lane when that lane is eligible.
