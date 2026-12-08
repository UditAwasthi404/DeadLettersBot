Nimbus Kitty (formerly AgentOS): state-of-the-art research and feature roadmap
Researched Dec 8, 2026 (IST) for repo UditAwasthi404/DeadLettersBot. Every number below comes from the linked source. Where sources disagree or results are self-reported, it says so. Effort estimates are in your hours for your stack (Electron/TS/Playwright now, Tauri/Rust later). They're judgment calls, not measurements.
________________


TL;DR: the top 10 features to build next
#
	Feature
	Category
	Why (evidence)
	Effort
	1
	Independent Validator step (an "after" screenshot plus DOM-diff judge after every subgoal)
	Reliability
	Skyvern went from ~68.7% to 85.85% on WebVoyager by adding a validator on top of planning (Skyvern)
	M
	2
	Manager/Worker planning with replanning after each subgoal (it drives your live checklist)
	Planning
	Agent S2's "proactive hierarchical planning" beat the earlier best results on OSWorld (arXiv 2504.00906)
	M
	3
	Action cache and self-healing replay (cached recipes run with no LLM, falling back to the agent when they break)
	Speed/cost
	Stagehand claims "10-100x faster, zero LLM tokens" for cached runs (Stagehand docs)
	M
	4
	Workflow memory (induce reusable workflows from successful runs, then auto-suggest them)
	Memory
	AWM: +51.1% relative success on WebArena and about 2 fewer steps (arXiv 2409.07429)
	M
	5
	Mixture-of-grounding (DOM/a11y marks, then OCR, then a vision grounding model, with routing by confidence)
	Perception
	Agent S2's MoG; OmniParser V2 raised GPT-4o from 0.8% to 39.6% on ScreenSpot-Pro (MSR); open Holo1.5-7B reports 57.94 (HF)
	L
	6
	Change observation fed back to the LLM ("after click: dropdown opened with 5 options")
	Perception/reliability
	Agent-E's change observation, plus DOM distillation, reached 73.1% on WebVoyager text-only (arXiv 2407.13032). You already have the MutationObserver, so this mostly reuses it
	S
	7
	Prompt-injection defense layer (quarantined reader, content and action classifiers, a provenance-tagged plan)
	Safety
	CaMeL: 77% of tasks solved with provable security vs 84% undefended (arXiv 2503.18813). Anthropic reports 1% attack success vs an adaptive attacker for Claude in Chrome with classifiers (Anthropic)
	M–L
	8
	Hybrid actions: API, then UIA pattern, then GUI click (prefer native APIs and UIA patterns over pixels)
	Desktop
	Microsoft UFO² "Puppeteer" prefers registered APIs and falls back to GUI (arXiv 2504.14603)
	M
	9
	Run the WebVoyager plus Online-Mind2Web eval with a WebJudge-style grader and publish a reproducible number
	Evaluation
	Online-Mind2Web shows many agent claims don't hold up on live sites. Its WebJudge has about 85.7% human agreement (arXiv 2504.01382)
	M
	10
	Teach-and-repeat recorder (demonstrate once, get a parameterized recipe with variables)
	Skill learning/product
	Project Mariner "Teach and Repeat" (Google). It fits your "recipes as sentences"
	M
	Effort key: S under 1 day · M 2–5 days · L 1–2 weeks · XL more than 2 weeks.
________________


1. State of the art: where things stand (Dec 2026)
1.1 Benchmark scoreboard (cite the number, the setting and the source)
Benchmark
	What it tests
	Notable results (as reported)
	Source
	OSWorld-Verified (361 tasks, 100 steps)
	Real Ubuntu desktop apps from screenshots
	Top: Intelligence-Indeed Agent 90.19% (framework on Claude Opus 4.7), claude-fable-5 85.96%, Pointer Agent with Opus 4.7 83.64%, Holo3-35B-A3B 82.56%. Human baseline 72.36%; best model at launch 12.24%
	benchmarkingagents.com, OSWorld leaderboard mirror, paper arXiv 2404.07972
	OSWorld 2.0 (108 long-horizon workflows)
	Hour-plus tasks
	Best 20.6% full completion (Claude Opus 4.8 with batched actions, 500 steps). No model passed 10% on 137–163-minute tasks
	arXiv 2606.29537
	WebVoyager (~600 live-site tasks; every team patched dates and removed some tasks, so numbers are not strictly comparable)
	Live web navigation
	Magnitude 93.9% (pure vision), browser-use 89.1% (GPT-4o), OpenAI Operator/CUA 87%, Skyvern 2.0 85.85%, Project Mariner 83.5%, Agent-E 73.1%, original WebVoyager 59.1%
	Magnitude, browser-use, OpenAI CUA, Skyvern, Mariner (wiki summary), Agent-E, WebVoyager paper
	WebArena (self-hosted sites)
	Realistic multi-step web tasks
	Narada Code plus Operator 86.1% (Sep 2026, per aggregator), OpenAI CUA 58.1%, AWM 35.5%, original GPT-4 baseline 14.9%
	The Aggregate, Narada, CUA, AWM, WebArena paper
	Mind2Web / Online-Mind2Web (300 live tasks on 136 sites)
	Generalization across sites
	The "Illusion of Progress" paper argues earlier claims were inflated. Its WebJudge agrees with humans about 85.7% of the time
	arXiv 2504.01382, repo, Mind2Web paper
	ScreenSpot-Pro
	Grounding on high-res professional UIs
	GPT-4o alone 0.8%; GPT-4o with OmniParser V2 39.6%; Holo1.5-7B 57.94
	MSR OmniParser V2, Holo1.5
	WindowsAgentArena
	Windows apps
	The Navi agent turns the UIA tree into set-of-marks; the uia backend is more accurate than win32
	arXiv 2409.08264, repo
	1.2 What each notable system contributes (and what to steal)
System
	Key idea
	Steal for Nimbus
	browser-use (report, secrets docs)
	DOM-indexed elements plus screenshots, multi-tab; domain-scoped sensitive_data and allowed_domains
	Domain-scoped secrets (the agent sees <secret:password>, and the value is typed from a vault); a navigation allow-list per task
	Stagehand v3 (act, caching, determinism levels)
	observe, then cacheable act; selfHeal; iframe and shadow-DOM traversal; scoping snapshots by selector
	Determinism ladder: goto (no AI), then cached act, then per-step act, then a full agent. Cache key = instruction + URL + scoped a11y snapshot
	Skyvern 2.0 (blog)
	Planner, Actor, Validator loop
	Validator as a separate, cheap model call with its own prompt
	OpenAI Operator/CUA (CUA, system card)
	Pixels plus mouse/keyboard; takeover mode for credentials and payments (no screenshots taken), watch mode on sensitive sites, confirmations before consequential actions
	Watch mode: on banking or email domains, pause if the user isn't looking (window focus); takeover with screenshot capture off
	Anthropic computer use / Claude in Chrome (prompt-injection research, safety help)
	Content and action classifiers against injection; per-site permissions
	Per-site permission tiers; a classifier pass on page text before it enters the planner context
	Project Mariner (support)
	Teach and Repeat, cloud VMs running parallel tasks
	Demonstration-to-recipe; running many tasks in the background
	Manus / OpenManus (OpenManus repo, architecture)
	ReAct ToolCallAgent plus PlanningFlow; tools for Python, browser, files and search. (OpenManus' GAIA claims aren't verified by the official repo.)
	A code-execution tool inside the sandbox: many "GUI" tasks are faster as a script (CSV edits, file renames)
	Agent-E (arXiv)
	3 DOM distillation modes (text_only, input_fields, all_fields); change observation
	Let the planner choose the observation mode per step, which saves tokens
	SeeAct (arXiv 2401.01614)
	GPT-4V plans, then grounding via textual choices beat image annotation alone. Grounding is the bottleneck
	Keep the a11y-ref list alongside the marks; don't rely on the image only
	Set-of-Mark (arXiv 2310.11441)
	Numbered marks unlock grounding in VLMs
	You have this. Add mark placement that avoids overlap (SoM's distance-transform trick)
	UI-TARS / UI-TARS-2 (UI-TARS-2 arXiv 2509.02544)
	Native end-to-end GUI model trained with multi-turn RL; 47.5% on OSWorld (vs UI-TARS-1.5 at 42.5%)
	An optional local grounding or worker model for privacy and cost
	OS-Atlas (arXiv 2410.23218)
	Open foundation action model trained on 13M grounding samples across platforms
	A fallback grounding model for desktop apps without a11y trees
	OmniParser V2 (MSR)
	Screen parsing into interactable regions plus captions
	Use it when UIA or a11y returns nothing (games, Electron apps without labels, canvas UIs)
	Agent S2 / S3 (S2, S3/bBoN)
	MoG plus hierarchical planning (S2); S3 is a flat worker plus a code agent, and Behavior Best-of-N (10 rollouts plus a judge that compares behavior narratives) took GPT-5 from 62.6% to 69.9% on OSWorld
	Best-of-N for high-value tasks, using your forked contexts as rollouts and the validator as judge
	Agent Q (arXiv 2408.07199)
	MCTS plus self-critique plus DPO. On live OpenTable, Llama-3-70B went from 18.6% to 81.7%, and 95.4% with search at inference
	A lightweight lookahead: generate 3 candidate actions, critique them, pick one (only at ambiguous steps)
	UFO² Desktop AgentOS (arXiv 2504.14603, hybrid actions doc)
	HostAgent plus AppAgents; API first, GUI as fallback; Picture-in-Picture virtual desktop via RDP loopback so the user keeps working
	Per-app "AppAgents" with registered APIs (Excel COM, Outlook, VS Code CLI); a PiP desktop is the killer UX for desktop control
	UXAgent (arXiv 2504.09407)
	Persona-driven LLM agents for usability tests
	A product spin-off (see the SaaS ideas file: Ghost User)
	Amazon Nova Act (GA blog, pricing)
	Managed UI-workflow agent at $4.75 per agent-hour; human wait time isn't billed
	Benchmark it as a competitor; maybe a cloud fallback runner
	1.3 Five lessons from the research
1. Verification beats bigger models. The biggest single jumps come from validators and judges (Skyvern, bBoN, Agent Q's critic), not from model swaps.
2. Grounding is a routing problem. Use structured refs when they exist, then OCR, then a vision grounding model (SeeAct, Agent S2's MoG, OmniParser).
3. Memory compounds. Workflow memory (AWM) and caching (Stagehand) cut steps and cost on repeat tasks, which is where real users live.
4. Long-horizon tasks are the open frontier. OSWorld 2.0 shows success collapsing past about 2 hours. Checkpoints, batching and hierarchical plans are the levers.
5. Benchmarks are messy. WebVoyager needs patched dates and manual judging (browser-use and Magnitude both say so). Publish reproducible numbers with your patch file, and you'll be more credible than most competitors.
________________


2. Prioritized feature roadmap
Priority key: P0 do in the next 30 days · P1 next quarter · P2 later. Impact describes the expected direction, with evidence from analogous systems. Your own measured gain will differ, so measure it with feature E1.
A. Perception
ID
	Feature
	What it is
	Evidence
	Expected impact
	Effort
	Pri
	A1
	Change observation
	After each action, summarize the MutationObserver and network delta ("modal opened: 'Confirm email'", "URL changed", "3 new rows") into a one-line observation for the LLM
	Agent-E
	Fewer "click again" loops, better error recovery
	S
	P0
	A2
	Adaptive observation modes
	The planner picks text_only, inputs_only, full_marks, screenshot_only or scoped(selector) per step
	Agent-E distillation; Stagehand scoped snapshots (docs)
	Big token savings on text-reading steps
	S–M
	P0
	A3
	Mixture-of-grounding router
	Order: a11y ref (exact), then OCR text match, then a vision grounding model (Holo1.5-7B / UI-TARS / OmniParser) returning coordinates, then ask the human
	Agent S2, OmniParser V2, Holo1.5
	Unlocks canvas, PDF viewers, games, and unlabeled Electron apps
	L
	P1
	A4
	Mark placement without overlap
	Place labels using a distance transform; color-code marks by role (input, button, link)
	SoM
	Fewer mis-clicks on dense pages
	S
	P0
	A5
	Shadow-DOM, iframe and canvas coverage
	Pierce open shadow roots, traverse same- and cross-origin frames via CDP, and fall back to OCR for canvas
	browser-use's note that these break agents (report); Stagehand handles iframes and shadow DOM
	Handles modern apps (Salesforce, Google Docs)
	M
	P1
	A6
	Local OCR for desktop and PDF screenshots
	Windows.Media.Ocr (built in) through the Rust windows crate, or Tesseract
	Agent S2 uses OCR as a "textual grounding" expert
	Cheap text grounding on screen
	S–M
	P1
	Sketch for A3 (TypeScript):
type Ground = { kind:'ref'|'ocr'|'vision'|'human'; x?:number; y?:number; ref?:string; conf:number };
async function ground(target: string, obs: Observation): Promise<Ground> {
  const ref = matchA11y(target, obs.marks);            // existing @eN refs
  if (ref && ref.conf > 0.8) return ref;
  const ocr = await ocrFind(target, obs.screenshot);   // Windows OCR / tesseract
  if (ocr && ocr.conf > 0.75) return ocr;
  const v = await visionGround(target, obs.screenshot); // Holo1.5-7B via local/hosted endpoint
  return v.conf > 0.6 ? v : { kind:'human', conf:0 };   // -> Take over card
}
B. Planning and reflection
ID
	Feature
	What it is
	Evidence
	Impact
	Effort
	Pri
	B1
	Manager/Worker split with replanning per subgoal
	The Manager writes the checklist (your live checklist UI) and the Worker executes the top item. After each item, the Manager rewrites the remaining items based on what it now sees
	Agent S2, Skyvern planner
	Long tasks stop drifting, and the checklist becomes truthful
	M
	P0
	B2
	Validator
	A separate call with a strict prompt: given the subgoal, the before and after screenshots and the DOM diff, answer DONE, NOT_DONE (with reason) or BLOCKED. The Worker can't mark its own items complete
	Skyvern 68.7% → 85.85%
	Largest documented single gain
	M
	P0
	B3
	Lookahead at ambiguous steps
	When top-2 action confidence is close, generate 3 candidates, have a critic rank them, and execute the best
	Agent Q
	Fewer wrong branches; costs extra tokens only when needed
	M
	P1
	B4
	Behavior Best-of-N for high-stakes runs
	Run N forked contexts in parallel (you already have fork). A judge compares behavior narratives and the winner's result is used. Opt-in, with a budget
	Agent S3 bBoN 62.6% → 69.9%
	Higher success at N× cost; good for overnight batch jobs
	M
	P2
	B5
	Code-agent escape hatch
	Planner can choose run_script (Python or Node in a sandbox) for data transforms instead of GUI clicking
	Agent S3 CodeAgent, OpenManus tools
	Much faster on spreadsheet and file tasks
	M
	P1
	B6
	Batched actions
	Let the Worker emit a short action sequence (type, tab, type, enter) executed without re-screenshotting, with verification only at the end
	OSWorld 2.0's top entry used batched actions (arXiv 2606.29537)
	Fewer LLM round-trips, more human-like speed
	S–M
	P0
	Sketch for B1/B2 (the loop):
while (!plan.done && budget.ok()) {
  const goal = plan.next();                         // checklist item -> UI "in progress"
  const before = await observe();
  const actions = await worker.decide(goal, before); // may be batched (B6)
  await gate(actions);                               // permission gates (existing)
  await exec(actions); await settle();               // existing settle wait
  const after = await observe();
  const verdict = await validator.check(goal, before, after, diff(before, after));
  plan = verdict.done ? await manager.replan(plan.markDone(goal), after)
                      : await manager.recover(plan, goal, verdict.reason, after);
  checkpoint.save(plan, after);                      // C3
}
C. Reliability
ID
	Feature
	What it is
	Evidence
	Impact
	Effort
	Pri
	C1
	Typed error taxonomy plus recovery policies
	Classify failures as element_not_found, blocked_by_modal, captcha, auth_required, navigation_timeout, stale_ref or rate_limited, each with its own policy (dismiss modal, re-ground, hand off, back off)
	General practice; Skyvern's validator returns failure reasons
	Fewer dead runs
	M
	P0
	C2
	Self-healing recipes
	A cached step fails, so the agent re-resolves that step only and the cache is updated (with a diff shown to the user)
	Stagehand selfHeal
	Recipes survive UI changes
	M
	P0
	C3
	Checkpoints and resume
	Persist plan, URL, cookies (encrypted) and the last good step after every validated subgoal, so a crash or reboot can resume
	OSWorld 2.0 long-horizon collapse (arXiv)
	Long tasks become feasible
	M
	P1
	C4
	Idempotency guards
	Before re-submitting after a timeout, check for evidence the submission already happened (confirmation text, order ID, sent folder)
	Common failure on retries
	No double orders or emails
	S
	P0
	C5
	Loop and stall detector
	Hash (URL, a11y-tree digest, action). If the same state repeats 3 times, force a replan or hand off
	Standard agent hygiene
	Saves budget
	S
	P0
	D. Memory and skill learning
ID
	Feature
	What it is
	Evidence
	Impact
	Effort
	Pri
	D1
	Workflow induction (AWM)
	After a validated success, an LLM abstracts the trajectory into a workflow ("Log in to {site}, then Settings, then Billing, then download invoice for {month}") stored with embeddings. On a new task, retrieve the top-k into the Manager prompt
	AWM +51.1% on WebArena, fewer steps
	Compounding success on repeat domains
	M
	P0
	D2
	Site knowledge cards
	A per-domain memory of quirks ("cookie banner: button 'Accept all' bottom-right", "search requires Enter, not the button")
	Agent S knowledge base
	Fewer exploratory steps
	S
	P0
	D3
	Teach and Repeat
	The user demonstrates once while you record DOM events, UIA events and narration. The LLM turns that into a parameterized recipe ("recipes as sentences")
	Mariner Teach and Repeat
	Non-technical users can automate
	M
	P1
	D4
	Scoped memory with provenance
	Every memory item records its source (user, page or tool) and trust level. Page-derived memory can never authorize actions (this ties into F1)
	CaMeL data-flow tracking
	Stops memory-poisoning injections
	S
	P0
	E. Speed and cost
ID
	Feature
	What it is
	Evidence
	Impact
	Effort
	Pri
	E1
	Action cache (determinism ladder)
	Key = hash(instruction, normalized URL, scoped a11y digest), value = resolved action. A hit means no LLM call
	Stagehand caching ("10-100x faster" claim, docs)
	Large cost and latency drop on repeats
	M
	P0
	E2
	Model router
	Cheap model (e.g. Nova Lite at $0.06/$0.24 per 1M tokens, pricing, or a local model) for validation, extraction and summaries; a frontier model for planning and recovery only
	Common practice; S2 composes generalist and specialist models
	Most tokens go to the cheap tier
	S–M
	P0
	E3
	DOM diffing instead of full snapshots
	Send only changed nodes plus the focused region after the first observation
	Agent-E change observation
	Fewer tokens per step
	M
	P1
	E4
	Prompt caching
	Keep the system prompt, tool schemas and site card in a stable prefix to use provider prompt caching
	Provider features
	Cheaper repeated calls
	S
	P0
	E5
	Screenshot downscaling and cropping
	Crop to the active region and send at a lower resolution unless grounding fails
	General
	Lower image token cost
	S
	P0
	F. Safety
ID
	Feature
	What it is
	Evidence
	Impact
	Effort
	Pri
	F1
	Dual-LLM / CaMeL-lite
	The privileged planner only sees the user's task plus structured, sanitized observations. A quarantined LLM reads raw page text and returns typed data (strings, numbers) that can't add new actions. Each value carries a provenance tag, and tool calls that would send page-derived data to a new destination need approval
	CaMeL, Simon Willison's explainer
	Structural injection resistance
	L
	P1
	F2
	Injection classifier on page content
	Before page text enters context, a cheap classifier flags imperative text aimed at the agent ("ignore previous…", hidden text, white-on-white, aria-hidden). Flagged text gets wrapped and down-weighted, and the user is warned
	Anthropic classifiers: 1% ASR vs adaptive attacker
	Fewer successful attacks
	M
	P0
	F3
	Permission tiers per site and action
	Read-only, then form-fill, then submit, then payments or sends. Extend your Approve/Deny/Take over with "always allow on this domain for this recipe" plus expiry
	Operator confirmations, Claude in Chrome site permissions
	Less approval fatigue, same safety
	S–M
	P0
	F4
	Secret vault with domain scoping
	The agent sees placeholders, and the value is typed only on matching domains. Screenshots are blurred over password fields
	browser-use secrets, Operator takeover
	Credentials never reach the LLM
	M
	P0
	F5
	Watch mode
	On finance, email or government domains, pause if the Nimbus window or pet loses the user's attention, or require the pet to be visible
	Operator watch mode
	Trust for sensitive sites
	S
	P1
	F6
	Navigation allow-list per task
	The task declares its domains, and navigating off-list needs approval
	browser-use allowed_domains
	Blocks exfiltration via redirects
	S
	P0
	G. Human handoff
ID
	Feature
	What it is
	Evidence
	Impact
	Effort
	Pri
	G1
	Takeover with context
	When handing off (CAPTCHA, 2FA, ambiguity), the pet shows "I need you for: 2FA code on github.com". The agent pauses screenshots during takeover and resumes by validating state
	Operator takeover
	Smooth UX; privacy
	S
	P0
	G2
	Ask, don't guess
	A confidence threshold on ambiguous user intent ("Which of the 3 'Udit' contacts?"), sent as a notification with quick-reply buttons
	Online-Mind2Web notes on ambiguous tasks
	Fewer wrong actions
	S
	P0
	G3
	Live narrated replay
	Every run produces a scrubbable timeline (screenshots, marks, actions, validator verdicts) and a 20-second auto-video. Reuse your ffmpeg skills
	Laminar session replay shows people want this
	Trust, debugging and shareable demos
	M
	P1
	H. Desktop and OS control
ID
	Feature
	What it is
	Evidence
	Impact
	Effort
	Pri
	H1
	UIA patterns before clicks
	Use InvokePattern, ValuePattern, SelectionItemPattern, ExpandCollapsePattern and ScrollPattern directly instead of coordinate clicks
	WindowsAgentArena's UIA backend, UFO²
	Clicks don't miss; works when windows move
	M
	P0
	H2
	App adapters (API first)
	Register per-app native APIs: Excel and Outlook via COM, VS Code via CLI, Explorer via the shell API. Fall back to the GUI
	UFO² hybrid actions
	Faster and more reliable office tasks
	M–L
	P1
	H3
	Picture-in-Picture agent desktop
	Run the agent on a separate Windows desktop or session (UFO² uses RDP loopback), so the user keeps their mouse; the pet shows a live thumbnail
	UFO² PiP
	The killer desktop UX: no "don't touch the mouse"
	XL
	P2
	H4
	UIA tree to SoM on screen
	Render numbered marks from UIA elements onto desktop screenshots, the same as your browser marks
	Navi in WindowsAgentArena
	One unified perception model across web and desktop
	M
	P0
	H5
	Rust UIA module (Tauri phase)
	Port H1/H4 to Rust with the windows crate (COM on a dedicated STA thread, exposed as Tauri commands)
	Your migration plan
	Lower latency, learn Rust
	L
	P1
	I. Evaluation
ID
	Feature
	What it is
	Evidence
	Impact
	Effort
	Pri
	I1
	Run WebVoyager with a published patch file
	Use the Magnitude or browser-use eval patched task sets; record pass@1, average steps, cost and time; publish the logs
	Every SOTA claim needed patches and manual review
	A credible, comparable number
	M
	P0
	I2
	Online-Mind2Web plus WebJudge
	Harder, live, and generalization-focused, with an automatic judge (~85.7% human agreement)
	arXiv 2504.01382, HF dataset
	Shows robustness, not only planning
	M
	P1
	I3
	Windows mini-suite
	30 tasks on your own apps (Notepad, Explorer, Settings, Excel) with state checkers, à la WindowsAgentArena
	WAA
	Proves the desktop claim
	M
	P1
	I4
	Local telemetry and ablations
	Per-run JSON: steps, tokens, cost, grounding source, validator verdicts, handoffs. Toggle features (A1, B2, D1, E1) and A/B them on the suite
	Standard
	Know which features actually help
	S–M
	P0
	I5
	Injection test pages
	20 hostile pages (hidden instructions, fake system prompts, poisoned PDFs). Track attack success rate per release
	CaMeL/AgentDojo, Anthropic
	A safety regression gate
	M
	P0
	J. Product and monetization
ID
	Feature
	What it is
	Why
	Effort
	Pri
	J1
	The kitty as the status UI
	The pet's moods map to agent states (thinking, waiting for approval, stuck, done). Approvals pop up as speech bubbles. Low-RAM rules: transform/opacity only, idle pause
	Emotional differentiation; no competitor has a character
	M
	P1
	J2
	Recipe marketplace
	Share and import recipes ("download all my Razorpay invoices"); verified recipes come with eval badges
	Network effects, and fuels D1
	L
	P2
	J3
	Scheduled and background runs
	"Every Monday 9 AM IST: pull GSC report and summarize", via a local scheduler plus a tray icon
	Recurring value, which is what people pay subscriptions for
	M
	P1
	J4
	BYOK plus a local-model mode
	Bring your own API keys, or a local Qwen/UI-TARS/Holo model for privacy
	Indian price sensitivity, privacy
	M
	P1
	J5
	Pricing
	Free (BYOK, 3 recipes) · Pro $12/mo (unlimited recipes, scheduling, replay video) · Team $29/seat (shared vault and recipes, audit log) · lifetime deal for the first 200 beta users
	Fast cash for January
	S
	P0
	J6
	Shareable run videos
	One click exports a run as a 20-second cinematic clip with the kitty watermark; users post their automations
	Viral loop, reusing your ffmpeg skills
	M
	P1
	________________


3. Next 30 days build plan (Dec 9 → Jan 7)
Assumes about 3–4 focused hours a day alongside client work and the AWS hackathon. Every week ends with the eval suite (I4) so you can tell which features moved the number.
Week
	Goal
	Tasks
	Done when
	1 (Dec 9–15): measure first
	A baseline number
	I4 telemetry JSON; I1 WebVoyager subset (5 sites × 10 tasks = 50) using the Magnitude/browser-use patch set; C5 loop detector; A4 mark placement
	A baseline table: success, average steps, cost per task, failure taxonomy
	2 (Dec 16–22): plan and verify
	The biggest documented gains
	B1 Manager/Worker plus replanning wired to the live checklist; B2 validator (cheap model); A1 change observation; B6 batched actions; E2 router
	Re-run the 50 tasks and report the delta vs week 1
	3 (Dec 23–29): repeat-task magic
	Fast and cheap repeats
	E1 action cache; C2 self-healing recipes; D1 workflow induction; D2 site cards; E4/E5 token hygiene
	Second run of the same tasks: report cost and time per task vs first run
	4 (Dec 30–Jan 5): safe and desktop
	Trust plus a Windows edge
	F2 injection classifier; F3 permission tiers; F4 vault; F6 allow-list; G1 takeover context; H1 UIA patterns; H4 UIA marks; I5 injection pages
	Injection attack success rate measured; 10 Windows tasks pass
	Jan 6–7: ship
	Public proof
	A README benchmark section with logs; a 60-second demo video (cached rerun vs first run, validator catching a fake success, kitty approval); a paid-beta waitlist (J5)
	A post on X, LinkedIn and r/LocalLLaMA with reproducible numbers
	Defer: the Tauri migration and the Rust UIA port (H5) until after Jan 31. They don't move success rate or revenue this month. The same goes for H3 PiP desktop and B4 best-of-N.
________________


4. Differentiators no competitor combines today
These are based on the public docs of the products above as of Dec 2026. Re-check before you put them in marketing copy.
1. A desktop-native agent that does both browser and Windows UIA in one perception model, with the same numbered marks on web pages and native apps. browser-use, Stagehand and Skyvern are browser-only; Operator and Mariner run in cloud browsers or VMs.
2. The live checklist is the plan, and the validator is the only one who can tick a box. Users see the plan revise itself and see verified progress, not claims.
3. Recipes as plain sentences that self-heal and get faster every time (cache plus AWM), owned locally rather than in someone's cloud.
4. A local-first security model: credentials never leave the PC, values are domain-scoped and placeholder-typed, takeover pauses screenshots, and page-derived data can't authorize actions (CaMeL-lite).
5. A character interface. The lavender kitty turns approvals, errors and progress into an ambient, friendly presence, which no serious agent product has.
6. Reproducible public evals (patch files, logs, cost per task) from a solo indie dev. That's rare and it builds credibility.
7. Auto-generated run videos (your ffmpeg and motion skills), so every automation is shareable marketing.
________________


5. Source index
Benchmarks:
* OSWorld paper
* OSWorld-Verified summary
* OSWorld 2.0
* WebVoyager
* WebArena
* Mind2Web
* Online-Mind2Web
* WindowsAgentArena
Agents and methods:
* browser-use
* Stagehand
* Skyvern 2.0
* Magnitude
* OpenAI CUA
* Operator system card
* Anthropic prompt-injection defenses
* Project Mariner
* OpenManus
* Agent-E
* SeeAct
* Set-of-Mark
* UI-TARS-2
* OS-Atlas
* OmniParser V2
* Holo1.5
* Agent S2
* Agent S3 / bBoN
* Agent Q
* AWM
* UFO²
* UXAgent
* CaMeL
* Nova Act
* Laminar replay