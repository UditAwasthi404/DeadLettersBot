# Phase 6 leftover acceptance

Recorded 29 December 2026 against gateway image `sha256:56b9c14841d1c93f99f3fcabf7c7b9bdf040a6b36ec635a5f0f5d62843091bda`. Earlier leftover measurements remain in `build-plan-phase5.md`.

BUILD_PLAN boxes stay unchecked unless the measurement fully meets the written criterion.

| Item | Result | Why the box stays open |
| --- | --- | --- |
| Docker VM smoke | passed earlier | Fresh Ubuntu image rebuild was not repeated |
| 3-step P95 < 10 s | mock passed, live failed | Historical live 3-step P95 was 71 s |
| Load-test P95 < 10 s | substitute harness 7.7 s | k6 missing; live history slower; not accepted as the release load test |
| Checkpoint write P95 < 500 ms | failed earlier | 686 ms at 100 concurrent |
| Eval ≥ 80% on the real suite | not measured | Seed fixtures are 3/3; live Windows eval stayed off |
| Security findings | remaining | Route, desktop, mock-auth, and MCP loopback findings remain |
| README fresh tester | failed earlier | `.env.example` omits `NODE_ENV` |
| Signed installers, Helm, GitHub/Docker Hub/npm publish | waiting | Credentials, cluster, and an explicit publish request are absent |

Adaptive ranking stayed off. Night Mail stayed an opt-in preview for the existing profile. Local Stop, masking, and ownership checks were left in place.
