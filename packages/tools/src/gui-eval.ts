/**
 * Live host/VM GUI eval task definitions with intermediate subgoal scoring.
 * Offline CI keeps using mock fixtures; live runs are opt-in via env/flag.
 */

export interface GuiEvalSubgoal {
  id: string;
  description: string;
  /** Substrings that must appear in the observation for this subgoal to score. */
  expect: string[];
}

export interface GuiEvalTask {
  id: string;
  surface: "host" | "vm";
  prompt: string;
  subgoals: GuiEvalSubgoal[];
  finalExpect: string[];
}

export const GUI_EVAL_TASKS: readonly GuiEvalTask[] = [
  {
    id: "vm-open-example",
    surface: "vm",
    prompt: "Open https://example.com and confirm the heading is visible.",
    subgoals: [
      { id: "navigated", description: "Landed on example.com", expect: ["example.com"] },
      { id: "heading", description: "Saw the Example Domain heading", expect: ["Example Domain"] },
    ],
    finalExpect: ["Example Domain"],
  },
  {
    id: "host-notepad-type",
    surface: "host",
    prompt: "Open Notepad, type hello, and confirm the text is on screen.",
    subgoals: [
      { id: "notepad", description: "Notepad is the front window", expect: ["Notepad"] },
      { id: "typed", description: "The typed text is visible", expect: ["hello"] },
    ],
    finalExpect: ["hello"],
  },
];

export function liveGuiEvalEnabled(
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv,
): boolean {
  if (env.AGENTOS_LIVE_GUI_EVAL === "1") return true;
  return argv.includes("--live-gui-eval");
}

export function scoreGuiSubgoals(
  task: GuiEvalTask,
  observation: string,
): { passed: number; total: number; score: number; missed: string[] } {
  const haystack = observation.toLowerCase();
  const missed: string[] = [];
  let passed = 0;
  for (const goal of task.subgoals) {
    const ok = goal.expect.every((needle) => haystack.includes(needle.toLowerCase()));
    if (ok) passed += 1;
    else missed.push(goal.id);
  }
  const total = task.subgoals.length;
  return { passed, total, score: total > 0 ? passed / total : 0, missed };
}

export function scoreGuiFinal(task: GuiEvalTask, observation: string): boolean {
  const haystack = observation.toLowerCase();
  return task.finalExpect.every((needle) => haystack.includes(needle.toLowerCase()));
}

export async function runLiveGuiEvalSuite(input: {
  observe: (task: GuiEvalTask) => Promise<string>;
  tasks?: readonly GuiEvalTask[];
}): Promise<{
  enabled: true;
  tasks: Array<{
    taskId: string;
    subgoalScore: number;
    passed: boolean;
    missed: string[];
  }>;
}> {
  const tasks = input.tasks ?? GUI_EVAL_TASKS;
  const rows = [];
  for (const task of tasks) {
    const observation = await input.observe(task);
    const sub = scoreGuiSubgoals(task, observation);
    rows.push({
      taskId: task.id,
      subgoalScore: sub.score,
      passed: scoreGuiFinal(task, observation),
      missed: sub.missed,
    });
  }
  return { enabled: true, tasks: rows };
}
