/**
 * Replay a compiled skill on the fast host lane.
 * Unexpected UI drift falls back to the full agent loop.
 */

import type { PolicyContext } from "@agentos/tools";
import {
  type CompiledSkill,
  type SkillReplayHost,
  type SkillReplayResult,
  replayCompiledSkill,
} from "@agentos/tools";
import { FastHostLane } from "./fast-host-lane.ts";

export interface FastLaneSkillHost extends SkillReplayHost {
  lane: FastHostLane;
}

export function createFastLaneSkillHost(input: {
  skill: CompiledSkill;
  observe: SkillReplayHost["observe"];
  execute: SkillReplayHost["execute"];
  fallbackToAgent: NonNullable<SkillReplayHost["fallbackToAgent"]>;
}): FastLaneSkillHost {
  const plan = input.skill.steps.map((step) => `${step.index}. ${step.instruction}`).join("\n");
  const lane = new FastHostLane(input.skill.name, plan);
  return {
    lane,
    observe: input.observe,
    execute: async (args, observation) => {
      const result = await input.execute(args, observation);
      lane.observe("HostComputer", args, result.observation ?? observation, !result.ok);
      return result;
    },
    fallbackToAgent: input.fallbackToAgent,
  };
}

export async function runSkillOnFastLane(
  skill: CompiledSkill,
  params: Record<string, string>,
  host: SkillReplayHost,
  policy: PolicyContext = {},
): Promise<SkillReplayResult> {
  const laneHost =
    "lane" in host
      ? host
      : createFastLaneSkillHost({
          skill,
          observe: host.observe,
          execute: host.execute,
          fallbackToAgent:
            host.fallbackToAgent ??
            (async ({ reason }) => ({
              ok: false,
              status: "drift",
              completed: 0,
              error: reason,
              fallback: true,
            })),
        });
  return replayCompiledSkill(skill, params, laneHost, policy);
}
