// SPDX-License-Identifier: Apache-2.0
// Adapted from OpenMausBot: evals/golden/trace/behavior-trace.ts.
// Argument values are intentionally excluded; exact tool identities remain visible.

export interface TraceToolCall {
  tool: string;
  argKeys: string[];
  errored: boolean;
}

export interface TraceTurn {
  bot: string;
  index: number;
  calls: TraceToolCall[];
}

export interface BehaviorTrace {
  id: string;
  turns: TraceTurn[];
  outcome: "pass" | "fail";
}

export interface TraceEvidence {
  turns: Array<{
    bot: string;
    index: number;
    toolCalls: Array<{ tool: string; arguments: Record<string, unknown>; errored: boolean }>;
  }>;
}

export function behaviorTrace(id: string, evidence: TraceEvidence, pass: boolean): BehaviorTrace {
  return {
    id,
    turns: evidence.turns.map((turn) => ({
      bot: turn.bot,
      index: turn.index,
      calls: turn.toolCalls.map((call) => ({
        tool: call.tool,
        argKeys: Object.keys(call.arguments).sort(),
        errored: call.errored,
      })),
    })),
    outcome: pass ? "pass" : "fail",
  };
}
