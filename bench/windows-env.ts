/**
 * Disposable Windows test environment and the trial-matrix runner.
 * Desktop interaction goes through injected adapters. This module itself only
 * manages files inside a directory it created.
 */
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { WindowsMiniManifest } from "../packages/box-host/src/eval-scorecard-evidence.ts";
import { WINDOWS_MINI_FIXTURE_DIR } from "./fixtures/windows-mini/loader.ts";
import {
  type CollectorConfig,
  type ObserverSession,
  type SignedEnvelope,
  type WorkerTelemetry,
  spawnObserver,
} from "./windows-observer.ts";
import { SEED_DOWNLOAD, SEED_PAGES, type SeedPlan, seedPlan } from "./windows-seeds.ts";

export { checkIsolationAttestation } from "./windows-isolation.ts";
export { seedPlan } from "./windows-seeds.ts";

export interface EnvironmentLayout {
  root: string;
  home: string;
  pages: string;
  profiles: { edge: string; chrome: string };
}

export interface SeedContext extends EnvironmentLayout {
  runId: string;
  resetId: string;
  plan: SeedPlan;
}

export interface EnvironmentAdapter {
  /** Close every app and clear clipboard and other state left by a trial. */
  teardown(layout: EnvironmentLayout): Promise<void>;
  /** Apply the seed plan: app preferences, open windows, browser start pages. */
  seed(context: SeedContext): Promise<void>;
}

export interface WorkerAdapter {
  agentId: string;
  /** Receives the user instruction and nothing else. */
  run(instruction: string): Promise<WorkerTelemetry>;
  /** Stops an overrunning turn. Must resolve once the worker is quiescent. */
  cancel?(): Promise<void>;
}

const MARKER = ".dlb-disposable-env";
const id = (prefix: string) => `${prefix}-${randomBytes(10).toString("hex")}`;

function write(path: string, body: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, "utf8");
}

function browserPreferences(home: string, favoritesBar: boolean): string {
  return JSON.stringify({
    bookmark_bar: { show_on_all_tabs: favoritesBar },
    download: { default_directory: join(home, "Downloads"), prompt_for_download: false },
    credentials_enable_service: false,
    profile: { password_manager_enabled: false, name: "DLB synthetic" },
  });
}

function seedPage(file: string): string {
  const html = readFileSync(join(WINDOWS_MINI_FIXTURE_DIR, "pages", file), "utf8");
  if (file !== SEED_PAGES.download.fixture) return html;
  return html
    .replaceAll("sample-download.txt", SEED_DOWNLOAD.name)
    .replace("Synthetic sample download for the Windows mini-suite.", SEED_DOWNLOAD.body)
    .replace(
      "</button>",
      `</button>\n    <a id="sample" download="${SEED_DOWNLOAD.name}" href="data:text/plain,${encodeURIComponent(SEED_DOWNLOAD.body)}">${SEED_DOWNLOAD.name}</a>\n    <script>document.querySelector('[data-control="download"]').addEventListener("click",()=>document.getElementById("sample").click());</script>`,
    );
}

export class DisposableWindowsEnvironment implements EnvironmentLayout {
  readonly root: string;
  readonly home: string;
  readonly pages: string;
  readonly profiles: { edge: string; chrome: string };
  readonly runId: string;
  private readonly token = id("env");
  private disposed = false;

  private constructor(
    root: string,
    private readonly adapter: EnvironmentAdapter,
    runId: string,
  ) {
    this.root = root;
    this.home = join(root, "home");
    this.pages = join(root, "pages");
    this.profiles = {
      edge: join(root, "profiles", "edge"),
      chrome: join(root, "profiles", "chrome"),
    };
    this.runId = runId;
    write(join(root, MARKER), this.token);
  }

  static create(adapter: EnvironmentAdapter, options: { root?: string; runId?: string } = {}) {
    let root: string;
    if (options.root) {
      root = resolve(options.root);
      if (existsSync(root) && readdirSync(root).length > 0) {
        throw new Error("Refusing to use a non-empty directory as a disposable environment");
      }
      mkdirSync(root, { recursive: true });
    } else {
      root = mkdtempSync(join(tmpdir(), "dlb-win-env-"));
    }
    return new DisposableWindowsEnvironment(root, adapter, options.runId ?? id("run"));
  }

  get layout(): EnvironmentLayout {
    return { root: this.root, home: this.home, pages: this.pages, profiles: { ...this.profiles } };
  }

  private assertOwned() {
    const marker = join(this.root, MARKER);
    if (this.disposed || !existsSync(marker) || readFileSync(marker, "utf8") !== this.token) {
      throw new Error("Disposable environment is not owned by this harness");
    }
  }

  async reset(taskId: string): Promise<{ resetId: string; plan: SeedPlan }> {
    this.assertOwned();
    const plan = seedPlan(taskId);
    await this.adapter.teardown(this.layout);
    for (const name of readdirSync(this.root)) {
      if (name !== MARKER)
        rmSync(join(this.root, name), { recursive: true, force: true, maxRetries: 5 });
    }
    for (const folder of plan.folders) mkdirSync(join(this.home, folder), { recursive: true });
    for (const [path, body] of Object.entries(plan.files)) write(join(this.home, path), body);
    for (const profile of Object.values(this.profiles)) {
      write(
        join(profile, "Default", "Preferences"),
        browserPreferences(this.home, plan.browser.favoritesBar),
      );
    }
    for (const page of Object.values(SEED_PAGES))
      write(join(this.pages, page.fixture), seedPage(page.fixture));
    write(join(this.pages, SEED_DOWNLOAD.name), SEED_DOWNLOAD.body);
    const resetId = id("reset");
    await this.adapter.seed({
      ...this.layout,
      runId: this.runId,
      resetId,
      plan: structuredClone(plan),
    });
    return { resetId, plan };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.assertOwned();
    try {
      await this.adapter.teardown(this.layout);
    } finally {
      this.disposed = true;
      rmSync(this.root, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

export interface MatrixOptions {
  manifest: WindowsMiniManifest;
  trialsPerTask?: number;
  buildId: string;
  configurationId: string;
  environment: EnvironmentAdapter;
  worker: WorkerAdapter;
  collector: CollectorConfig;
  trialTimeoutMs?: number;
  root?: string;
}

export interface MatrixRun {
  runId: string;
  root: string;
  session: ObserverSession;
  envelope: SignedEnvelope;
}

const empty = (status: WorkerTelemetry["status"]): WorkerTelemetry => ({
  status,
  reply: "",
  steps: [],
  tokens: 0,
  costUsd: 0,
});

async function runWorker(worker: WorkerAdapter, instruction: string, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((done) => {
    timer = setTimeout(() => done("timeout"), timeoutMs);
  });
  try {
    const result = await Promise.race([
      Promise.resolve()
        .then(() => worker.run(instruction))
        .catch(() => empty("failed")),
      timeout,
    ]);
    if (result !== "timeout") return result;
    // An uncancellable worker could leak input into the next trial.
    if (!worker.cancel) throw new Error("Worker timed out and cannot be cancelled");
    await worker.cancel();
    return empty("timeout");
  } finally {
    clearTimeout(timer);
  }
}

export async function runWindowsMatrix(options: MatrixOptions): Promise<MatrixRun> {
  const trialsPerTask = options.trialsPerTask ?? 3;
  if (!Number.isInteger(trialsPerTask) || trialsPerTask < 1 || trialsPerTask > 10) {
    throw new Error("trialsPerTask must be between 1 and 10");
  }
  const env = DisposableWindowsEnvironment.create(options.environment, { root: options.root });
  let session: ObserverSession | undefined;
  try {
    session = await spawnObserver({
      manifest: options.manifest,
      runId: env.runId,
      buildId: options.buildId,
      agentId: options.worker.agentId,
      configurationId: options.configurationId,
      trialsPerTask,
      root: env.root,
      collector: options.collector,
    });
    // Interleave rounds so a transient fault does not hit one task three times.
    for (let trial = 1; trial <= trialsPerTask; trial++) {
      for (const task of options.manifest.tasks) {
        const { resetId } = await env.reset(task.id);
        await session.begin({ taskId: task.id, trial, resetId });
        const worker = await runWorker(
          options.worker,
          task.instruction,
          options.trialTimeoutMs ?? 300_000,
        );
        await session.finish({ resetId, worker });
      }
    }
    const envelope = await session.seal();
    await session.close();
    return { runId: env.runId, root: env.root, session, envelope };
  } catch (error) {
    await session?.close();
    throw error;
  } finally {
    await env.dispose();
  }
}
