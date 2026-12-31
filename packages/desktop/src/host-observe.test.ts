import { describe, expect, test } from "bun:test";
import { parseObservation } from "../../shared/src/types/decision-api.ts";
import {
  parseHostCapabilities,
  parseHostEvidenceRequest,
  parseHostIdentity,
  parseHostRevalidation,
  parseHostSources,
  parseHostTelemetry,
} from "../../shared/src/types/host-envelope.ts";
import { hostResultPayload } from "../../box-host/src/host-evidence.ts";
import { parseInvoiceBlocks } from "../../box-host/src/invoice-workflow.ts";
import { QuickHost } from "../../box-host/src/quick-host.ts";
import {
  type HostActuator,
  type HostExecState,
  type HostObservedView,
  executeHostRequest,
} from "./host-computer.ts";
import type {
  HostDisplay,
  HostDocumentCell,
  HostElement,
  HostEvidenceNeed,
  HostFrontIdentity,
  HostRect,
} from "./host-computer.ts";
import type { HostOcrLine, PerceptionStatus } from "./host-driver.ts";
import type { ScreenArea } from "./host-marks.ts";
import {
  type HostObserveDriver,
  type HostReadingApi,
  createHostObserver,
  createHostTelemetry,
  bindHostRegion,
  hostCapabilitiesFor,
  hostEnrichmentNeeds,
  hostEvidenceFromRequest,
  type HostObservedShot,
  hostObservationPayload,
  hostObservedView,
  hostTextContinuationOf,
} from "./host-observe.ts";
import type { HostReadBlock, HostReading, HostReadingInput, HostTextCell } from "./host-reading.ts";

const DEFER = { AGENTOS_HOST_DEFER_ENCODE: "1" };
const REGION = { AGENTOS_HOST_REGION_CAPTURE: "1" };

function need(purpose: HostEvidenceNeed["purpose"], extra: Partial<HostEvidenceNeed> = {}): HostEvidenceNeed {
  return { purpose, required: [], attachment: false, ...extra };
}

function el(name: string, patch: Partial<HostElement> = {}): HostElement {
  return { name, role: "Button", scope: "window", x: 100, y: 100, w: 120, h: 30, enabled: true, ...patch };
}

function body(count = 4, prefix = "Paragraph"): HostDocumentCell[] {
  return Array.from({ length: count }, (_, i) => ({
    text: `${prefix} ${i} of the report`,
    role: "Text",
    x: 100,
    y: 200 + i * 30,
    w: 300,
    h: 20,
  }));
}

const hits = (a: ScreenArea, b: ScreenArea) =>
  a.left < b.left + b.w && a.top < b.top + b.h && a.left + a.w > b.left && a.top + a.h > b.top;

function page(blocks: readonly HostReadBlock[], from: number, limit = 3600) {
  let text = "";
  let i = from;
  for (; i < blocks.length; i++) {
    const next = blocks[i]?.text ?? "";
    if (text && text.length + 1 + next.length > limit) break;
    text += (text ? "\n" : "") + next;
  }
  return { text, token: i < blocks.length ? `p.${i}` : undefined };
}

const fakeReading: HostReadingApi = {
  merge(input: HostReadingInput): HostReading {
    const usable = (s?: { cells: readonly HostTextCell[]; status: string }) =>
      s && (s.status === "complete" || s.status === "truncated")
        ? s.cells.filter((c) => !(input.masks ?? []).some((m) => hits(c, m)))
        : [];
    const native = [...usable(input.dom), ...usable(input.uia)];
    const cells = [...native];
    const conflicts: HostReading["conflicts"] = [];
    for (const c of usable(input.ocr)) {
      const other = native.find((n) => hits(n, c));
      if (!other) cells.push(c);
      else if (other.text !== c.text && /\d/.test(other.text)) {
        conflicts.push({ area: { left: c.left, top: c.top, w: c.w, h: c.h }, primary: other, other: c, kind: "amount" });
      }
    }
    cells.sort((a, b) => a.top - b.top || a.left - b.left);
    const blocks = cells.map((c, i) => ({
      id: `b${i}`,
      text: c.text,
      source: c.source,
      bounds: { left: c.left, top: c.top, w: c.w, h: c.h },
      readingOrder: i,
      row: i,
      column: 0,
    }));
    const first = page(blocks, 0, input.limit);
    const partial = Boolean(first.token) || conflicts.length > 0 || cells.some((c) => c.clipped);
    return {
      blocks,
      text: first.text,
      coverage: partial ? "partially_read" : "visible",
      ...(partial ? { detail: conflicts.length ? "conflict" : "paged" } : {}),
      ...(first.token ? { continuation: first.token } : {}),
      conflicts,
    };
  },
  needsOcr(input) {
    if (input.dom?.status === "complete" && input.dom.cells.length) return Boolean(input.dom.uncovered?.length);
    return !(input.uia?.status === "complete" && input.uia.cells.some((c) => c.role === "Text"));
  },
  async reconcile(input, reread) {
    const first = fakeReading.merge(input);
    const conflict = first.conflicts[0];
    if (!conflict) return first;
    const again = await reread(conflict.area);
    if (again?.some((c) => c.text === conflict.primary.text)) {
      return fakeReading.merge({ ...input, ocr: { cells: again, status: "complete" } });
    }
    return first;
  },
  next(blocks, token, limit) {
    const m = /^p\.(\d+)$/.exec(token);
    if (!m) return null;
    const out = page(blocks, Number(m[1]), limit);
    return {
      text: out.text,
      truncated: Boolean(out.token),
      continuation: out.token ? { block: Number(out.token.slice(2)) } : null,
      ...(out.token ? { token: out.token } : {}),
    };
  },
};

function world(env: Record<string, string> = DEFER, displayPatch: Partial<HostDisplay> = {}, real = false) {
  const display: HostDisplay = {
    id: "1",
    index: 0,
    primary: true,
    dipX: 0,
    dipY: 0,
    dipWidth: 1280,
    dipHeight: 720,
    scaleFactor: 1,
    physicalX: 0,
    physicalY: 0,
    ...displayPatch,
  };
  const counts = { grabs: 0, uia: 0, text: 0, ocr: 0, rereads: 0, iconWaits: 0, encodes: 0, thumbs: 0, bytes: 0, geometry: 0 };
  const w = {
    display,
    displays: [display],
    counts,
    grabbed: [] as HostRect[],
    identity: { title: "Notes", token: "win-1", app: "notes" } as HostFrontIdentity,
    elements: [el("Save"), el("Open", { x: 300 })],
    masks: [] as HostElement[],
    uiaStatus: "complete" as PerceptionStatus,
    maskStatus: "complete" as PerceptionStatus,
    cells: body(),
    textStatus: "complete" as PerceptionStatus,
    /** OCR lines in desktop physical pixels. */
    ocr: [{ text: "Hello world", x: 600, y: 400, w: 120, h: 20 }] as HostOcrLine[],
    reread: null as HostOcrLine[] | null,
    panes: [{ id: "pane-1", name: "List", role: "List", x: 400, y: 200, w: 500, h: 300 }],
    pixel: 90,
    overlays: [] as ScreenArea[],
    ctx: { runId: "run-1", revision: 1 as number | undefined, epoch: 3 },
    clock: 0,
    onRead: null as null | (() => void),
    encoded: [] as Array<{ pixels: Buffer; width: number; height: number }>,
    budgets: [] as Array<number | null>,
    preview: false,
    failCrop: false,
  };
  let last: HostRect = { x: 0, y: 0, w: 0, h: 0 };
  const frameLines = (lines: HostOcrLine[]) =>
    lines
      .filter((l) => l.x >= last.x && l.y >= last.y && l.x < last.x + last.w && l.y < last.y + last.h)
      .map((l) => ({ ...l, x: l.x - last.x, y: l.y - last.y }));
  const driver: HostObserveDriver = {
    frontIdentity: async () => ({ ...w.identity }),
    frontWindow: async () => w.identity.title,
    elements: async () => {
      counts.uia++;
      return w.elements;
    },
    perceive: async (path) => {
      counts.uia++;
      if (path) counts.ocr++;
      w.clock += 10;
      const lines = path ? frameLines(w.ocr) : [];
      const out = {
        elements: w.elements,
        maskElements: w.masks,
        lines,
        front: w.identity.title,
        identity: { ...w.identity },
        timings: { uiaMs: 6, ...(path ? { ocrMs: 8 } : {}) },
        uiaStatus: w.uiaStatus,
        ocrStatus: (lines.length ? "complete" : "empty") as PerceptionStatus,
        maskStatus: w.maskStatus,
      };
      w.onRead?.();
      return out;
    },
    ocr: async () => {
      counts.ocr++;
      return frameLines(w.ocr);
    },
    ocrRegion: async () => {
      counts.rereads++;
      return { lines: frameLines(w.reread ?? w.ocr), status: "complete" };
    },
    visibleText: async () => {
      counts.text++;
      return { cells: w.cells, status: w.textStatus };
    },
    scrollPanes: async () => w.panes,
    readPane: async () => w.cells,
    windowsAt: async (points) => {
      counts.geometry++;
      return points.map(() => ({
        pid: 1,
        title: w.identity.title,
        app: "notes",
        token: w.identity.token,
        bounds: { x: display.physicalX, y: display.physicalY, w: 1280, h: 720 },
      }));
    },
    setReadBudget: (ms) => {
      w.budgets.push(ms);
    },
  };
  let generation = 0;
  const observer = createHostObserver({
    driver,
    env,
    machineId: "pc-1",
    context: () => ({ ...w.ctx }),
    displays: () => w.displays,
    nextGeneration: () => ++generation,
    now: () => w.clock,
    ...(real ? {} : { reading: fakeReading }),
    preview: () => w.preview,
    grab: async (rect) => {
      if (w.failCrop && rect.w < 1280) throw new Error("region capture is unavailable");
      counts.grabs++;
      w.grabbed.push(rect);
      last = rect;
      w.clock += 5;
      const pixels = Buffer.alloc(rect.w * rect.h * 4, w.pixel);
      return { pixels, width: rect.w, height: rect.h, ocrPath: "@frame", native: true };
    },
    codec: {
      resize: (_pixels, _from, to) => Buffer.alloc(to.width * to.height * 4, w.pixel),
      encode: (pixels, width, height) => {
        counts.encodes++;
        counts.bytes += 100;
        w.encoded.push({ pixels: Buffer.from(pixels), width, height });
        return Buffer.alloc(100, 1);
      },
      thumbnail: () => {
        counts.thumbs++;
        return Buffer.alloc(10, 1);
      },
    },
    icons: () => async () => {
      counts.iconWaits++;
      return [];
    },
    overlays: () => w.overlays,
  });
  const reset = () => {
    for (const key of Object.keys(counts) as Array<keyof typeof counts>) counts[key] = 0;
    w.grabbed = [];
  };
  const observe = async (evidence?: HostEvidenceNeed | null, extra: Record<string, unknown> = {}) => {
    const telemetry = createHostTelemetry(() => w.clock);
    observer.begin({ evidence: evidence ?? null, telemetry, ...extra });
    try {
      const shot = await observer.observe(w.displays[0] as HostDisplay);
      return { shot, telemetry: telemetry.finish() };
    } finally {
      observer.end();
    }
  };
  const revalidate = async (id: string, extra: Record<string, unknown> = {}, displayIndex?: number) => {
    observer.begin({ evidence: need("effect_check", { revalidate: id }), telemetry: createHostTelemetry(), ...extra });
    try {
      return await observer.revalidate(id, displayIndex);
    } finally {
      observer.end();
    }
  };
  return { w, driver, observer, observe, revalidate, reset };
}

function browser(state: { doc: string | null; cells?: HostDocumentCell[]; uncovered?: HostRect[]; masked?: HostRect[]; sensitive?: boolean; bound?: Array<string | null> }) {
  return {
    identity: async () => (state.doc ? { document: state.doc } : null),
    bindDocument: (doc: string | null) => {
      state.bound?.push(doc);
    },
    inspectSensitive: async () => ({ sensitive: state.sensitive === true }),
    readVisible: async () => ({
      document: state.doc ?? "",
      cells: state.cells ?? body(3, "Web"),
      viewport: { x: 0, y: 150, w: 1280, h: 570 },
      uncovered: state.uncovered ?? [],
      ...(state.masked ? { masked: state.masked } : {}),
      complete: true,
    }),
  };
}

describe("evidence envelope", () => {
  test("mirrors the shared parser and ignores args", () => {
    const samples: unknown[] = [
      { purpose: "title", required: [], attachment: false },
      { purpose: "pane", required: ["text", "text"], attachment: true, remainingMs: 900, region: { kind: "pane", id: "p" }, revalidate: "o1" },
      { purpose: "visual", required: ["pixels"], attachment: true, remainingMs: -1, region: { kind: "rect", id: "1" } },
      { purpose: "nope", required: [], attachment: false },
      { purpose: "title", required: ["all"], attachment: false },
      { purpose: "title", required: [] },
      null,
      [],
    ];
    for (const sample of samples) {
      expect(hostEvidenceFromRequest({ evidence: sample })).toEqual(parseHostEvidenceRequest(sample));
    }
    expect(hostEvidenceFromRequest({ args: { evidence: samples[0] } })).toBeNull();
  });

  test("advertises semantic reads only when enabled", () => {
    expect(hostCapabilitiesFor({})).toEqual(["evidence_v1", "telemetry_v1", "revalidate"]);
    expect(hostCapabilitiesFor({ AGENTOS_HOST_DEFER_ENCODE: "true" })).not.toContain("semantic_read");
    const on = hostCapabilitiesFor(DEFER);
    expect(on).toContain("semantic_read");
    expect(parseHostCapabilities(on)).toHaveLength(4);
  });

  test("draft and table follow required evidence", () => {
    const legacy = { action: "screenshot", front: "Invoices - Google Chrome", chromium: true };
    expect(hostEnrichmentNeeds(null, legacy)).toEqual({ draft: false, table: true });
    expect(hostEnrichmentNeeds(null, { action: "click", front: "a - Notepad", chromium: false })).toEqual({ draft: true, table: false });
    expect(hostEnrichmentNeeds(need("visible_text"), legacy)).toEqual({ draft: false, table: false });
    expect(hostEnrichmentNeeds(need("visible_text", { required: ["table"] }), legacy).table).toBe(true);
    expect(hostEnrichmentNeeds(need("title"), { action: "click", front: "Notepad", chromium: false }).draft).toBe(false);
    expect(hostEnrichmentNeeds(need("title", { required: ["draft"] }), { action: "click", front: "Notepad", chromium: false }).draft).toBe(true);
  });

  test("requested enrichment stays on windows that can hold it", () => {
    const both = need("visible_text", { required: ["draft", "table"] });
    expect(hostEnrichmentNeeds(both, { action: "screenshot", front: "Ledger - Google Chrome", chromium: true })).toEqual({ draft: false, table: true });
    expect(hostEnrichmentNeeds(both, { action: "click", front: "Ledger - Google Chrome", chromium: true })).toEqual({ draft: false, table: false });
    expect(hostEnrichmentNeeds(both, { action: "click", front: "a.txt - Notepad", chromium: false })).toEqual({ draft: true, table: false });
    expect(hostEnrichmentNeeds(both, { action: "screenshot", front: "Chat", chromium: false })).toEqual({ draft: false, table: false });
  });

  test("advertises region capture only when enabled", () => {
    expect(hostCapabilitiesFor({})).not.toContain("region_capture");
    expect(parseHostCapabilities(hostCapabilitiesFor(REGION))).toContain("region_capture");
  });

  test("a region hint holds only for one screenshot bound to the current observation", () => {
    const evidence: HostEvidenceNeed = {
      purpose: "visible_text", required: ["text"], attachment: true, region: { kind: "control", id: "mark-1" },
    };
    const bound = { action: "screenshot", requested: "o1", current: "o1" };
    expect(bindHostRegion(evidence, bound)).toEqual(evidence);
    for (const patch of [{ requested: "o0" }, { requested: undefined }, { requested: "", current: "" }, { action: "click" }, { action: undefined }]) {
      expect(bindHostRegion(evidence, { ...bound, ...patch })).toEqual({ purpose: "visible_text", required: ["text"], attachment: true });
    }
    expect(bindHostRegion(null, bound)).toBeNull();
  });

  test("passes the remaining budget to the driver and clears it", () => {
    const { w, observer } = world();
    observer.begin({ evidence: need("title", { remainingMs: 800 }), telemetry: createHostTelemetry() });
    observer.end();
    expect(w.budgets).toEqual([800, null]);
  });
});

describe("telemetry", () => {
  test("merges executor spans without summing them into the total", () => {
    let now = 100;
    const t = createHostTelemetry(() => now);
    t.add("uia", 140);
    t.add("ocr", 180);
    t.add("mask", 0);
    t.cache("perception");
    t.bytes(512);
    now = 400;
    const out = t.finish({ version: 2, totalMs: 200, stages: { input: 20, preflight: 5 }, mechanism: "cdp", reason: "ok_done" });
    expect(out).toEqual({
      version: 2,
      totalMs: 300,
      stages: { uia: 140, ocr: 180, mask: 0, input: 20, preflight: 5 },
      mechanism: "cdp",
      cache: "perception",
      bytes: 512,
      reason: "ok_done",
    });
    expect(parseHostTelemetry(out)).toEqual(out);
  });

  test("drops content and unknown fields", () => {
    const t = createHostTelemetry(() => 0);
    t.reason("Secret window title");
    const out = t.finish({ version: 2, totalMs: 1, stages: { bogus: 3 } as any, reason: "Alice Smith", extra: "x" } as any);
    expect(out).toEqual({ version: 2, totalMs: 0, stages: {} });
    expect(createHostTelemetry(() => 0).refuse("host_paused")).toMatchObject({ reason: "host_paused", mechanism: "none" });
  });

  test("records capture stages", async () => {
    const { observe } = world({});
    const { telemetry } = await observe(null);
    for (const stage of ["grab", "uia", "ocr", "icon_wait", "mask", "encode"] as const) {
      expect(telemetry.stages[stage]).toBeNumber();
    }
    expect(telemetry.stages.uia).toBe(6);
    expect(telemetry.stages.ocr).toBe(8);
    expect(telemetry.bytes).toBeGreaterThan(0);
    expect(JSON.stringify(telemetry)).not.toContain("Notes");
  });
});

describe("semantic reads", () => {
  test("title needs zero grabs", async () => {
    const { w, observe } = world();
    const { shot } = await observe(need("title"));
    expect(w.counts).toMatchObject({ grabs: 0, ocr: 0, iconWaits: 0, encodes: 0, thumbs: 0, bytes: 0, text: 0, geometry: 0 });
    expect(shot).toMatchObject({ hash: "", pixels: "omitted", frontWindow: "Notes", width: 1280, height: 720, marks: [] });
    expect(shot.jpeg.length).toBe(0);
    expect(shot.screenText).toBeUndefined();
    expect(shot.sources?.ocr).toBe("skipped");
    expect(parseObservation(shot.observation).ok).toBe(true);
  });

  test("named controls and effect checks use native controls", async () => {
    for (const purpose of ["named_control", "effect_check"] as const) {
      const { w, observe } = world();
      const { shot } = await observe(need(purpose, { required: ["controls"] }));
      expect(w.counts).toMatchObject({ grabs: 0, uia: 1, ocr: 0, iconWaits: 0, encodes: 0, bytes: 0 });
      expect(shot.marks.map((m) => m.name)).toEqual(["Save", "Open"]);
      expect(shot.marks[0]).toMatchObject({ x: 160, y: 115 });
      expect(shot.pixels).toBe("omitted");
    }
  });

  test("incomplete or empty controls fall back to a full capture", async () => {
    for (const status of ["truncated", "empty"] as const) {
      const { w, observe } = world();
      w.uiaStatus = status;
      if (status === "empty") w.elements = [];
      const { shot } = await observe(need("named_control"));
      expect(w.counts.grabs).toBe(1);
      expect(w.counts.ocr).toBe(1);
      expect(shot.hash).not.toBe("");
    }
  });

  test("visible text comes from UIA without OCR", async () => {
    const { w, observe } = world();
    const { shot } = await observe(need("visible_text"));
    expect(w.counts).toMatchObject({ grabs: 0, ocr: 0, encodes: 0, text: 1 });
    expect(shot.screenText).toContain("Paragraph 2 of the report");
    expect(shot.textCoverage).toBe("visible");
    expect(shot.observation.redactedBlocks[0]?.source).toBe("uia");
    expect(parseObservation(shot.observation).ok).toBe(true);
  });

  test("DOM text is preferred for a confirmed browser tab", async () => {
    const { w, observe } = world();
    w.identity = { title: "Docs - Google Chrome", token: "win-b", document: "native-1" };
    const { shot } = await observe(need("visible_text"), { browser: browser({ doc: "cdp-1" }) });
    expect(w.counts).toMatchObject({ grabs: 0, ocr: 0, text: 0 });
    expect(shot.screenText).toContain("Web 0");
    expect(shot.sources?.dom).toBe("complete");
    expect(shot.observation.document?.kind).toBe("tab");
  });

  test("OCR runs only when native text is insufficient, still without encoding", async () => {
    const { w, observe } = world();
    w.cells = [];
    w.textStatus = "empty";
    const { shot } = await observe(need("visible_text"));
    expect(w.counts).toMatchObject({ grabs: 1, ocr: 1, iconWaits: 0, encodes: 0, thumbs: 0 });
    expect(shot.screenText).toContain("Hello world");
    expect(shot).toMatchObject({ hash: "", pixels: "omitted" });
  });

  test("pane reads are scoped to the named pane", async () => {
    const { w, observe } = world();
    w.cells = [{ text: "Inside pane", role: "Text", x: 450, y: 250, w: 200, h: 20 }];
    const { shot } = await observe(need("pane", { region: { kind: "pane", id: "pane-1" } }));
    expect(w.counts.grabs).toBe(0);
    expect(shot.screenText).toBe("Inside pane");
    const missing = await observe(need("pane", { region: { kind: "pane", id: "gone" } }));
    expect(w.counts.grabs).toBe(1);
    expect(missing.shot.hash).not.toBe("");
  });

  test("uncertain privacy never yields a semantic read", async () => {
    for (const purpose of ["title", "named_control", "visible_text"] as const) {
      for (const status of ["truncated", "failed", "timeout", "unavailable"] as const) {
        const { w, observe } = world();
        w.maskStatus = status;
        const { shot } = await observe(need(purpose));
        expect(shot.pixels).toBe("withheld");
        expect(shot.marks).toEqual([]);
        expect(shot.screenText).toBeUndefined();
        expect(shot.observation.sensitivity.level).toBe("withheld");
        expect(w.counts.encodes).toBe(0);
      }
    }
  });

  test("a sensitive browser page is not read semantically", async () => {
    const { w, observe } = world();
    w.identity = { title: "Bank - Google Chrome", token: "win-b" };
    const { shot } = await observe(need("title"), { browser: browser({ doc: "d", sensitive: true }) });
    expect(shot.hash).not.toBe("");
  });

  test("missing identity or an identity change during the read falls back", async () => {
    const a = world();
    a.w.identity = { title: "Notes", token: "" };
    expect((await a.observe(need("title"))).shot.hash).not.toBe("");
    const b = world();
    b.w.onRead = () => {
      b.w.onRead = null;
      b.w.identity = { title: "Notes", token: "win-2" };
    };
    const { shot } = await b.observe(need("named_control"));
    expect(b.w.counts.grabs).toBe(1);
    expect(shot.identity?.token).toBe("win-2");
  });

  test("marks are fresh on every semantic read", async () => {
    const { w, observe } = world();
    await observe(null);
    w.elements = [el("Delete")];
    const { shot } = await observe(need("named_control"));
    expect(shot.marks.map((m) => m.name)).toEqual(["Delete"]);
    expect((await observe(need("title"))).shot.marks).toEqual([]);
  });

  test("default paths keep full masked screenshots", async () => {
    const cases: Array<[Record<string, string>, HostEvidenceNeed | null]> = [
      [{}, need("title")],
      [{ AGENTOS_HOST_DEFER_ENCODE: "0" }, need("title")],
      [DEFER, null],
      [DEFER, need("title", { attachment: true })],
      [DEFER, need("visible_text", { required: ["pixels"] })],
      [DEFER, need("visual")],
    ];
    for (const [env, evidence] of cases) {
      const { w, observe } = world(env);
      w.masks = [el("Password", { role: "Edit", isPassword: true, x: 700, y: 500, w: 100, h: 30 })];
      const { shot } = await observe(evidence);
      expect(w.counts).toMatchObject({ grabs: 1, encodes: 1, iconWaits: 1 });
      expect(shot.pixels).toBe("present");
      expect(w.encoded[0]?.pixels[(510 * 1280 + 750) * 4]).toBe(18);
    }
  });

  test("a hidden preview encodes no thumbnail", async () => {
    const { w, observe } = world();
    await observe(need("visual", { attachment: true }));
    expect(w.counts.thumbs).toBe(0);
    expect(w.counts.encodes).toBe(1);
  });

  test("an active preview still gets its thumbnail", async () => {
    const { w, observe } = world();
    w.preview = true;
    await observe(need("visual", { attachment: true }));
    expect(w.counts.thumbs).toBe(1);
  });

  test("focused control is reported", async () => {
    const { w, observe } = world();
    w.elements = [el("Search", { role: "Edit", focused: true })];
    const { shot } = await observe(need("named_control"));
    expect(shot.observation.focusedControl).toMatchObject({ id: "mark-1", role: "Edit", name: "Search" });
  });
});

describe("reading on the normal path", () => {
  test("default captures merge cheap native text without another walk", async () => {
    const { w, observe } = world({});
    w.elements = [el("Native label", { role: "Text" })];
    const { shot } = await observe(null);
    expect(w.counts.text).toBe(0);
    expect(shot.screenText).toContain("Native label");
    expect(shot.screenText).toContain("Hello world");
    expect(shot.observation.redactedBlocks[0]?.source).toBe("uia");
  });

  test("without native text the legacy text stays", async () => {
    const { observe } = world({});
    const { shot } = await observe(null);
    expect(shot.screenText).toBe("Hello world");
  });

  test("conflicts are reread in their region", async () => {
    const { w, observe } = world({});
    w.cells = [{ text: "$120.00", role: "Text", x: 100, y: 200, w: 100, h: 20 }];
    w.ocr = [{ text: "$180.00", x: 100, y: 200, w: 100, h: 20 }];
    w.reread = [{ text: "$120.00", x: 100, y: 200, w: 100, h: 20 }];
    const { shot } = await observe(need("visible_text", { attachment: true }));
    expect(w.counts.rereads).toBe(1);
    expect(shot.textCoverage).toBe("visible");
  });

  test("long lines survive and long pages continue", async () => {
    const { w, observe, observer } = world();
    const long = "word ".repeat(60).trim();
    w.cells = [
      { text: long, role: "Text", x: 10, y: 10, w: 900, h: 10 },
      ...Array.from({ length: 100 }, (_, i) => ({ text: `Row ${i} ${"x".repeat(60)}`, role: "Text", x: 10, y: 30 + i * 6, w: 500, h: 5 })),
    ];
    const { shot } = await observe(need("visible_text"));
    expect(shot.screenText).toContain(long);
    expect(shot.textCoverage).toBe("partially_read");
    let token = shot.observation.coverage.continuation;
    expect(token).toBeTruthy();
    expect(hostTextContinuationOf({ action: "screenshot", continuation: token })).toBe(token as string);
    expect(hostTextContinuationOf({ action: "screenshot", target: "other" })).toBeNull();
    const pages = [shot.screenText ?? ""];
    while (token) {
      observer.begin({ evidence: null, telemetry: createHostTelemetry() });
      const next = await observer.continueText(token);
      observer.end();
      if (!next.ok) throw new Error(next.error);
      expect(parseObservation(next.observation).ok).toBe(true);
      pages.push(next.text);
      token = next.continuation ?? undefined;
    }
    expect(pages[0]).toMatch(/\n\[more screen text; continuation [\d:]+\]$/);
    const clean = pages.map((p) => p.replace(/\n\[more screen text; continuation [\d:]+\]$/, ""));
    expect(clean.join("\n").split("\n")).toHaveLength(101);
  });

  test("a continuation is bound to its window", async () => {
    const { w, observe, observer } = world();
    w.cells = Array.from({ length: 100 }, (_, i) => ({ text: `Row ${i} ${"x".repeat(60)}`, role: "Text", x: 10, y: 30 + i * 6, w: 500, h: 5 }));
    const { shot } = await observe(need("visible_text"));
    w.identity = { title: "Notes", token: "win-2" };
    observer.begin({ evidence: null, telemetry: createHostTelemetry() });
    expect((await observer.continueText(shot.observation.coverage.continuation ?? "")).ok).toBe(false);
    observer.end();
  });
});

describe("identity binding", () => {
  test("same-title windows and switched tabs fail the target check", async () => {
    const { w, observe, observer } = world();
    w.identity = { title: "Docs - Google Chrome", token: "win-b" };
    const state = { doc: "tab-1" as string | null, bound: [] as Array<string | null> };
    const b = browser(state);
    await observe(need("named_control"), { browser: b });
    observer.begin({ evidence: null, telemetry: createHostTelemetry(), browser: b });
    observer.bindTarget();
    expect(state.bound).toEqual(["tab-1"]);
    expect(await observer.checkTarget()).toBeNull();
    state.doc = "tab-2";
    expect(await observer.checkTarget()).toMatch(/tab|document/i);
    state.doc = null;
    expect(await observer.checkTarget()).toMatch(/tab|document/i);
    state.doc = "tab-1";
    w.identity = { ...w.identity, token: "win-c" };
    expect(await observer.checkTarget()).toMatch(/window/i);
    w.identity = { ...w.identity, token: "win-b" };
    w.displays = [{ ...w.display, scaleFactor: 1.5 }];
    expect(await observer.checkTarget()).toMatch(/scal/i);
    w.displays = [w.display];
    w.ctx.epoch++;
    expect(await observer.checkTarget()).toBeTruthy();
    w.ctx.epoch--;
    w.ctx.revision = 2;
    expect(await observer.checkTarget()).toBeTruthy();
    w.ctx.revision = 1;
    observer.invalidate();
    expect(await observer.checkTarget()).toBeTruthy();
    observer.end();
  });

  test("our own input releases the document binding but keeps the window", async () => {
    const { w, observe, observer } = world();
    w.identity = { title: "Docs - Google Chrome", token: "win-b" };
    const state = { doc: "tab-1" as string | null, bound: [] as Array<string | null> };
    const b = browser(state);
    await observe(need("named_control"), { browser: b });
    observer.begin({ evidence: null, telemetry: createHostTelemetry(), browser: b });
    observer.bindTarget();
    observer.noteInput();
    expect(state.bound).toEqual(["tab-1", null]);
    state.doc = "tab-2";
    expect(await observer.checkTarget()).toBeNull();
    w.identity = { ...w.identity, token: "win-c" };
    expect(await observer.checkTarget()).toMatch(/window/i);
    observer.end();
  });

  test("an identity change during a full capture discards it", async () => {
    const { w, observe } = world({});
    let n = 1;
    w.onRead = () => {
      w.identity = { title: "Notes", token: `win-${++n}` };
    };
    const { shot } = await observe(null);
    expect(shot.pixels).toBe("withheld");
    expect(shot.marks).toEqual([]);
    expect(w.counts.grabs).toBe(2);
  });

  test("a document token that appears late leads to one fresh, bound capture", async () => {
    const { w, observe, observer } = world({});
    w.onRead = () => {
      w.identity = { ...w.identity, document: "doc-late" };
    };
    const { shot } = await observe(null);
    expect(w.counts.grabs).toBe(2);
    expect(shot.pixels).toBe("present");
    expect(shot.identity?.document).toBe("doc-late");
    observer.begin({ evidence: null, telemetry: createHostTelemetry() });
    observer.bindTarget();
    expect(await observer.checkTarget()).toBeNull();
    w.identity = { ...w.identity, document: "doc-other" };
    expect(await observer.checkTarget()).toMatch(/document/i);
    observer.end();
  });

  test("one missed browser identity lookup is retried", async () => {
    const { w, observe, observer } = world();
    w.identity = { title: "Docs - Google Chrome", token: "win-b" };
    let misses = 0;
    const b = { ...browser({ doc: "tab-1" }), identity: async () => (misses-- > 0 ? null : { document: "tab-1" }) };
    await observe(need("named_control"), { browser: b });
    observer.begin({ evidence: null, telemetry: createHostTelemetry(), browser: b });
    observer.bindTarget();
    misses = 1;
    expect(await observer.checkTarget()).toBeNull();
    misses = 5;
    expect(await observer.checkTarget()).toMatch(/tab|document/i);
    observer.end();
  });

  test("payload carries wire identity and sources", async () => {
    const { w, observe, observer } = world();
    w.identity = { title: "Notes", token: "win-1", document: "doc-1" };
    const { shot } = await observe(need("visible_text"));
    const payload = hostObservationPayload(
      { ok: true, image: { mediaType: "image/jpeg", data: "", width: 1, height: 1 } },
      observer.current(),
      shot,
    );
    expect(parseHostIdentity(payload.identity)).toEqual({ window: "win-1", document: "doc-1", epoch: 3 });
    expect(parseHostSources(payload.sources)).toMatchObject({ uia: "complete", mask: "complete" });
    expect(payload).toMatchObject({ pixelEvidence: "omitted", imageOmitted: true, textCoverage: "visible" });
    expect(payload.image).toBeUndefined();
  });

  test("paged text tells the model how to continue", () => {
    const out = hostObservationPayload({ summary: "Read.", screenText: "a\n[more screen text; continuation 12]" }, null, { pixels: "present" });
    expect(out.summary).toContain('{action:"screenshot", continuation:"12"}');
    expect(hostObservationPayload({ summary: "Read.", screenText: "a" }, null, { pixels: "present" }).summary).toBe("Read.");
  });
});

describe("protected browser fields", () => {
  const secret = { x: 600, y: 400, w: 160, h: 30 };
  const setup = (env: Record<string, string>, real = false) => {
    const e = world(env, {}, real);
    e.w.identity = { title: "Docs - Google Chrome", token: "win-b" };
    e.w.ocr = [{ text: "918273", x: 610, y: 405, w: 80, h: 20 }, { text: "Public note", x: 600, y: 600, w: 120, h: 20 }];
    e.w.elements = [el("Save"), el("918273", { role: "Edit", value: "918273", focused: true, ...secret })];
    return e;
  };
  const clean = (shot: HostObservedShot) => {
    expect(JSON.stringify([shot.screenText, shot.marks, shot.rawElements, shot.observation])).not.toContain("918273");
  };

  for (const real of [false, true]) {
    test(`full captures mask them in pixels, text and controls (real reader: ${real})`, async () => {
      for (const evidence of [null, need("visible_text", { attachment: true }), need("visual", { attachment: true })]) {
        const { w, observe, revalidate } = setup({}, real);
        const b = browser({ doc: "d", masked: [secret] });
        const { shot } = await observe(evidence, { browser: b });
        expect(shot.pixels).toBe("present");
        expect(shot.observation.sensitivity.level).toBe("redacted");
        expect(w.encoded[0]?.pixels[(415 * 1280 + 700) * 4]).toBe(18);
        clean(shot);
        expect((await revalidate(shot.observationId, { browser: b })).fresh).toBe(true);
      }
    });
  }

  test("a page with no other text still masks them", async () => {
    const { observe } = setup({});
    const { shot } = await observe(need("visible_text", { attachment: true }), { browser: browser({ doc: "d", cells: [], masked: [secret] }) });
    clean(shot);
    expect(shot.screenText).toContain("Public note");
  });

  test("semantic reads mask them", async () => {
    const { w, observe, revalidate } = setup(DEFER);
    w.cells = [{ text: "918273", role: "Edit", ...secret }];
    for (const cells of [body(3, "Web"), []]) {
      const b = browser({ doc: "d", cells, masked: [secret], uncovered: [{ x: 600, y: 590, w: 200, h: 50 }] });
      const { shot } = await observe(need("visible_text", { required: ["controls", "text"] }), { browser: b });
      expect(shot.pixels).toBe("omitted");
      clean(shot);
      expect((await revalidate(shot.observationId, { browser: b })).fresh).toBe(true);
    }
    const { shot } = await observe(need("named_control"), { browser: browser({ doc: "d", masked: [secret] }) });
    clean(shot);
  });

  test("region reads mask them", async () => {
    const { w, observe } = setup(REGION);
    w.cells = [];
    w.ocr = [{ text: "918273", x: 610, y: 405, w: 80, h: 20 }, { text: "Inside", x: 500, y: 250, w: 100, h: 20 }];
    const b = browser({ doc: "d", masked: [secret] });
    await observe(null, { browser: b });
    w.encoded = [];
    const { shot } = await observe(need("visual", { attachment: true, region: { kind: "pane", id: "pane-1" } }), { browser: b });
    expect(shot.cropped).toBe(true);
    expect(w.encoded[0]?.pixels[(415 * 1280 + 700) * 4]).toBe(18);
    clean(shot);
  });

  test("a protected field without bounds withholds the capture", async () => {
    const { observe } = setup({});
    const { shot } = await observe(null, { browser: browser({ doc: "d", masked: [{ x: 1, y: 1, w: 0, h: 0 }] }) });
    expect(shot.pixels).toBe("withheld");
  });
});

describe("revalidation", () => {
  test("an unchanged observation is fresh without a new capture", async () => {
    for (const evidence of [null, need("visible_text"), need("named_control"), need("title")]) {
      const { w, observe, revalidate, reset } = world();
      const { shot } = await observe(evidence);
      reset();
      const out = await revalidate(shot.observationId);
      expect(out.fresh).toBe(true);
      expect(parseHostRevalidation({ observationId: shot.observationId, fresh: out.fresh })?.fresh).toBe(true);
      expect(w.counts).toMatchObject({ ocr: 0, encodes: 0, iconWaits: 0 });
      if (evidence) expect(w.counts.grabs).toBe(0);
    }
  });

  test("any binding change is stale", async () => {
    const changes: Array<(w: ReturnType<typeof world>["w"]) => void> = [
      (w) => (w.ctx.runId = "run-2"),
      (w) => (w.ctx.revision = 9),
      (w) => w.ctx.epoch++,
      (w) => (w.displays = [{ ...w.display, scaleFactor: 2 }]),
      (w) => (w.displays = [{ ...w.display, id: "2" }]),
      (w) => (w.identity = { title: "Notes", token: "win-2" }),
      (w) => (w.identity = { ...w.identity, document: "other" }),
      (w) => (w.elements = [el("Saved"), el("Open", { x: 300 })]),
      (w) => (w.maskStatus = "failed"),
    ];
    for (const change of changes) {
      const { w, observe, revalidate } = world();
      const { shot } = await observe(need("named_control"));
      change(w);
      expect((await revalidate(shot.observationId)).fresh).toBe(false);
    }
  });

  test("other ids and displays are stale", async () => {
    const { observe, revalidate, observer } = world();
    const { shot } = await observe(need("named_control"));
    expect((await revalidate("nope")).fresh).toBe(false);
    expect((await revalidate(shot.observationId, {}, 1)).fresh).toBe(false);
    observer.invalidate();
    expect((await revalidate(shot.observationId)).fresh).toBe(false);
  });

  test("a single changed digit is stale", async () => {
    const a = world();
    a.w.cells = [{ text: "Total 120", role: "Text", x: 100, y: 200, w: 200, h: 20 }];
    const first = await a.observe(need("visible_text"));
    a.w.cells = [{ text: "Total 121", role: "Text", x: 100, y: 200, w: 200, h: 20 }];
    expect((await a.revalidate(first.shot.observationId)).fresh).toBe(false);

    const b = world();
    const second = await b.observe(null);
    b.w.pixel = 91;
    expect((await b.revalidate(second.shot.observationId)).fresh).toBe(false);
  });

  test("a stale revalidation forces a full capture", async () => {
    const { w, observe } = world();
    const { shot } = await observe(need("effect_check", { revalidate: "old" }), { forceFull: true });
    expect(w.counts.grabs).toBe(1);
    expect(shot.pixels).toBe("present");
  });
});

describe("region capture", () => {
  const hint = need("visual", { attachment: true, region: { kind: "pane", id: "pane-1" } });

  test("is off by default", async () => {
    const { w, observe } = world({});
    await observe(null);
    w.grabbed = [];
    const { shot } = await observe(hint);
    expect(shot.cropped).toBeUndefined();
    expect(w.grabbed[0]?.w).toBe(1280);
  });

  for (const scale of [1, 1.25, 1.5, 2]) {
    test(`returns full-frame coordinates at ${scale} with a negative origin`, async () => {
      const ox = -1920;
      const oy = -200;
      const { w, observe } = world(REGION, {
        dipX: Math.round(ox / scale),
        dipY: Math.round(oy / scale),
        dipWidth: 1920 / scale,
        dipHeight: 1080 / scale,
        scaleFactor: scale,
        physicalX: ox,
        physicalY: oy,
      });
      w.panes = [{ id: "pane-1", name: "List", role: "List", x: ox + 600, y: oy + 300, w: 600, h: 300 }];
      w.elements = [el("Apply", { x: ox + 660, y: oy + 360, w: 120, h: 60 })];
      w.cells = [];
      w.ocr = [{ text: "Inside", x: ox + 900, y: oy + 450, w: 150, h: 30 }];
      await observe(null);
      w.grabbed = [];
      const { shot } = await observe(hint);
      expect(shot.cropped).toBe(true);
      expect(w.grabbed).toEqual([{ x: ox + 600, y: oy + 300, w: 600, h: 300 }]);
      expect([shot.width, shot.height]).toEqual([1280, 720]);
      const apply = shot.marks.find((m) => m.name === "Apply");
      expect(apply).toMatchObject({ left: 440, top: 240, w: 80, h: 40, x: 480, y: 260 });
      const inside = shot.marks.find((m) => m.name === "Inside");
      expect(inside).toMatchObject({ left: 600, top: 300, w: 100, h: 20 });
      expect(shot.textCoverage).toBe("partially_read");
      expect(parseObservation(shot.observation).ok).toBe(true);
    });
  }

  test("a current control mark resolves a region", async () => {
    const { w, observe } = world(REGION);
    w.ocr = [];
    w.cells = [];
    w.elements = [el("Save", { x: 500, y: 300 })];
    const first = await observe(null);
    const id = String(first.shot.marks[0]?.id);
    w.grabbed = [];
    const { shot } = await observe(need("visual", { attachment: true, region: { kind: "control", id } }));
    expect(shot.cropped).toBe(true);
    expect(w.grabbed[0]?.w).toBeLessThan(1280);
    expect(shot.marks[0]?.name).toBe("Save");
  });

  test("partial masks are applied in crop space", async () => {
    const { w, observe } = world(REGION);
    w.cells = [];
    w.elements = [];
    w.ocr = [{ text: "Inside", x: 600, y: 300, w: 100, h: 20 }];
    w.masks = [el("Password", { role: "Edit", isPassword: true, x: 350, y: 400, w: 100, h: 30 })];
    await observe(null);
    w.encoded = [];
    const { shot } = await observe(hint);
    expect(shot.cropped).toBe(true);
    const frame = w.encoded[0];
    if (!frame) throw new Error("nothing encoded");
    expect(frame.pixels[(410 * frame.width + 410) * 4]).toBe(18);
    expect(frame.pixels[(410 * frame.width + 460) * 4]).toBe(90);
  });

  test("overlay movement is honored inside the crop", async () => {
    const { w, observe } = world(REGION);
    w.cells = [];
    w.elements = [];
    w.ocr = [
      { text: "Master bot", x: 500, y: 250, w: 100, h: 20 },
      { text: "Content", x: 500, y: 400, w: 100, h: 20 },
    ];
    w.overlays = [{ left: 480, top: 240, w: 200, h: 40 }];
    await observe(null);
    expect((await observe(hint)).shot.screenText).toBe("Content");
    w.overlays = [{ left: 480, top: 390, w: 200, h: 40 }];
    expect((await observe(hint)).shot.screenText).toBe("Master bot");
  });

  test("changed browser zoom escalates a control region", async () => {
    const { w, observe } = world(REGION);
    w.ocr = [];
    w.cells = [];
    w.elements = [el("Save", { x: 500, y: 300 })];
    const first = await observe(null);
    w.elements = [el("Save", { x: 560, y: 340, w: 180, h: 45 })];
    const id = String(first.shot.marks[0]?.id);
    const { shot } = await observe(need("visual", { attachment: true, region: { kind: "control", id } }));
    expect(shot.cropped).toBeUndefined();
  });

  test("clipped, conflicting and missing regions escalate to one full read", async () => {
    const setups: Array<(w: ReturnType<typeof world>["w"]) => HostEvidenceNeed> = [
      () => need("visual", { attachment: true, region: { kind: "pane", id: "missing" } }),
      () => need("visual", { attachment: true, region: { kind: "control", id: "99" } }),
      (w) => {
        w.ocr = [{ text: "cut", x: 600, y: 300, w: 100, h: 20, clipped: true }];
        return hint;
      },
      (w) => {
        w.ocr = [{ text: "runs off the edge", x: 800, y: 300, w: 100, h: 20 }];
        return hint;
      },
      (w) => {
        w.cells = [{ text: "$120.00", role: "Text", x: 600, y: 300, w: 100, h: 20 }];
        w.ocr = [{ text: "$180.00", x: 600, y: 300, w: 100, h: 20 }];
        w.reread = [];
        return hint;
      },
      (w) => {
        w.panes = [{ id: "pane-1", name: "List", role: "List", x: 1000, y: 200, w: 500, h: 300 }];
        return hint;
      },
    ];
    for (const setup of setups) {
      const { w, observe } = world(REGION);
      w.cells = [];
      await observe(null);
      const evidence = setup(w);
      w.grabbed = [];
      const { shot } = await observe(evidence);
      expect(shot.cropped).toBeUndefined();
      expect(w.grabbed.filter((r) => r.w === 1280)).toHaveLength(1);
    }
  });

  test("an identity change during acquisition discards the crop", async () => {
    const { w, observe } = world(REGION);
    w.cells = [];
    w.ocr = [{ text: "Inside", x: 600, y: 300, w: 100, h: 20 }];
    await observe(null);
    let reads = 0;
    w.onRead = () => {
      if (++reads === 1) w.identity = { title: "Notes", token: "win-2" };
    };
    const { shot } = await observe(hint);
    expect(shot.cropped).toBeUndefined();
  });

  test("a failed region grab escalates to one full read", async () => {
    const { w, observe } = world(REGION);
    w.cells = [];
    await observe(null);
    w.failCrop = true;
    w.grabbed = [];
    const { shot, telemetry } = await observe(hint);
    expect(shot.cropped).toBeUndefined();
    expect(shot.pixels).toBe("present");
    expect(w.grabbed).toHaveLength(1);
    expect(telemetry.reason).toBe("region_failed");
  });
});

describe("with the real reader and executor", () => {
  const marker = /\n\[more screen text; continuation ([\d:]+)\]$/;

  async function allPages(observer: ReturnType<typeof world>["observer"], shot: HostObservedShot) {
    const pages = [shot.screenText ?? ""];
    for (let i = 0; i < 20; i++) {
      const at = marker.exec(pages[pages.length - 1] ?? "")?.[1];
      if (!at) break;
      observer.begin({ evidence: null, telemetry: createHostTelemetry() });
      const next = await observer.continueText(hostTextContinuationOf({ action: "screenshot", continuation: at }) ?? "");
      observer.end();
      if (!next.ok) throw new Error(next.error);
      expect(parseObservation(next.observation).ok).toBe(true);
      pages.push(next.text);
    }
    expect(pages.length).toBeGreaterThan(1);
    for (const text of pages) expect(text.length).toBeLessThanOrEqual(3600);
    return pages.map((text) => text.replace(marker, "")).join("\n");
  }

  test("native text, reconciliation and paging", async () => {
    const { w, observe, observer } = world(DEFER, {}, true);
    const native = await observe(need("visible_text"));
    expect(w.counts).toMatchObject({ grabs: 0, ocr: 0, encodes: 0 });
    expect(native.shot.screenText).toContain("Paragraph 3 of the report");
    expect(native.shot.textCoverage).toBe("visible");

    w.cells = [{ text: "Total $120.00", role: "Text", x: 100, y: 200, w: 160, h: 20 }];
    w.ocr = [{ text: "Total $180.00", x: 100, y: 200, w: 160, h: 20 }];
    w.reread = [{ text: "Total $120.00", x: 100, y: 200, w: 160, h: 20 }];
    const settled = await observe(need("visible_text", { attachment: true }));
    expect(w.counts.rereads).toBe(1);
    expect(settled.shot.screenText).toBe("Total $120.00");
    expect(settled.shot.textCoverage).toBe("visible");

    const long = "lorem ipsum ".repeat(25).trim();
    w.cells = [
      { text: long, role: "Text", x: 10, y: 5, w: 1200, h: 8 },
      ...Array.from({ length: 80 }, (_, i) => ({ text: `Row ${i} ${"abc ".repeat(18).trim()}`, role: "Text", x: 10, y: 20 + i * 8, w: 600, h: 7 })),
    ];
    const { shot } = await observe(need("visible_text"));
    expect(hostTextContinuationOf({ action: "screenshot", target: shot.observation.coverage.continuation })).toBeTruthy();
    const all = await allPages(observer, shot);
    expect(all).toContain(long);
    expect(all).toContain("Row 79 ");
  });

  test("OCR-only pages continue too", async () => {
    const { w, observe, observer } = world({}, {}, true);
    w.ocr = Array.from({ length: 80 }, (_, i) => ({ text: `Line ${i} ${"xyz ".repeat(18).trim()}`, x: 10, y: 20 + i * 8, w: 600, h: 7 }));
    const { shot } = await observe(null);
    expect(shot.textCoverage).toBe("partially_read");
    expect(await allPages(observer, shot)).toContain("Line 79 ");
  });

  test("structured blocks still group into invoice rows", async () => {
    const { w, observe } = world(DEFER, {}, true);
    w.cells = [0, 1].flatMap((r) =>
      [`INV-10${r}`, "$120.00", "12 March"].map((text, c) => ({ text, role: "DataItem", x: 100 + c * 200, y: 200 + r * 40, w: 180, h: 36 })),
    );
    const { shot } = await observe(need("visible_text"));
    expect(parseInvoiceBlocks(shot.observation.redactedBlocks).map((r) => r.id)).toEqual(["INV-100", "INV-101"]);
  });

  async function run(env: ReturnType<typeof world>, evidence: HostEvidenceNeed | null) {
    const { w, observer } = env;
    const telemetry = createHostTelemetry();
    const observed: { current: HostObservedView | null } = { current: null };
    const state: HostExecState = {
      optedIn: true, master: true, phase: "controlling", mouseSpeed: "instant", pointerSpace: "physical",
      confirmCategories: [], approved: false, displays: w.displays, frame: null, hash: null,
      marks: { list: [] }, observed, ...(evidence ? { evidence } : {}),
      halted: () => false, pollUser: () => null,
    };
    let last: HostObservedShot | null = null;
    const noop = async () => undefined;
    const actuator: HostActuator = {
      capture: async (display) => {
        const shot = await observer.observe(display);
        last = shot;
        observed.current = hostObservedView(shot);
        const { jpeg, thumb: _thumb, observation: _o, ...rest } = shot;
        return { ...rest, jpegBase64: jpeg.toString("base64") };
      },
      pointer: async () => ({ x: 0, y: 0, dipX: 0, dipY: 0 }),
      move: noop, button: noop, drag: noop, scroll: noop, typeText: noop, key: noop,
      windows: async () => [], frontWindow: async () => w.identity.title, focusWindow: noop, launchApp: noop,
      runCommand: async () => ({ exitCode: 0, output: "", timedOut: false }), wait: noop,
      frontIdentity: () => observer.identity(),
      windowsAt: (points) => env.driver.windowsAt!(points),
    };
    observer.begin({ evidence, telemetry });
    const result = await executeHostRequest({ action: "screenshot" }, state, actuator);
    observer.end();
    const { frame: _f, hash: _h, ...payload } = result;
    const shot = last as unknown as HostObservedShot;
    const body = { ...hostObservationPayload(payload, observer.current(), shot), telemetry: telemetry.finish(result.telemetry), inputIssued: false, observationId: shot.observationId };
    return {
      observed,
      wire: hostResultPayload({ type: "hostComputerResult", runId: "run-1", actionId: "a1", ok: result.ok, protocolVersion: 2, observationId: shot.observationId, taskRevision: 1, observation: shot.observation, result: body } as any) as Record<string, any>,
    };
  }

  test("QuickHost accepts a title read without pixels", async () => {
    const env = world(DEFER, {}, true);
    const quick = new QuickHost({ kind: "window" }, 1);
    const evidence = hostEvidenceFromRequest({ evidence: quick.evidenceRequest(5000) });
    const { wire, observed } = await run(env, evidence);
    expect(env.w.counts).toMatchObject({ grabs: 0, geometry: 0, encodes: 0 });
    expect(wire.identity).toEqual({ window: "win-1", epoch: 3 });
    expect(wire.telemetry.stages.uia).toBeNumber();
    expect(observed.current?.identity?.token).toBe("win-1");
    quick.observe(wire, "");
    expect(String(quick.next(wire.observationId, 1).args.content)).toContain("Active window");
  });

  test("QuickHost reads merged text from a full capture", async () => {
    const env = world({}, {}, true);
    const quick = new QuickHost({ kind: "text" }, 1);
    const { wire } = await run(env, hostEvidenceFromRequest({ evidence: quick.evidenceRequest() }));
    expect(wire.image).toBeDefined();
    quick.observe(wire, "");
    expect(String(quick.next(wire.observationId, 1).args.content)).toContain("Paragraph 1 of the report");
  });
});
