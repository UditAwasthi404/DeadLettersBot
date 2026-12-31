import { describe, expect, test } from "bun:test";
import {
  type HostActuator,
  type HostDisplay,
  type HostDocumentCell,
  type HostDocumentSession,
  type HostElement,
  type HostExecState,
  type HostScrollPane,
  chooseScrollPane,
  createHostGeometryMemory,
  createHostLinkState,
  crossDisplayPath,
  disconnectHostLink,
  displayAtPointer,
  documentRows,
  executeHostRequest,
  expectedFrame,
  mergeDocumentPage,
  modelPointToPointer,
  paneWheelPoint,
  parseHostRequest,
  reconnectHostLink,
  resumeHostLink,
} from "./host-computer.ts";
import { HOST_COMPUTER_PARAMETERS } from "./host-schema.ts";

const main: HostDisplay = {
  id: "main",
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

const left: HostDisplay = {
  id: "left",
  index: 1,
  primary: false,
  dipX: -1280,
  dipY: -200,
  dipWidth: 1280,
  dipHeight: 720,
  scaleFactor: 1.5,
  physicalX: -1920,
  physicalY: -300,
};

function state(patch: Partial<HostExecState> = {}): HostExecState {
  return {
    optedIn: true,
    master: true,
    phase: "controlling",
    mouseSpeed: "instant",
    pointerSpace: "physical",
    confirmCategories: [],
    approved: false,
    displays: [main, left],
    frame: expectedFrame(main),
    hash: "before",
    halted: () => false,
    pollUser: () => null,
    ...patch,
  };
}

function actuator(patch: Partial<HostActuator> = {}): HostActuator {
  let shots = 0;
  return {
    capture: async (display) => {
      shots += 1;
      const frame = expectedFrame(display);
      return {
        jpegBase64: "jpeg",
        width: frame.imageWidth,
        height: frame.imageHeight,
        hash: `${display.id}-${shots}`,
        observationId: `obs-${shots}`,
      };
    },
    pointer: async () => ({ x: 0, y: 0, dipX: 0, dipY: 0 }),
    move: async () => undefined,
    button: async () => undefined,
    drag: async () => undefined,
    scroll: async () => undefined,
    typeText: async () => undefined,
    key: async () => undefined,
    windows: async () => [{ id: "1", title: "Invoices", app: "app" }],
    frontWindow: async () => "Invoices",
    focusWindow: async () => undefined,
    launchApp: async () => undefined,
    runCommand: async () => ({ exitCode: 0, output: "", timedOut: false }),
    wait: async () => undefined,
    ...patch,
  };
}

function control(name: string, cx: number, cy: number, role = "ListItem"): HostElement {
  return { name, role, scope: "window", x: cx - 40, y: cy - 12, w: 80, h: 24, enabled: true };
}

/** A table of rows inside a pane that shows ten rows at a time. */
function table(rows: string[][], start = 0) {
  const rowH = 40;
  const box = { x: 400, y: 100, w: 600, h: 400 };
  const content = rows.length * rowH;
  let offset = start;
  const scrolled: string[] = [];
  const pane = (): HostScrollPane => ({
    id: "table",
    name: "Invoices",
    role: "Table",
    ...box,
    verticalPercent: content > box.h ? (offset / (content - box.h)) * 100 : null,
    verticalViewSize: Math.min(100, (box.h / content) * 100),
  });
  const sidebar: HostScrollPane = {
    id: "side",
    name: "Sidebar",
    role: "List",
    x: 0,
    y: 100,
    w: 300,
    h: 400,
    verticalPercent: 0,
    verticalViewSize: 50,
  };
  const cells = (): HostDocumentCell[] =>
    rows.flatMap((row, i) => {
      const y = box.y + i * rowH - offset;
      if (y + rowH <= box.y || y >= box.y + box.h) return [];
      return row.map((text, c) => ({
        text,
        role: "DataItem",
        x: box.x + 10 + c * 150,
        y: y + 10,
        w: 100,
        h: 20,
      }));
    });
  const patch: Partial<HostActuator> = {
    scrollPanes: async () => [sidebar, pane()],
    scrollPane: async (id, fraction) => {
      scrolled.push(id);
      if (id === "table")
        offset = Math.max(0, Math.min(content - box.h, offset + fraction * box.h));
      return true;
    },
    readPane: async (id) =>
      id === "table" ? cells() : [{ text: "Home", x: 10, y: 110, w: 80, h: 20 }],
  };
  return { patch, scrolled };
}

const invoices = (n: number) =>
  Array.from({ length: n }, (_, i) => [`INV-${String(100 + i)}`, String(i % 3), "$7"]);

describe("long documents", () => {
  test("keeps one-digit cells and identical values in distinct rows", () => {
    const pane = { x: 0, y: 0, w: 500, h: 500 };
    const rows = documentRows(
      [
        { text: "0", x: 10, y: 10, w: 10, h: 16 },
        { text: "7", x: 100, y: 10, w: 10, h: 16 },
        { text: "0", x: 10, y: 50, w: 10, h: 16 },
        { text: "7", x: 100, y: 50, w: 10, h: 16 },
        { text: "secret", x: 10, y: 90, w: 50, h: 16, isPassword: true },
      ],
      pane,
    );
    expect(rows.map((row) => row.cells)).toEqual([
      ["0", "7"],
      ["0", "7"],
    ]);
  });

  test("drops only the overlapping seam between pages", () => {
    const row = (text: string, y: number) => ({ cells: [text], y, h: 20 });
    const before = [row("A", 0), row("7", 40), row("7", 80)];
    const after = [row("7", 0), row("7", 40), row("7", 80)];
    const merged = mergeDocumentPage(before, after, 40);
    expect(merged.status).toBe("merged");
    expect(merged.overlap).toBe(2);
    expect(merged.added.map((item) => item.cells)).toEqual([["7"]]);
  });

  test("ignores a sticky header when joining pages", () => {
    const row = (text: string, y: number) => ({ cells: [text], y, h: 20 });
    const merged = mergeDocumentPage(
      [row("Header", 0), row("A", 40), row("B", 80), row("C", 120)],
      [row("Header", 0), row("C", 40), row("D", 80)],
    );
    expect(merged.added.map((item) => item.cells[0])).toEqual(["D"]);
  });

  test("reads the chosen pane to its end without losing or repeating rows", async () => {
    const rows = invoices(30);
    const doc = table(rows);
    const result = await executeHostRequest(
      { action: "read_document", element: "Invoices" },
      state({ documentRead: { current: null } }),
      actuator(doc.patch),
    );
    expect(result.ok).toBe(true);
    expect(new Set(doc.scrolled)).toEqual(new Set(["table"]));
    expect(result.document?.coverage).toBe("end_reached");
    expect(result.document?.rows.map((row) => row.cells)).toEqual(rows);
    expect(result.document?.continuation).toBeNull();
  });

  test("exposes a continuation at the budget and resumes from it", async () => {
    const rows = invoices(40);
    const doc = table(rows);
    const documentRead: { current: HostDocumentSession | null } = { current: null };
    const host = actuator(doc.patch);
    const first = await executeHostRequest(
      { action: "read_document", element: "Invoices", maxPages: 1 },
      state({ documentRead }),
      host,
    );
    expect(first.document?.coverage).toBe("partially_read");
    const token = first.document?.continuation;
    expect(token).toBeTruthy();
    const second = await executeHostRequest(
      { action: "read_document", target: token },
      state({ documentRead }),
      host,
    );
    expect(second.document?.coverage).toBe("end_reached");
    const all = [...(first.document?.rows ?? []), ...(second.document?.rows ?? [])];
    expect(all.map((row) => row.cells)).toEqual(rows);
    const stale = await executeHostRequest(
      { action: "read_document", target: token },
      state({ documentRead }),
      host,
    );
    expect(stale.ok).toBe(false);
  });

  test("reports partial coverage when reading starts partway or cannot move", async () => {
    const mid = await executeHostRequest(
      { action: "read_document", element: "Invoices", query: "INV-999" },
      state(),
      actuator(table(invoices(20), 200).patch),
    );
    expect(mid.document?.coverage).toBe("partially_read");
    expect(mid.document?.reason).toContain("read so far");

    const stuck = await executeHostRequest(
      { action: "read_document" },
      state(),
      actuator({ elements: async () => [control("Only row", 300, 300)] }),
    );
    expect(stuck.document?.coverage).toBe("blocked");
    expect(stuck.verified).toBe(false);
  });

  test("stops at a matching row", async () => {
    const result = await executeHostRequest(
      { action: "read_document", element: "Invoices", query: "INV-112" },
      state(),
      actuator(table(invoices(40)).patch),
    );
    expect(result.document?.matches).toEqual([12]);
    expect(result.document?.coverage).toBe("partially_read");
  });

  test("aims the wheel inside the pane and away from nested scrollers", () => {
    const outer: HostScrollPane = {
      id: "o",
      name: "Page",
      role: "Document",
      x: 0,
      y: 0,
      w: 800,
      h: 600,
    };
    const inner: HostScrollPane = {
      id: "i",
      name: "Feed",
      role: "List",
      x: 300,
      y: 200,
      w: 200,
      h: 200,
    };
    expect(chooseScrollPane([outer, inner], { anchor: { x: 400, y: 300 } })?.id).toBe("i");
    const spot = paneWheelPoint(outer, [outer, inner]);
    expect(spot.x >= 300 && spot.x <= 500 && spot.y >= 200 && spot.y <= 400).toBe(false);
  });

  test("is accepted by the model schema", () => {
    expect(HOST_COMPUTER_PARAMETERS.safeParse({ action: "read_document" }).success).toBe(true);
    expect(
      HOST_COMPUTER_PARAMETERS.safeParse({
        action: "read_document",
        continuation: "doc-2",
        maxPages: 3,
      }).success,
    ).toBe(true);
    expect(
      HOST_COMPUTER_PARAMETERS.safeParse({
        action: "drag",
        x: 1,
        y: 1,
        toX: 2,
        toY: 2,
        toDisplay: 1,
      }).success,
    ).toBe(true);
  });
});

describe("multi-monitor drags", () => {
  test("drags onto a monitor with a negative origin and verifies the drop", async () => {
    const dest = expectedFrame(left);
    const end = modelPointToPointer(640, 360, dest, "physical");
    expect(end.x).toBe(-960);
    let path: Array<{ x: number; y: number }> = [];
    const order: string[] = [];
    const result = await executeHostRequest(
      { action: "drag", x: 200, y: 200, toX: 640, toY: 360, target: "display:1", dragMode: "move" },
      state(),
      actuator({
        move: async () => void order.push("move"),
        drag: async (points) => {
          order.push("drag");
          path = points.map(({ x, y }) => ({ x, y }));
        },
        releaseInput: async () => void order.push("release"),
        elementsAt: async (x) => {
          const dropped = path.length > 0;
          if (x < 0)
            return dropped
              ? [control("report.pdf", end.x, end.y)]
              : [control("Folder", 0 - 100, 0)];
          return dropped ? [] : [control("report.pdf", 200, 200)];
        },
      }),
    );
    expect(order).toEqual(["move", "drag", "release"]);
    expect(path[0]).toEqual({ x: 200, y: 200 });
    expect(path[path.length - 1]).toEqual({ x: end.x, y: end.y });
    for (const point of path)
      expect(displayAtPointer([main, left], point.x, point.y, "physical")).not.toBeNull();
    expect(result.verified).toBe(true);
    expect(result.frame?.displayId).toBe("left");
  });

  test("maps each waypoint through its own display", () => {
    const from = modelPointToPointer(100, 300, expectedFrame(main), "physical");
    const to = modelPointToPointer(100, 300, expectedFrame(left), "physical");
    const { path } = crossDisplayPath(from, to, [main, left], "physical", "visible");
    for (const point of path) {
      const on = displayAtPointer([main, left], point.x, point.y, "physical");
      expect(on).not.toBeNull();
      if (on?.id === "left") expect(point.x).toBe(Math.round(-1920 + (point.dipX + 1280) * 1.5));
    }
  });

  test("recalculates the transform after a DPI change", async () => {
    const scaled = { ...main, scaleFactor: 2 };
    let path: Array<{ x: number; y: number }> = [];
    await executeHostRequest(
      { action: "drag", x: 100, y: 100, toX: 300, toY: 200 },
      state({ displays: [scaled] }),
      actuator({ drag: async (points) => void (path = points) }),
    );
    expect(path[0]).toMatchObject({ x: 200, y: 200 });
    expect(path[path.length - 1]).toMatchObject({ x: 600, y: 400 });
  });

  test("follows a window that moved since the screenshot", async () => {
    const geometry = createHostGeometryMemory();
    let bounds = { x: 0, y: 0, w: 1000, h: 700 };
    let path: Array<{ x: number; y: number }> = [];
    const host = actuator({
      windowAt: async () => ({ pid: 7, title: "Invoices", app: "app", bounds }),
      drag: async (points) => void (path = points),
    });
    const shot = await executeHostRequest({ action: "screenshot" }, state({ geometry }), host);
    bounds = { x: 100, y: 20, w: 1000, h: 700 };
    await executeHostRequest(
      { action: "drag", x: 200, y: 200, toX: 400, toY: 300 },
      state({ geometry, frame: shot.frame }),
      host,
    );
    expect(path[0]).toMatchObject({ x: 300, y: 220 });
    expect(path[path.length - 1]).toMatchObject({ x: 500, y: 320 });
  });

  test("releases the button when a drag fails", async () => {
    let released = 0;
    const result = await executeHostRequest(
      { action: "drag", x: 100, y: 100, toX: 300, toY: 200 },
      state(),
      actuator({
        drag: async () => {
          throw new Error("drag cancelled");
        },
        releaseInput: async () => void (released += 1),
      }),
    );
    expect(result.ok).toBe(false);
    expect(released).toBe(1);
  });

  test("refuses a missing destination display and a layout change before pressing", async () => {
    let drags = 0;
    const missing = await executeHostRequest(
      { action: "drag", x: 1, y: 1, toX: 2, toY: 2, toDisplay: 5 },
      state(),
      actuator({ drag: async () => void (drags += 1) }),
    );
    expect(missing.error).toContain("not connected");
    let reads = 0;
    const changed = await executeHostRequest(
      { action: "drag", x: 1, y: 1, toX: 2, toY: 2 },
      state(),
      actuator({
        displays: () => ((reads += 1) === 1 ? [main] : [{ ...main, dipX: 10 }]),
        drag: async () => void (drags += 1),
      }),
    );
    expect(changed.error).toContain("layout changed");
    expect(drags).toBe(0);
    expect(
      parseHostRequest({ action: "drag", x: 1, y: 1, toX: 2, toY: 2, target: "display:1" }),
    ).toMatchObject({
      request: { toDisplay: 1 },
    });
  });
});

describe("reconnect", () => {
  test("stays paused until reconnect and Resume, then needs a fresh observation", async () => {
    const link = createHostLinkState();
    const host = actuator();
    const marks = { list: [] as NonNullable<HostExecState["marks"]>["list"] };
    const first = await executeHostRequest({ action: "screenshot" }, state({ link, marks }), host);
    const old = link.observationId;
    disconnectHostLink(link);
    const down = await executeHostRequest({ action: "screenshot" }, state({ link, marks }), host);
    expect(down).toMatchObject({ paused: true, disconnected: true });
    expect(resumeHostLink(link)).toBe(false);
    reconnectHostLink(link);
    expect(
      (await executeHostRequest({ action: "screenshot" }, state({ link, marks }), host)).paused,
    ).toBe(true);
    expect(resumeHostLink(link)).toBe(true);

    marks.list = [{ id: 1, name: "icon", source: "icon", x: 10, y: 10 }];
    for (const request of [
      { action: "click", mark: 1 },
      { action: "click", x: 10, y: 10 },
    ]) {
      const refused = await executeHostRequest(
        request,
        state({ link, marks, frame: first.frame }),
        host,
      );
      expect(refused).toMatchObject({ ok: false, stale: true, inputIssued: false });
    }
    expect(marks.list).toEqual([]);

    const fresh = await executeHostRequest(
      { action: "screenshot" },
      state({ link, marks, observationId: old }),
      host,
    );
    expect(fresh.ok).toBe(true);
    const retired = await executeHostRequest(
      { action: "click", x: 10, y: 10 },
      state({ link, marks, frame: fresh.frame, observationId: old }),
      host,
    );
    expect(retired.stale).toBe(true);
    const ok = await executeHostRequest(
      { action: "click", x: 10, y: 10 },
      state({ link, marks, frame: fresh.frame, observationId: link.observationId }),
      host,
    );
    expect(ok.ok).toBe(true);
  });

  test("keeps rejecting duplicate actionIds across a reconnect", async () => {
    const link = createHostLinkState();
    const host = actuator();
    expect(
      (await executeHostRequest({ action: "screenshot" }, state({ link, actionId: "a1" }), host))
        .ok,
    ).toBe(true);
    disconnectHostLink(link);
    reconnectHostLink(link);
    resumeHostLink(link);
    const again = await executeHostRequest(
      { action: "screenshot" },
      state({ link, actionId: "a1" }),
      host,
    );
    expect(again).toMatchObject({ ok: false, duplicate: true });
  });

  test("inspects the destination of an uncertain write before more input", async () => {
    const link = createHostLinkState();
    const uncertainWrite = { pending: null };
    let value = "Draft";
    let fail = true;
    let writes = 0;
    const host = actuator({
      readField: async () => ({ id: "d", name: "Editor", value }),
      typeText: async (text) => {
        writes += 1;
        value += text;
        if (fail) throw Object.assign(new Error("host helper stopped"), { disconnected: true });
      },
    });
    const write = { action: "type", typeMode: "append", text: " INV-085" };
    const lost = await executeHostRequest(write, state({ link, uncertainWrite }), host);
    expect(lost).toMatchObject({
      paused: true,
      disconnected: true,
      inputIssued: true,
      lostAck: true,
    });
    fail = false;
    reconnectHostLink(link);
    resumeHostLink(link);
    expect((await executeHostRequest(write, state({ link, uncertainWrite }), host)).stale).toBe(
      true,
    );
    const look = await executeHostRequest(
      { action: "screenshot" },
      state({ link, uncertainWrite }),
      host,
    );
    expect(look.inspection).toMatchObject({
      status: "inspected",
      detail: "The text already landed.",
    });
    await executeHostRequest(write, state({ link, uncertainWrite, frame: look.frame }), host);
    expect(writes).toBe(1);
  });

  test("blocks input after a timed-out write until the destination is inspected", async () => {
    const link = createHostLinkState();
    let clicks = 0;
    const host = actuator({
      button: async () => {
        clicks += 1;
        if (clicks === 1) throw new Error("host action timed out");
      },
    });
    await executeHostRequest({ action: "click", x: 50, y: 50 }, state({ link }), host);
    const blocked = await executeHostRequest(
      { action: "key", key: "enter" },
      state({ link }),
      host,
    );
    expect(blocked.error).toContain("Inspect the destination");
    const look = await executeHostRequest({ action: "screenshot" }, state({ link }), host);
    expect(look.inspection?.status).toBe("inspected");
    const next = await executeHostRequest(
      { action: "key", key: "enter" },
      state({ link, frame: look.frame }),
      host,
    );
    expect(next.ok).toBe(true);
  });
});

describe("document identity", () => {
  test("a continuation is bound to its window and document", async () => {
    const doc = table(invoices(40));
    const documentRead: { current: HostDocumentSession | null } = { current: null };
    let identity = { title: "Invoices", token: "w1", document: "d1" };
    const host = actuator({ ...doc.patch, frontIdentity: async () => identity });
    const first = await executeHostRequest(
      { action: "read_document", element: "Invoices", maxPages: 1 },
      state({ documentRead }),
      host,
    );
    const target = first.document?.continuation;
    expect(target).toBeTruthy();
    const scrolls = doc.scrolled.length;
    for (const other of [
      { ...identity, token: "w2" },
      { ...identity, document: "d2" },
    ]) {
      identity = other;
      const refused = await executeHostRequest(
        { action: "read_document", target },
        state({ documentRead }),
        host,
      );
      expect(refused.ok).toBe(false);
    }
    expect(doc.scrolled.length).toBe(scrolls);
  });

  test("reading stops when the document changes midway", async () => {
    const doc = table(invoices(40));
    const result = await executeHostRequest(
      { action: "read_document", element: "Invoices" },
      state(),
      actuator({
        ...doc.patch,
        frontIdentity: async () => ({
          title: "Invoices",
          token: "w1",
          document: doc.scrolled.length ? "d2" : "d1",
        }),
      }),
    );
    expect(doc.scrolled.length).toBe(1);
    expect(result.document?.coverage).toBe("partially_read");
    expect(result.document?.rowsRead).toBe(10);
  });
});
