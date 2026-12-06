// SPDX-License-Identifier: Apache-2.0
// Adapted from OpenMausBot: evals/golden/trace/diff-trace.ts.

import type { BehaviorTrace } from "./golden-trace.ts";

export function diffTrace(baseline: BehaviorTrace, current: BehaviorTrace): string[] {
  const deltas: string[] = [];
  if (baseline.id !== current.id) deltas.push(`id: ${baseline.id} -> ${current.id}`);
  if (baseline.outcome !== current.outcome)
    deltas.push(`outcome: ${baseline.outcome} -> ${current.outcome}`);
  const count = Math.max(baseline.turns.length, current.turns.length);
  for (let i = 0; i < count; i += 1) {
    const before = baseline.turns[i];
    const after = current.turns[i];
    if (!before) {
      if (after) deltas.push(`turn ${i}: unexpected extra turn for ${after.bot}`);
      continue;
    }
    if (!after) {
      deltas.push(`turn ${i}: missing turn for ${before.bot}`);
      continue;
    }
    if (before.bot !== after.bot) deltas.push(`turn ${i}: bot ${before.bot} -> ${after.bot}`);
    const calls = Math.max(before.calls.length, after.calls.length);
    for (let j = 0; j < calls; j += 1) {
      const want = before.calls[j];
      const got = after.calls[j];
      const where = `turn ${i} (${before.bot}) call ${j + 1}`;
      if (!want) {
        if (got) deltas.push(`${where}: unexpected extra tool ${got.tool}`);
        continue;
      }
      if (!got) {
        deltas.push(`${where}: missing tool ${want.tool}`);
        continue;
      }
      if (want.tool !== got.tool) deltas.push(`${where}: tool ${want.tool} -> ${got.tool}`);
      if (JSON.stringify(want.argKeys) !== JSON.stringify(got.argKeys))
        deltas.push(
          `${where} (${want.tool}): argKeys [${want.argKeys.join(", ")}] -> [${got.argKeys.join(", ")}]`,
        );
      if (want.errored !== got.errored)
        deltas.push(`${where} (${want.tool}): errored ${want.errored} -> ${got.errored}`);
    }
  }
  return deltas;
}
