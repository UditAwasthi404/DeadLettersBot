import { describe, expect, test } from "bun:test";
import { WEBVOYAGER_TASKS, judgeWebVoyagerTask } from "./webvoyager-bench.ts";

describe("webvoyager scaffold", () => {
  test("lists 30 tasks and parses a judge reply without calling a model", async () => {
    expect(WEBVOYAGER_TASKS).toHaveLength(30);
    expect(new Set(WEBVOYAGER_TASKS.map((task) => task.id)).size).toBe(30);
    const task = WEBVOYAGER_TASKS[0];
    if (!task) throw new Error("missing task");
    const verdict = await judgeWebVoyagerTask(
      task,
      { finalUrl: task.startUrl, answer: "Example", observations: "heading" },
      async () => "YES The page shows the expected text.",
    );
    expect(verdict.success).toBe(true);
    expect(verdict.id).toBe(task.id);
  });
});
