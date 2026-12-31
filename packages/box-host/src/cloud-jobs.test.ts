import { describe, expect, test } from "bun:test";
import { CloudJobService } from "./cloud-jobs.ts";

describe("cloud jobs", () => {
  test("a detached client still receives the same result", () => {
    const jobs = new CloudJobService();
    jobs.submit({ taskId: "cloud-1", accountId: "acct", prompt: "summarize", budget: 8 });
    jobs.detach("cloud-1", "acct");
    let job = jobs.get("cloud-1", "acct");
    while (job.state !== "completed") job = jobs.tick("cloud-1", "acct");
    expect(job.clientAttached).toBe(false);
    expect(job.result).toBe("completed:cloud-1");
  });

  test("cancel persists and another account cannot read the job", () => {
    const jobs = new CloudJobService();
    jobs.submit({ taskId: "cloud-2", accountId: "acct", prompt: "work", budget: 8 });
    expect(jobs.cancel("cloud-2", "acct").state).toBe("cancelled");
    expect(() => jobs.get("cloud-2", "other")).toThrow(/not found/);
  });
});
