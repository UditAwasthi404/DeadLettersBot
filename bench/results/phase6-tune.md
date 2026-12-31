# Phase 6 ranking, cache, and capture measurements

Recorded 2026-12-29T15:28:42.350Z.

Adaptive ranking stayed off. Configured-order ranking kept exact session IDs in candidate order (yes). Ranking P95 was 0.020 ms over 2000 decisions.

Cache hits required a matching accessibility digest (yes). Cache lookup P95 was 0.004 ms over 5000 lookups.

Capture reuse required matching surface, geometry, and mask version, and a foreground-window change blocked both image and semantic reuse (yes). Reuse-check P95 was 0.003 ms over 5000 checks.

Targeted captures are not on the host product path. Host capture still grabs the full display. `screenshotCrop` remains unused by host capture, so no faster targeted route was released.

Night Mail remains an opt-in preview for existing profiles. Rollback must keep local Stop, masking, and ownership checks.
