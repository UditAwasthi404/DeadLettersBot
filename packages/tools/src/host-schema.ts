/** Model-facing schema for HostComputer. Runtime checks live in host-computer.ts. */

import { z } from "zod";
import { CONFIRM_CATEGORIES, HOST_ACTIONS, HOST_BATCH_LIMIT } from "./host-computer.ts";

export {
  HOST_COMPUTER_DESCRIPTION,
  HOST_COMPUTER_NUDGE,
  HOST_COMPUTER_OFF,
  HOST_COMPUTER_RULES,
  HOST_CONTROL_FRESH_MS,
  HOST_IDLE_RESUME_MS,
  HOST_PAUSE_RETRY,
  HOST_PAUSE_RETRY_LIMIT,
  HOST_TAKEOVER_GRACE_MS,
  KILL_SHORTCUT,
  classifyHostControl,
  describeHostAction,
  filterCatalogForHostMaster,
  hostControlRedisValue,
  hostControlRefusal,
  hostPauseFollowup,
  hostRoutingParagraph,
  isVmDesktopSubstitute,
  nextMasterFlags,
  parseHostControlReport,
  resolveHostSurface,
  routeComputerSurface,
} from "./host-computer.ts";
export type { HostBlocker, HostControlReport, HostHelperState } from "./host-computer.ts";

const hostFields = {
  x: z.number().optional(),
  y: z.number().optional(),
  toX: z.number().optional(),
  toY: z.number().optional(),
  display: z.number().int().min(0).max(8).optional(),
  text: z.string().max(4000).optional(),
  key: z.string().max(40).optional(),
  direction: z.enum(["up", "down", "left", "right"]).optional(),
  delta: z.number().min(1).max(2000).optional(),
  windowId: z.string().max(120).optional(),
  target: z.string().max(300).optional(),
  element: z
    .string()
    .max(200)
    .optional()
    .describe(
      'Visible name of the control to click or type into, e.g. "Start Recording". Found with UI Automation; preferred over x,y.',
    ),
  query: z.string().max(200).optional(),
  mark: z
    .number()
    .int()
    .min(1)
    .max(120)
    .optional()
    .describe(
      'Numbered mark drawn on the latest screenshot. Pair with element:"<label>" for named marks (or omit element for unnamed icon marks). Preferred over guessed x,y.',
    ),
  command: z.string().max(4000).optional(),
  submit: z.boolean().optional(),
  again: z
    .boolean()
    .optional()
    .describe(
      "Click the same spot again on purpose. Never use it on a toggle such as Start/Stop Recording or Play/Pause.",
    ),
  ms: z.number().int().min(100).max(30000).optional(),
  intent: z.enum(CONFIRM_CATEGORIES).optional(),
  sensitive: z.boolean().optional(),
  button: z.enum(["left", "right"]).optional(),
  expectWindow: z.string().max(200).optional(),
  expectElement: z.string().max(200).optional(),
  expectDigest: z.string().max(32).optional(),
};

export const HOST_COMPUTER_STEP = z.object({
  action: z.enum(HOST_ACTIONS),
  ...hostFields,
});

export const HOST_COMPUTER_PARAMETERS = z.object({
  action: z.enum([...HOST_ACTIONS, "batch"]).optional(),
  actions: z.array(HOST_COMPUTER_STEP).max(HOST_BATCH_LIMIT).optional(),
  ...hostFields,
});
