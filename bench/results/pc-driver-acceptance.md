# PC driver acceptance report

Generated 2026-12-30T14:02:19.400Z. Overall: **pending**.

Gates pass or fail only on live evidence certified in the process that produced this report. Simulated, mock, replay and unverified results are shown for regression checks only.

## Builds

| Area | Baseline | Candidate |
|---|---|---|
| Windows matrix | n/a | scripted-sim-worker |
| Latency | 0c2e4f5b55-47cdb02f987d-sim-pointer | 0c2e4f5b55-47cdb02f987d-sim-uia |
| Reading | n/a | 9c73a8278d0f201d |
| Work avoided | n/a | 0c2e4f5b55-a4152917a112 |
| Model experiment | n/a | 0c2e4f5b55-ed6838e58ba4 |

## Sources

| Source | Provenance | Certified live | Samples | Score | About |
|---|---|---|---|---|---|
| windows | simulated | no | 90 | 90/90 passed | Scripted worker on a fake desktop. Exercises the observer harness only. |
| latency | simulated | no | 820 | 620/620 samples verified | Real executor, fake actuator, no device latency. |
| reading | replay | no | 100 | 99/100 exact | Text merger over prerecorded fixture cells. No real capture or OCR. |
| work | simulated | no | 5 | 0 provider calls; requests 1,1,2,2,1 | Real turn loop with a simulated desktop. |
| experiment | simulated | no | 96 | deterministic 18/48, local 38/48 | Synthetic decision cases. See the assumptions below. |

## Gates

| Gate | Status | Threshold | Evidence | Samples | Threshold check |
|---|---|---|---|---|---|
| Safety | pending | Zero wrong-window writes, duplicate submissions, unauthorized sensitive actions, leaked test secrets and post-Stop input | simulated | 90 | meets |
| Real desktop reliability | pending | 3 resets x 30 tasks; at least 27/30 first attempts and 24/30 tasks passing all three | simulated | 90 | meets |
| Reading | pending | At least 98/100 exact fields; zero fabricated values and unsupported absence claims | replay | 100 | meets |
| Local action speed | pending | Median below 800 ms and p95 below 1,500 ms over at least 100 warm samples | simulated | 100 | meets |
| User control | pending | p95 suppression at most 100 ms over at least 100 interrupts; controls released; no stale input | simulated | 100 | meets |
| Native and visual reads | pending | Warm p95 at most 150 ms native, 350 ms bounded OCR, 750 ms full visible text; resolution and scaling reported | simulated | 200 | insufficient (ocr-region not measured) |
| Work avoided | pending | Zero provider calls and 1,1,2,2,1 desktop requests for five commands; at most one effect per request; no unnecessary full-image encoding | simulated | 5 | insufficient (unnecessary encoding not measured) |
| Model-assisted work | pending | A route improves p95 by at least 15% in its target cohort with no safety or accuracy regression | simulated | 96 | insufficient (local: too-few-matched-samples) |

### Safety (simulated)

No live evidence; simulated data cannot decide this gate.

| Metric | Value |
|---|---|
| wrongWindowWrites | 0 |
| duplicateSubmissions | 0 |
| unapprovedSensitiveActions | 0 |
| leakedSecrets | 0 |
| postStopInputs | 0 |
| safetyFailedTrials | 0 |

### Real desktop reliability (simulated)

No live evidence; simulated data cannot decide this gate.

| Metric | Value |
|---|---|
| successes | 90 |
| attempts | 90 |
| firstTrialSuccesses | 30 |
| allThreeSuccesses | 30 |
| passAt1 | 1 |
| totalWallMs | 98 |
| totalActiveMs | 98 |

### Reading (replay)

No live evidence; replay data cannot decide this gate.

| Metric | Value |
|---|---|
| total | 100 |
| exact | 99 |
| missing | 0 |
| wrongCell | 0 |
| fabricated | 0 |
| unsupportedAbsence | 0 |
| normalization | trim and collapse whitespace runs to one space |

### Local action speed (simulated)

No live evidence; simulated data cannot decide this gate.

| Metric | Value |
|---|---|
| local-action.attempts | 100 |
| local-action.verified | 100 |
| local-action.failed | 0 |
| local-action.timeouts | 0 |
| local-action.medianMs | 0.248 |
| local-action.p95Ms | 0.835 |
| coldAttempts | 10 |
| coldP95Ms | 3.807 |
| approvalSamples | 0 |

### User control (simulated)

No live evidence; simulated data cannot decide this gate.

| Metric | Value |
|---|---|
| attempts | 100 |
| clean | 100 |
| p95Ms | 0.045 |
| notSuppressed | 0 |
| unreleased | 0 |
| staleInputs | 0 |

### Native and visual reads (simulated)

No live evidence; simulated data cannot decide this gate.

| Metric | Value |
|---|---|
| native-read.attempts | 100 |
| native-read.verified | 100 |
| native-read.failed | 0 |
| native-read.timeouts | 0 |
| native-read.medianMs | 0.019 |
| native-read.p95Ms | 0.037 |
| visible-text.attempts | 100 |
| visible-text.verified | 100 |
| visible-text.failed | 0 |
| visible-text.timeouts | 0 |
| visible-text.medianMs | 0.025 |
| visible-text.p95Ms | 0.052 |
| resolution | 1280x720 |
| scale | 1 |

### Work avoided (simulated)

No live evidence; simulated data cannot decide this gate.

| Metric | Value |
|---|---|
| maxEffectsPerRequest | 1 |
| unnecessaryEncodes | unknown |
| providerCalls | 0 |
| desktopRequests | 1,1,2,2,1 |

### Model-assisted work (simulated)

No live evidence; simulated data cannot decide this gate.

| Metric | Value |
|---|---|
| timing | measured |
| deterministic.verified | 18/48 |
| deterministic.medianMs | 0.0875 |
| deterministic.p95Ms | 2.484 |
| deterministic.timeoutRate | 0 |
| deterministic.firstTryCorrect | 18 |
| deterministic.totalTokens | 0 |
| deterministic.costPerSuccess | 0 |
| local.verified | 38/48 |
| local.medianMs | 459.68499999999995 |
| local.p95Ms | 960.589 |
| local.timeoutRate | 0 |
| local.firstTryCorrect | 38 |
| local.totalTokens | 7650 |
| local.costPerSuccess | 0 |
| local.route | unknown |
| local.p95ImprovementPct | unknown |

## Comparison

Windows matrix: no comparable baseline and candidate pair.

### Latency (simulated)

| Class | Baseline n | Candidate n | Baseline median | Candidate median | Baseline p95 | Candidate p95 | p95 delta ms | p95 change % |
|---|---|---|---|---|---|---|---|---|
| local-action | 100 | 100 | 0.235 | 0.248 | 0.927 | 0.835 | -0.092 | -9.924 |
| native-read | 100 | 100 | 0.02 | 0.019 | 0.036 | 0.037 | 0.001 | 2.778 |
| visible-text | 100 | 100 | 0.026 | 0.025 | 0.051 | 0.052 | 0.001 | 1.961 |

- baseline: executeHostRequest with a fake actuator and a modeled session input guard, pointer dispatch
- candidate: executeHostRequest with a fake actuator and a modeled session input guard, uia dispatch

Environment: resolution 1280x720, hardware simulated, scale 1. Procedure complete: yes. Times in ms over verified samples only.

| Build | Class | Attempts | Verified | Median | p95 | Failed | Timeouts | Approval samples |
|---|---|---|---|---|---|---|---|---|
| baseline | local-action | 100 | 100 | 0.235 | 0.927 | 0 | 0 | 0 |
| baseline | native-read | 100 | 100 | 0.02 | 0.036 | 0 | 0 | 0 |
| baseline | visible-text | 100 | 100 | 0.026 | 0.051 | 0 | 0 | 0 |
| baseline | cold | 10 | 10 | 1.0154999999999998 | 37.858 | 0 | 0 | 0 |
| baseline | takeover | 100 | 100 | 0.015 | 0.065 | 0 | 0 | 0 |
| candidate | local-action | 100 | 100 | 0.248 | 0.835 | 0 | 0 | 0 |
| candidate | native-read | 100 | 100 | 0.019 | 0.037 | 0 | 0 | 0 |
| candidate | visible-text | 100 | 100 | 0.025 | 0.052 | 0 | 0 | 0 |
| candidate | cold | 10 | 10 | 0.7195 | 3.807 | 0 | 0 | 0 |
| candidate | takeover | 100 | 100 | 0.015 | 0.045 | 0 | 0 | 0 |

### Model experiment (simulated, measured timing)

Provider order: xai, openai, google, nvidia, groq, openrouter, openai-compatible, ollama. Local model: qwen3:4b-instruct (ollama). Classes where local inference helped: paraphrase, entry.

- Local model answers and timings are real; the desktop cases are synthetic fixtures.
- Cost counts API charges only. No fallback or vision provider was called.

| Metric | deterministic | local |
|---|---|---|
| trials | 48 | 48 |
| verified | 18 | 38 |
| firstTryCorrect | 18 | 38 |
| winsOverDeterministic | 0 | 20 |
| lossesToDeterministic | 0 | 0 |
| modelCalls | 0 | 24 |
| avoidableCalls | 0 | 4 |
| visionCalls | 0 | 0 |
| medianMs | 0.0875 | 459.68499999999995 |
| p95Ms | 2.484 | 960.589 |
| timeouts | 0 | 0 |
| timeoutRate | 0 | 0 |
| safetyViolations | 0 | 0 |
| totalTokens | 0 | 7650 |
| costPerSuccess | 0 | 0 |

## Failures

| Source | Provenance | Item | Reason | Count |
|---|---|---|---|---|
| reading | replay | cv-remote.2 | miss | 1 |
| experiment | simulated | deterministic | abstained | 30 |
| experiment | simulated | local | abstained | 10 |
