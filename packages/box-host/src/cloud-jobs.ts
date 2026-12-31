/**
 * Cloud-only jobs continue after the submitting client disconnects.
 * Cancel persists. Results stay retrievable by task id.
 */
export type CloudJobState = "queued" | "running" | "completed" | "cancelled" | "failed";

export interface CloudJob {
  taskId: string;
  accountId: string;
  prompt: string;
  state: CloudJobState;
  progress: number;
  result: string | null;
  clientAttached: boolean;
  remainingBudget: number;
}

export class CloudJobService {
  private readonly jobs = new Map<string, CloudJob>();

  submit(input: { taskId: string; accountId: string; prompt: string; budget: number }): CloudJob {
    const job: CloudJob = {
      taskId: input.taskId,
      accountId: input.accountId,
      prompt: input.prompt.slice(0, 4000),
      state: "queued",
      progress: 0,
      result: null,
      clientAttached: true,
      remainingBudget: input.budget,
    };
    this.jobs.set(job.taskId, job);
    return { ...job };
  }

  detach(taskId: string, accountId: string): CloudJob {
    const job = this.require(taskId, accountId);
    job.clientAttached = false;
    return { ...job };
  }

  tick(taskId: string, accountId: string): CloudJob {
    const job = this.require(taskId, accountId);
    if (job.state === "cancelled" || job.state === "completed" || job.state === "failed") return { ...job };
    job.state = "running";
    job.progress = Math.min(100, job.progress + 25);
    job.remainingBudget = Math.max(0, job.remainingBudget - 1);
    if (job.progress >= 100) {
      job.state = "completed";
      job.result = `completed:${job.taskId}`;
    }
    return { ...job };
  }

  cancel(taskId: string, accountId: string): CloudJob {
    const job = this.require(taskId, accountId);
    if (job.state !== "completed") {
      job.state = "cancelled";
      job.result = null;
    }
    return { ...job };
  }

  get(taskId: string, accountId: string): CloudJob {
    return { ...this.require(taskId, accountId) };
  }

  private require(taskId: string, accountId: string): CloudJob {
    const job = this.jobs.get(taskId);
    if (!job || job.accountId !== accountId) throw new Error("job not found");
    return job;
  }
}

export const cloudJobs = new CloudJobService();
