/**
 * Replay a compiled skill on the fast host lane.
 * Each step is bound to the current screen and verified before the next one runs.
 */

import type { PolicyContext } from "@agentos/tools";
import type { CompiledSkill, SkillReplayHost } from "@agentos/tools";
import type { TurnDestination } from "./decision-shadow.ts";
import { FastHostLane } from "./fast-host-lane.ts";
import type { HostCorrectionConstraints } from "./host-corrections.ts";
import {
  type VerifiedSkillHost,
  type VerifiedSkillResult,
  replayVerifiedSkill,
} from "./skill-replay-guard.ts";

export interface FastLaneSkillHost extends VerifiedSkillHost {
  lane: FastHostLane;
}

export function createFastLaneSkillHost(input: {
  skill: CompiledSkill;
  observe: SkillReplayHost["observe"];
  execute: VerifiedSkillHost["execute"];
  fallbackToAgent?: SkillReplayHost["fallbackToAgent"];
  revision?: VerifiedSkillHost["revision"];
  interruption?: VerifiedSkillHost["interruption"];
}): FastLaneSkillHost {
  const plan = input.skill.steps.map((step) => `${step.index}. ${step.instruction}`).join("\n");
  const lane = new FastHostLane(input.skill.name, plan);
  return {
    lane,
    observe: input.observe,
    execute: async (args, observation, binding) => {
      const result = await input.execute(args, observation, binding);
      lane.observe("HostComputer", args, result.observation ?? observation, !result.ok);
      return result;
    },
    ...(input.fallbackToAgent ? { fallbackToAgent: input.fallbackToAgent } : {}),
    ...(input.revision ? { revision: input.revision } : {}),
    ...(input.interruption ? { interruption: input.interruption } : {}),
  };
}

export async function runSkillOnFastLane(
  skill: CompiledSkill,
  params: Record<string, string>,
  host: VerifiedSkillHost,
  policy: PolicyContext = {},
  options: { destination?: TurnDestination; revision?: number; corrections?: HostCorrectionConstraints } = {},
): Promise<VerifiedSkillResult> {
  const laneHost =
    "lane" in host
      ? host
      : createFastLaneSkillHost({
          skill,
          observe: host.observe.bind(host),
          execute: host.execute.bind(host),
          fallbackToAgent: host.fallbackToAgent?.bind(host),
          revision: host.revision?.bind(host),
          interruption: host.interruption?.bind(host),
        });
  return replayVerifiedSkill(skill, params, laneHost, { policy, ...options });
}
