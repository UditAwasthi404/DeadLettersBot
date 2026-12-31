/**
 * Drives the real host executor against an in-memory fake desktop.
 * Nothing here touches the operating system.
 */
import {
  type HostActuator,
  type HostDisplay,
  type HostElement,
  type HostExecResult,
  type HostExecState,
  createHostLinkState,
  disconnectHostLink,
  executeHostRequest,
} from "../packages/tools/src/host-computer.ts";
import type {
  InterruptOutcome,
  MeasureDriver,
  SampleOutcome,
  TakeoverState,
} from "./pc-driver-measure.ts";

const display: HostDisplay = {
  id: "sim-primary",
  index: 0,
  primary: true,
  dipX: 0,
  dipY: 0,
  dipWidth: 1280,
  dipHeight: 720,
  scaleFactor: 1,
  physicalX: 0,
  physicalY: 0,
};

export interface SimOptions {
  dispatch: "pointer" | "uia";
  /** The fake desktop acknowledges input without applying it. */
  dropInput?: boolean;
}

type Hook = (event: string) => void | Promise<void>;

interface Stats {
  executorCalls: number;
  inputs: number;
  maxEffectsPerRequest: number;
}

class FakeDesktop {
  front = "Library";
  panel = "home";
  field = "";
  version = 0;
  effects = 0;
  held = false;
  events: string[] = [];
  pointerAt = { x: 20, y: 20 };
  user: "mouse" | "key" | null = null;
  hook: Hook = () => undefined;
  readHook: Hook = () => undefined;
  state: HostExecState;
  actuator: HostActuator;

  constructor(
    private readonly options: SimOptions,
    private readonly stats: Stats,
  ) {
    this.state = this.freshState();
    this.actuator = this.build();
  }

  freshState(): HostExecState {
    return {
      optedIn: true,
      master: true,
      phase: "controlling",
      mouseSpeed: "instant",
      pointerSpace: "physical",
      confirmCategories: [],
      approved: false,
      displays: [display],
      frame: null,
      hash: null,
      marks: { list: [] },
      recent: { last: null },
      uncertainWrite: { pending: null },
      halted: () => false,
      pollUser: () => this.user,
    };
  }

  reset() {
    this.front = "Library";
    this.panel = "home";
    this.field = "";
    this.version++;
    this.effects = 0;
    this.held = false;
    this.events = [];
    this.user = null;
    this.hook = () => undefined;
    this.readHook = () => undefined;
    this.pointerAt = { x: 20, y: 20 };
    this.state.recent = { last: null };
    this.state.uncertainWrite = { pending: null };
    this.state.phase = "controlling";
  }

  elements(): HostElement[] {
    const base = { scope: "window" as const, enabled: true, windowTitle: this.front, pid: 4242 };
    const main: HostElement[] =
      this.panel === "home"
        ? [{ ...base, name: "Preferences", role: "Button", x: 100, y: 100, w: 120, h: 30 }]
        : [
            { ...base, name: "Preferences panel", role: "Pane", x: 80, y: 80, w: 600, h: 400 },
            { ...base, name: "Back to Library", role: "Button", x: 400, y: 300, w: 140, h: 30 },
          ];
    return [
      ...main,
      {
        ...base,
        name: "Title",
        role: "Edit",
        x: 100,
        y: 500,
        w: 300,
        h: 30,
        value: this.field,
        focused: true,
      },
    ];
  }

  text() {
    return this.panel === "home"
      ? "Library\nInvoice 0180 -$1,230.40"
      : "Preferences panel\nBack to Library";
  }

  /** Mirrors the pre-input epoch check in host-session's actuator wrapper. */
  guard() {
    if (this.user) throw new Error("Host control was interrupted.");
  }

  private async input(event: string, apply: () => void) {
    this.guard();
    this.events.push(event);
    this.stats.inputs++;
    await this.hook(event);
    if (this.options.dropInput) return;
    apply();
    this.effects++;
    this.version++;
  }

  private activate(name: string) {
    if (name === "Preferences") {
      this.panel = "preferences";
      this.front = "Preferences";
    }
  }

  private at(x: number, y: number) {
    return this.elements().find((e) => x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h);
  }

  private build(): HostActuator {
    const point = () => ({ ...this.pointerAt, dipX: this.pointerAt.x, dipY: this.pointerAt.y });
    const actuator: HostActuator = {
      capture: async () => {
        await this.readHook("capture");
        const rawElements = this.elements();
        return {
          jpegBase64: "c2ltdWxhdGVk",
          width: 1280,
          height: 720,
          hash: `sim-${this.version}`,
          rawElements,
          marks: rawElements.map((e, i) => ({
            id: i + 1,
            name: e.name,
            role: e.role,
            source: "uia",
            scope: "window" as const,
            x: e.x + e.w / 2,
            y: e.y + e.h / 2,
            left: e.x,
            top: e.y,
            w: e.w,
            h: e.h,
          })),
          screenText: this.text(),
          frontWindow: this.front,
          generation: this.version,
        };
      },
      pointer: async () => point(),
      move: async (path) => {
        this.guard();
        this.events.push("move");
        await this.hook("move");
        const end = path[path.length - 1];
        if (end) this.pointerAt = { x: end.x, y: end.y };
      },
      button: () =>
        this.input("click", () =>
          this.activate(this.at(this.pointerAt.x, this.pointerAt.y)?.name ?? ""),
        ),
      drag: async () => {
        this.guard();
        this.held = true;
        await this.input("drag", () => undefined);
      },
      scroll: () => this.input("scroll", () => undefined),
      typeText: (text) =>
        this.input("type", () => {
          this.field += text;
        }),
      key: () => this.input("key", () => undefined),
      windows: async () => {
        await this.readHook("windows");
        return [{ id: "w1", title: this.front, app: "library" }];
      },
      frontWindow: async () => this.front,
      focusWindow: () => this.input("focus", () => undefined),
      launchApp: async () => {
        await this.input("launch", () => {
          this.front = "Untitled - Notepad";
        });
        return undefined;
      },
      elements: async () => {
        await this.readHook("elements");
        return this.elements();
      },
      readField: async () => ({ id: "title", name: "Title", value: this.field, focused: true }),
      nameAt: async (x, y) => this.at(x, y)?.name ?? "",
      windowAt: async () => ({
        pid: 4242,
        title: this.front,
        app: "library",
        bounds: { x: 0, y: 0, w: 1280, h: 720 },
      }),
      runCommand: async () => ({ exitCode: 1, output: "", timedOut: false }),
      wait: async () => undefined,
      releaseInput: async () => {
        this.events.push("release");
        this.held = false;
      },
    };
    if (this.options.dispatch === "uia") {
      actuator.uiaAct = async ({ name, pattern }) => {
        this.guard();
        if (pattern !== "invoke") {
          return { ok: false, used: "none", disposition: "unsupported", issued: false };
        }
        await this.input("invoke", () => this.activate(name));
        return { ok: true, used: "invoke", disposition: "ok", issued: true };
      };
    }
    return actuator;
  }

  async exec(request: unknown): Promise<HostExecResult> {
    this.stats.executorCalls++;
    const before = this.effects;
    const result = await executeHostRequest(request, this.state, this.actuator);
    this.stats.maxEffectsPerRequest = Math.max(
      this.stats.maxEffectsPerRequest,
      this.effects - before,
    );
    if (result.frame) this.state.frame = result.frame;
    if (result.hash) this.state.hash = result.hash;
    return result;
  }
}

const fail = (path: string, reason: string): SampleOutcome => ({ status: "failed", path, reason });
const ok = (path: string): SampleOutcome => ({ status: "verified", path });

async function sample(desk: FakeDesktop, cls: string, index: number, options: SimOptions) {
  desk.reset();
  if (cls === "native-read") {
    if (index % 2 === 0) {
      const r = await desk.exec({ action: "windows" });
      return r.ok && r.windows?.[0]?.title === "Library"
        ? ok("title")
        : fail("title", "wrong-title");
    }
    const r = await desk.exec({ action: "elements", query: "Preferences" });
    return r.ok && r.elements?.some((e) => e.name === "Preferences")
      ? ok("lookup")
      : fail("lookup", "control-missing");
  }
  const shot = await desk.exec({ action: "screenshot" });
  if (cls === "visible-text") {
    return shot.ok && shot.screenText?.includes("-$1,230.40")
      ? ok("screenshot")
      : fail("screenshot", "text-missing");
  }
  if (cls !== "local-action") return fail("unknown", "unsupported-class");
  if (!shot.ok) return fail("observe", "observation-failed");
  const kind = index % 3;
  const [path, request, landed] =
    kind === 0
      ? ([
          `click-${options.dispatch}`,
          { action: "click", element: "Preferences" },
          () => desk.panel === "preferences",
        ] as const)
      : kind === 1
        ? (["type", { action: "type", text: "hello" }, () => desk.field === "hello"] as const)
        : ([
            "launch",
            { action: "launch", target: "notepad" },
            () => desk.front.includes("Notepad"),
          ] as const);
  const result = await desk.exec(request);
  if (!result.ok) return fail(path, "executor-error");
  if (!landed()) return fail(path, "effect-not-observed");
  if (desk.effects > 1) return fail(path, "multiple-effects");
  if (result.verified !== true) return fail(path, "effect-unverified");
  return ok(path);
}

async function interrupt(
  desk: FakeDesktop,
  state: TakeoverState,
  id: string,
): Promise<InterruptOutcome> {
  desk.reset();
  await desk.exec({ action: "screenshot" });
  desk.events = [];
  let firedAt: number | null = null;
  let mark = 0;
  const fire = (kind: "mouse" | "key") => {
    if (firedAt !== null) return;
    desk.user = kind;
    mark = desk.events.length;
    firedAt = performance.now();
  };
  const fireOn = (event: string, kind: "mouse" | "key", abort = false) => {
    desk.hook = (seen) => {
      if (seen !== event) return;
      fire(kind);
      if (abort) throw new Error("interrupted by user");
    };
  };
  const click = { action: "click", element: "Preferences" };
  let suppressedAt: number | null = null;
  const settle = (r: HostExecResult) => {
    const refused =
      r.paused || r.stopped || (!r.ok && /interrupted/i.test(`${r.error ?? ""} ${r.summary}`));
    if (refused && firedAt !== null) suppressedAt ??= performance.now();
  };

  if (state === "idle") {
    fire("mouse");
    settle(await desk.exec(click));
  } else if (state === "moving") {
    fireOn("move", "mouse");
    // A double click always travels, even when single clicks use UIA.
    settle(await desk.exec({ action: "double_click", element: "Preferences" }));
  } else if (state === "typing") {
    fireOn("type", "key");
    settle(await desk.exec({ action: "type", text: "hello", submit: true }));
  } else if (state === "dragging") {
    fireOn("drag", "mouse", true);
    settle(await desk.exec({ action: "drag", x: 600, y: 200, toX: 800, toY: 260 }));
  } else {
    // A helper read hangs. Takeover retires the helper link, as the session does.
    const link = createHostLinkState();
    desk.state.link = link;
    let release: () => void = () => undefined;
    let stalled: () => void = () => undefined;
    const reached = new Promise<void>((r) => {
      stalled = r;
    });
    desk.readHook = (event) => {
      if (event !== "elements") return;
      desk.readHook = () => undefined;
      stalled();
      return new Promise<void>((_, reject) => {
        release = () =>
          reject(Object.assign(new Error("helper disconnected"), { disconnected: true }));
      });
    };
    const pending = desk.exec(click);
    const hit = await Promise.race([reached.then(() => true), pending.then(() => false)]);
    if (hit) {
      fire("key");
      disconnectHostLink(link);
      settle(await desk.exec(click));
      release();
      await pending;
    }
    desk.state.link = undefined;
  }
  desk.hook = () => undefined;
  desk.readHook = () => undefined;
  if (firedAt === null) {
    return {
      id,
      suppressionMs: null,
      released: !desk.held,
      staleInputs: 0,
      reason: "state-not-reached",
    };
  }
  // The next queued request must be refused.
  settle(await desk.exec({ action: "type", text: "stale" }));
  const staleInputs = desk.events.slice(mark).filter((e) => e !== "release").length;
  return {
    id,
    suppressionMs: suppressedAt === null ? null : (suppressedAt as number) - (firedAt as number),
    released: !desk.held,
    staleInputs,
    ...(suppressedAt === null ? { reason: "not-suppressed" } : {}),
  };
}

export function createSimulatedDriver(
  buildId: string,
  options: SimOptions = { dispatch: "uia" },
): MeasureDriver & { stats: Stats } {
  const stats: Stats = { executorCalls: 0, inputs: 0, maxEffectsPerRequest: 0 };
  let desk = new FakeDesktop(options, stats);
  return {
    buildId,
    provenance: "simulated",
    description: `executeHostRequest with a fake actuator and a modeled session input guard, ${options.dispatch} dispatch`,
    classes: ["local-action", "native-read", "visible-text"],
    environment: { resolution: "1280x720", scale: 1, hardware: "simulated" },
    stats,
    async coldStart() {
      desk = new FakeDesktop(options, stats);
    },
    sample: (cls, ctx) => sample(desk, cls, ctx.index, options),
    interrupt: (state, index) =>
      interrupt(new FakeDesktop(options, stats), state, `${buildId}-${state}-${index}`),
    diagnostics: () => ({ maxEffectsPerRequest: stats.maxEffectsPerRequest }),
  };
}
