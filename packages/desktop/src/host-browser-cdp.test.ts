import { afterAll, describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import {
  HOST_CDP_PORTS,
  HostCdpSession,
  hostCdpViewportMapping,
  discoverHostBrowserCdpUrl,
  looksLikeChromiumWindow,
  withHostCdpSession,
} from "./host-browser-cdp.ts";

const env = { AGENTOS_HOST_BROWSER_CDP_URL: "http://127.0.0.1:1" };
const front = "Ledger - Google Chrome";
const click = { action: "click", element: "Open" } as const;

describe("Browser discovery", () => {
  test("a non-browser Ledger or Knowledge window does not trigger port probes", () => {
    expect(looksLikeChromiumWindow("Ledger - Excel")).toBe(false);
    expect(looksLikeChromiumWindow("Knowledge Base - Word")).toBe(false);
    expect(looksLikeChromiumWindow("Inbox", "msedge.exe")).toBe(true);
  });

  test("all probes start together and use the same deadline, preserving port priority", async () => {
    const signals: AbortSignal[] = [];
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const probe = discoverHostBrowserCdpUrl({}, (async (url: string, init: RequestInit) => {
      const { port } = new URL(url);
      signals.push(init.signal as AbortSignal);
      if (port === "9222") await wait;
      return Response.json({ webSocketDebuggerUrl: `ws://localhost:${port}/devtools/browser/id` });
    }) as typeof fetch);
    expect(signals).toHaveLength(HOST_CDP_PORTS.length);
    expect(new Set(signals).size).toBe(1);
    release();
    expect(await probe).toBe("ws://127.0.0.1:9222/devtools/browser/id");
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  test("ignores non-browser and non-local sockets and honors fixed overrides", async () => {
    const endpoints = [
      "ws://other.example:9222/devtools/browser/id",
      "ws://127.0.0.1:9229/node-inspector",
      "ws://127.0.0.1:1234/devtools/browser/id",
    ];
    const fetcher = (async () =>
      Response.json({ webSocketDebuggerUrl: endpoints.shift() })) as typeof fetch;
    expect(await discoverHostBrowserCdpUrl(env, fetcher)).toBe(env.AGENTOS_HOST_BROWSER_CDP_URL);
    expect(endpoints).toHaveLength(3);
    expect(await discoverHostBrowserCdpUrl({}, fetcher)).toBeNull();
  });

  test("a closed port set is probed only once per request and retried on the next", async () => {
    const original = globalThis.fetch;
    let probes = 0;
    globalThis.fetch = (async () => {
      probes++;
      throw new Error("closed");
    }) as typeof fetch;
    try {
      for (let request = 1; request <= 2; request++) {
        await withHostCdpSession(async (session) => {
          await session.inspectSensitive(front);
          const result = await session.act(front, click);
          expect(result?.ok).toBe(false);
          expect(result?.summary).toContain("falling back to UIA");
        }, {});
        expect(probes).toBe(request * HOST_CDP_PORTS.length);
      }
    } finally {
      globalThis.fetch = original;
    }
  });
});

async function withFakeBrowser(run: (state: ReturnType<typeof browserState>) => Promise<void>) {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const original = chromium.connectOverCDP;
  const state = browserState();
  chromium.connectOverCDP = async () => {
    state.connections++;
    return {
      contexts: () => [{ pages: () => [state.page, ...state.otherPages] }],
      close: async () => state.closed++,
    };
  };
  try {
    await run(state);
  } finally {
    chromium.connectOverCDP = original;
  }
}

function browserState() {
  const state = {
    connections: 0,
    closed: 0,
    probes: 0,
    sensitiveReads: 0,
    controlCounts: 0,
    url: "https://example.test/ledger",
    focused: true,
    otherPages: [] as unknown[],
    sensitive: "",
    controls: ["button"],
    events: [] as string[],
    duringLookup: () => {},
    duringInput: () => {},
  };
  const locator = (roles: string[], visible = false) => ({
    roles,
    or: (other: { roles: string[] }) => locator([...roles, ...other.roles]),
    filter: (options: { visible: boolean }) => locator(roles, options.visible),
    count: async () => {
      state.controlCounts++;
      state.duringLookup();
      return state.controls.filter((role) => roles.includes(role)).length;
    },
    click: async () => {
      state.events.push(visible ? "click" : "unfiltered click");
      state.duringInput();
    },
  });
  const page = {
    url: () => state.url,
    isClosed: () => false,
    evaluate: async () => {
      state.probes++;
      return {
        title: "Ledger",
        url: state.url,
        visibilityState: "visible",
        hidden: false,
        focused: state.focused,
      };
    },
    locator: (selector: string) => ({
      count: async () => {
        state.sensitiveReads++;
        return state.sensitive && selector.includes(state.sensitive) ? 1 : 0;
      },
    }),
    getByRole: (role: string, options: { name: string; exact: boolean }) =>
      locator(options.exact && options.name === "Open" ? [role] : []),
  };
  return Object.assign(state, { page });
}

describe("Request-scoped browser input", () => {
  test("attaches once, checks all roles in one count, and rechecks focus before input", () =>
    withFakeBrowser(async (state) => {
      await withHostCdpSession(async (session) => {
        expect((await session.inspectSensitive(front)).sensitive).toBe(false);
        const outcome = await session.act(front, click, async () => {
          state.events.push("guard");
        });
        expect(outcome?.ok).toBe(true);
        expect(state.closed).toBe(0);
      }, env);
      expect(state).toMatchObject({
        connections: 1,
        closed: 1,
        probes: 3,
        sensitiveReads: 3,
        controlCounts: 1,
        events: ["guard", "click"],
      });
    }));

  test("a new request inspects again and will not act on a newly sensitive page", () =>
    withFakeBrowser(async (state) => {
      await withHostCdpSession((session) => session.inspectSensitive(front), env);
      state.sensitive = "one-time-code";
      await withHostCdpSession(async (session) => {
        expect((await session.inspectSensitive(front)).reason).toBe("2fa");
        expect((await session.act(front, click))?.blocked).toBe(true);
      }, env);
      expect(state).toMatchObject({ connections: 2, closed: 2, events: [] });
    }));

  test("a replacement tab with the same title and URL cannot inherit inspection", () =>
    withFakeBrowser(async (state) => {
      await withHostCdpSession(async (session) => {
        await session.inspectSensitive(front);
        state.page = { ...state.page };
        expect((await session.act(front, click))?.blocked).toBe(true);
      }, env);
      expect(state.events).toEqual([]);
    }));

  test("a stale title cannot override a different focused page", () =>
    withFakeBrowser(async (state) => {
      state.focused = false;
      state.otherPages.push({
        ...state.page,
        evaluate: async () => ({
          ...(await state.page.evaluate()),
          title: "Weather",
          focused: true,
        }),
      });
      expect((await withHostCdpSession((s) => s.act(front, click), env))?.blocked).toBe(true);
      expect(state.events).toEqual([]);
    }));

  test("blocks navigation during lookup and cross-role duplicates", () =>
    withFakeBrowser(async (state) => {
      state.controls.push("link");
      expect((await withHostCdpSession((s) => s.act(front, click), env))?.blocked).toBe(true);
      state.controls.pop();
      state.duringLookup = () => {
        state.url += "/changed";
      };
      expect((await withHostCdpSession((s) => s.act(front, click), env))?.blocked).toBe(true);
      expect(state.events).toEqual([]);
    }));

  test("an interrupted guard issues nothing and ambiguous delivery never retries", () =>
    withFakeBrowser(async (state) => {
      const fail = async () => {
        throw new Error("interrupted");
      };
      expect((await withHostCdpSession((s) => s.act(front, click, fail), env))?.blocked).toBe(true);
      state.duringInput = () => {
        throw new Error("timeout");
      };
      expect((await withHostCdpSession((s) => s.act(front, click), env))?.uncertain).toBe(true);
      expect(state.events).toEqual(["click"]);
      expect(state.closed).toBe(2);
    }));

  test("blocked and uncertain results carry an explicit disposition", () =>
    withFakeBrowser(async (state) => {
      state.controls.push("link");
      const blocked = await withHostCdpSession((s) => s.act(front, click), env);
      expect(blocked?.blocked).toBe(true);
      expect(blocked?.disposition).toBe("ambiguous");
      state.controls.pop();
      state.duringInput = () => {
        throw new Error("timeout");
      };
      const uncertain = await withHostCdpSession((s) => s.act(front, click), env);
      expect(uncertain?.uncertain).toBe(true);
      expect(uncertain?.disposition).toBe("unknown");
      expect(uncertain?.issued).toBe(true);
    }));
});

interface FakeTab {
  target: string;
  origin: number;
  url: string;
  title: string;
  visible: boolean;
  sensitive: string;
  read: Record<string, unknown>;
  duringRead: () => void;
  duringLookup: () => void;
  events: string[];
}

function fakeTab(target: string, extra: Partial<FakeTab> = {}): FakeTab {
  return {
    target,
    origin: 1_700_000_000_000.5,
    url: "https://example.test/ledger",
    title: "Ledger",
    visible: true,
    sensitive: "",
    read: {
      cells: [{ text: "Opening balance", role: "heading", x: 10, y: 20, w: 100, h: 16 }],
      uncovered: [{ x: 0, y: 100, w: 200, h: 100 }],
      masked: [],
      complete: true,
      sensitive: false,
      metrics: {
        dpr: 1.5,
        innerWidth: 1000,
        innerHeight: 600,
        outerWidth: 1000,
        outerHeight: 700,
        screenX: 100,
        screenY: 50,
      },
    },
    duringRead: () => {},
    duringLookup: () => {},
    events: [],
    ...extra,
  };
}

function fakePage(tab: FakeTab) {
  const locator = (found: boolean): Record<string, unknown> => ({
    found,
    or: (other: { found: boolean }) => locator(found || other.found),
    filter: () => locator(found),
    count: async () => {
      tab.duringLookup();
      return found ? 1 : 0;
    },
    click: async () => {
      tab.events.push("click");
    },
    fill: async () => {
      tab.events.push("fill");
    },
  });
  const cdp = {
    send: async (method: string) => {
      if (method === "Target.getTargetInfo") return { targetInfo: { targetId: tab.target } };
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: tab.target, loaderId: "L" + tab.origin } } };
      }
      throw new Error("unsupported " + method);
    },
    detach: async () => {},
  };
  return {
    url: () => tab.url,
    title: async () => tab.title,
    isClosed: () => false,
    context: () => ({ newCDPSession: async () => cdp }),
    evaluate: async (expression: string) => {
      expect(typeof expression).toBe("string");
      const state = {
        title: tab.title,
        url: tab.url,
        visibilityState: tab.visible ? "visible" : "hidden",
        hidden: !tab.visible,
        focused: tab.visible,
        visible: tab.visible,
        timeOrigin: tab.origin,
      };
      if (expression.includes("hostVisibleReader")) {
        const out = { ...tab.read, page: state };
        tab.duringRead();
        return out;
      }
      return state;
    },
    locator: (selector: string) => ({
      count: async () => (tab.sensitive && selector.includes(tab.sensitive) ? 1 : 0),
      innerText: async () => "outline",
    }),
    accessibility: { snapshot: async () => null },
    getByRole: (role: string) => locator(role === "button"),
    getByLabel: () => locator(true),
    getByText: () => locator(false),
    keyboard: {
      type: async () => {
        tab.events.push("type");
      },
    },
  };
}

async function withTabs(tabs: FakeTab[], run: () => Promise<void>) {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const original = chromium.connectOverCDP;
  // Each connection gets fresh page objects, as separate Playwright clients do.
  chromium.connectOverCDP = async () => {
    const pages = tabs.map(fakePage);
    return { contexts: () => [{ pages: () => pages }], close: async () => {} };
  };
  try {
    await run();
  } finally {
    chromium.connectOverCDP = original;
  }
}

const identityOf = async (window = front) =>
  (await withHostCdpSession((s) => s.identity(window), env))?.document ?? null;

describe("Document identity", () => {
  test("is opaque and stable across sessions", async () => {
    await withTabs([fakeTab("TARGET-A")], async () => {
      const first = await identityOf();
      expect(first).toMatch(/^[a-z0-9:._-]{8,80}$/);
      expect(first).not.toContain("example");
      expect(first?.toLowerCase()).not.toContain("target-a");
      expect(await identityOf()).toBe(first);
    });
  });

  test("differs for a same-titled tab, a reload and a navigation", async () => {
    const a = fakeTab("A");
    const b = fakeTab("B", { visible: false });
    await withTabs([a, b], async () => {
      const first = await identityOf();
      a.visible = false;
      b.visible = true;
      const second = await identityOf();
      b.origin += 10;
      const third = await identityOf();
      b.url += "#next";
      const fourth = await identityOf();
      expect(first).not.toBeNull();
      expect(new Set([first, second, third, fourth]).size).toBe(4);
    });
  });

  test("is null when the tab cannot be confirmed", async () => {
    await withTabs([fakeTab("A"), fakeTab("B")], async () => {
      expect(await identityOf()).toBeNull();
    });
    await withTabs([fakeTab("A")], async () => {
      expect(await identityOf("Other - Google Chrome")).toBeNull();
      expect(await identityOf("Notepad")).toBeNull();
    });
  });
});

describe("Bound documents", () => {
  const refused = { ok: false, disposition: "changed", issued: false };

  test("the same document accepts input", async () => {
    const tab = fakeTab("A");
    await withTabs([tab], async () => {
      const id = await identityOf();
      const out = await withHostCdpSession((s) => {
        s.bindDocument(id);
        return s.act(front, click);
      }, env);
      expect(out?.ok).toBe(true);
      expect(tab.events).toEqual(["click"]);
    });
  });

  test("another document refuses every action before input", async () => {
    const a = fakeTab("A");
    const b = fakeTab("B", { visible: false });
    await withTabs([a, b], async () => {
      const id = await identityOf();
      a.visible = false;
      b.visible = true;
      for (const action of [
        click,
        { action: "type", element: "Open", text: "x" },
        { action: "type", text: "x" },
        { action: "snapshot" },
      ] as const) {
        let guarded = false;
        const out = await withHostCdpSession((s) => {
          s.bindDocument(id);
          return s.act(front, action, async () => {
            guarded = true;
          });
        }, env);
        expect(out).toMatchObject(refused);
        expect(guarded).toBe(false);
      }
      expect(b.events).toEqual([]);
    });
  });

  test("a reload during lookup is refused before the input guard", async () => {
    const tab = fakeTab("A");
    await withTabs([tab], async () => {
      const id = await identityOf();
      tab.duringLookup = () => {
        tab.origin += 5;
      };
      let guarded = false;
      const out = await withHostCdpSession((s) => {
        s.bindDocument(id);
        return s.act(front, click, async () => {
          guarded = true;
        });
      }, env);
      expect(out).toMatchObject(refused);
      expect(guarded).toBe(false);
      expect(tab.events).toEqual([]);
    });
  });

  test("a bound document that cannot be confirmed never falls back", async () => {
    await withTabs([], async () => {
      const out = await withHostCdpSession((s) => {
        s.bindDocument("doc-gone");
        return s.act(front, click);
      }, env);
      expect(out).toMatchObject(refused);
    });
  });

  test("unbinding restores ordinary input", async () => {
    const tab = fakeTab("A");
    await withTabs([tab], async () => {
      const out = await withHostCdpSession((s) => {
        s.bindDocument("doc-other");
        s.bindDocument(null);
        return s.act(front, click);
      }, env);
      expect(out?.ok).toBe(true);
    });
  });
});

describe("Visible text", () => {
  const read = (bounds?: { x: number; y: number; w: number; h: number }, window = front) =>
    withHostCdpSession((s) => s.readVisible(window, bounds), env);

  test("maps cells into physical pixels below the browser chrome", async () => {
    await withTabs([fakeTab("A")], async () => {
      const out = await read();
      expect(out?.document).toBe((await identityOf()) ?? "missing");
      expect(out?.viewport).toEqual({ x: 150, y: 225, w: 1500, h: 900 });
      expect(out?.cells[0]).toMatchObject({
        text: "Opening balance",
        role: "heading",
        x: 165,
        y: 255,
        w: 150,
        h: 24,
      });
      expect(out?.uncovered).toEqual([{ x: 150, y: 375, w: 300, h: 150 }]);
      expect(out?.complete).toBe(true);
    });
  });

  test("uses the given window bounds, including negative origins", async () => {
    await withTabs([fakeTab("A")], async () => {
      const out = await read({ x: -1920, y: 0, w: 1500, h: 1050 });
      expect(out?.viewport).toEqual({ x: -1920, y: 150, w: 1500, h: 900 });
    });
  });

  test("reports capped reads", async () => {
    const tab = fakeTab("A");
    tab.read.complete = false;
    await withTabs([tab], async () => {
      expect((await read())?.complete).toBe(false);
    });
  });

  test("returns null for unconfirmed, sensitive, changed or malformed reads", async () => {
    await withTabs([fakeTab("A")], async () => {
      expect(await read(undefined, "Other - Google Chrome")).toBeNull();
    });
    await withTabs([fakeTab("A", { sensitive: "password" })], async () => {
      expect(await read()).toBeNull();
    });
    await withTabs([fakeTab("A", { url: "https://example.test/checkout" })], async () => {
      expect(await read()).toBeNull();
    });
    const changes: Array<(tab: FakeTab) => void> = [
      (tab) => {
        tab.url += "/next";
      },
      (tab) => {
        tab.origin += 1;
      },
      (tab) => {
        tab.visible = false;
      },
      (tab) => {
        tab.sensitive = "one-time-code";
      },
    ];
    for (const change of changes) {
      const tab = fakeTab("A");
      tab.duringRead = () => change(tab);
      await withTabs([tab], async () => {
        expect(await read()).toBeNull();
      });
    }
    const broken = fakeTab("A");
    broken.read = {};
    await withTabs([broken], async () => {
      expect(await read()).toBeNull();
    });
    const secret = fakeTab("A");
    secret.read.sensitive = true;
    await withTabs([secret], async () => {
      expect(await read()).toBeNull();
    });
  });

  test("reads the document reached after input and names it", async () => {
    const tab = fakeTab("A");
    await withTabs([tab], async () => {
      await withHostCdpSession(async (s) => {
        const before = (await s.identity(front))?.document ?? "";
        s.bindDocument(before);
        await s.inspectSensitive(front);
        tab.url += "/next";
        const now = (await s.identity(front))?.document ?? "missing";
        expect(now).not.toBe(before);
        expect((await s.readVisible(front))?.document).toBe(now);
        expect(await s.act(front, click)).toMatchObject({ disposition: "changed", issued: false });
      }, env);
    });
  });
});

describe("Viewport mapping", () => {
  for (const scale of [1, 1.25, 1.5, 2]) {
    for (const zoom of [0.8, 1, 1.25, 1.5]) {
      test("scale " + scale + " zoom " + zoom, () => {
        const dpr = scale * zoom;
        const metrics = {
          dpr,
          zoom,
          innerWidth: 1184 / zoom,
          innerHeight: 700 / zoom,
          outerWidth: 1200,
          outerHeight: 800,
          screenX: -1200,
          screenY: 40,
        };
        const expected = { x: -1192 * scale, y: 132 * scale, w: 1184 * scale, h: 700 * scale };
        const near = (got: typeof expected | undefined) => {
          for (const k of ["x", "y", "w", "h"] as const) {
            expect(Math.abs((got?.[k] ?? Number.NaN) - expected[k])).toBeLessThanOrEqual(1);
          }
        };
        near(hostCdpViewportMapping(metrics)?.viewport);
        near(
          hostCdpViewportMapping(
            { ...metrics, zoom: undefined },
            { x: -1200 * scale, y: 40 * scale, w: 1200 * scale, h: 800 * scale },
          )?.viewport,
        );
      });
    }
  }

  test("rejects impossible geometry", () => {
    const metrics = {
      dpr: 1,
      innerWidth: 1000,
      innerHeight: 600,
      outerWidth: 1000,
      outerHeight: 700,
      screenX: 0,
      screenY: 0,
    };
    expect(hostCdpViewportMapping({ ...metrics, dpr: 0 })).toBeNull();
    expect(hostCdpViewportMapping({ ...metrics, innerWidth: 0 })).toBeNull();
    expect(hostCdpViewportMapping(metrics, { x: 0, y: 0, w: 300, h: 200 })).toBeNull();
  });
});

async function launchChromium() {
  const { chromium } = createRequire(import.meta.url)("playwright");
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return null;
  }
}
const realBrowser = await launchChromium();
afterAll(async () => {
  await realBrowser?.close();
});

async function readReal(html: string, scale = 1) {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const context = await realBrowser.newContext({
    viewport: { width: 800, height: 600 },
    deviceScaleFactor: scale,
  });
  const page = await context.newPage();
  await page.route("https://example.test/**", (route: any) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: "<title>Ledger</title>" + html }),
  );
  await page.goto("https://example.test/ledger");
  const original = chromium.connectOverCDP;
  chromium.connectOverCDP = async () => ({ contexts: () => [context], close: async () => {} });
  const session = new HostCdpSession(env);
  try {
    const id = await session.identity(front);
    const out = await session.readVisible(front, { x: 0, y: 0, w: 800 * scale, h: 700 * scale });
    const again = await withHostCdpSession((s) => s.identity(front), env);
    await page.reload();
    const reloaded = await session.identity(front);
    return { id, out, again, reloaded };
  } finally {
    chromium.connectOverCDP = original;
    await context.close();
  }
}

describe.skipIf(!realBrowser)("Visible text in Chromium", () => {
  test("collects visible text and skips hidden, offscreen and secret content", async () => {
    const { id, out, again, reloaded } = await readReal(
      '<body style="margin:0;font:16px/20px sans-serif">' +
        "<h1 style='margin:0;font-size:20px'>Statement</h1>" +
        "<p style='margin:0'>Pay <b>now</b>, or <span>later</span>.</p>" +
        "<div>$<span>12</span>.50</div>" +
        "<div style='display:none'>gone1</div><div style='visibility:hidden'>gone2</div>" +
        "<div style='opacity:0'><span>gone3</span></div>" +
        "<span style='position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)'>gone4</span>" +
        "<div style='position:absolute;top:5000px'>gone5</div>" +
        "<div style='height:20px;overflow:hidden'><div>inside</div><div>gone6</div></div>" +
        "<input value='typed value'><input name='otp' value='918273'>" +
        "<input autocomplete='cc-exp' value='12/29'><input autocomplete='current-password' value='pw-secret'>" +
        "<select><option>One</option><option selected>Two</option></select>" +
        "<button>Save</button> <a href='#x'>Help</a>" +
        "<table><tr><th>Qty</th></tr><tr><td>7</td></tr></table>" +
        "<script>var gone7 = 1</script><style>.gone8{}</style>" +
        "</body>",
      2,
    );
    expect(id).not.toBeNull();
    expect(again).toEqual(id);
    expect(reloaded?.document).not.toBe(id?.document);
    expect(out?.document).toBe(id?.document ?? "missing");
    const all = out?.cells.map((c) => c.text) ?? [];
    expect(all).toEqual([
      "Statement",
      "Pay now, or later.",
      "$12.50",
      "inside",
      "typed value",
      "Two",
      "Save",
      "Help",
      "Qty",
      "7",
    ]);
    const role = (t: string) => out?.cells.find((c) => c.text === t)?.role;
    expect(role("Statement")).toBe("heading");
    expect(role("Save")).toBe("button");
    expect(role("Help")).toBe("link");
    expect(role("Qty")).toBe("columnheader");
    expect(role("7")).toBe("cell");
    expect(out?.viewport).toEqual({ x: 0, y: 200, w: 1600, h: 1200 });
    expect(out?.cells[0]?.y).toBeGreaterThanOrEqual(196);
    expect(out?.cells[0]?.y).toBeLessThan(210);
    expect(out?.masked).toHaveLength(3);
    expect(out?.complete).toBe(true);
  }, 20_000);

  test("reports canvases, frames and large images as uncovered", async () => {
    const { out } = await readReal(
      "<body style='margin:0'><canvas width=200 height=100 style='display:block'></canvas>" +
        "<iframe style='display:block;border:0;width:300px;height:100px' srcdoc='<p>framed</p>'></iframe>" +
        "<img style='display:block;width:300px;height:150px' alt='chart'>" +
        "<img style='width:16px;height:16px' alt='icon'></body>",
    );
    expect(out?.uncovered).toEqual([
      { x: 0, y: 100, w: 200, h: 100 },
      { x: 0, y: 200, w: 300, h: 100 },
      { x: 0, y: 300, w: 300, h: 150 },
    ]);
    expect(out?.cells).toEqual([]);
  }, 20_000);

  test("keeps only the visible lines of a partly scrolled paragraph", async () => {
    const words = Array.from({ length: 200 }, (_, i) => "word" + i).join(" ");
    const { out } = await readReal(
      "<body style='margin:0'><div style='height:500px'></div>" +
        "<p style='margin:0;width:300px;font:16px/20px monospace'>" +
        words +
        "</p></body>",
    );
    const text = out?.cells.map((c) => c.text).join(" ") ?? "";
    expect(text).toContain("word0");
    expect(text).not.toContain("word199");
    expect(out?.cells[0]?.clipped).toBe(true);
    for (const c of out?.cells ?? []) expect(c.y + c.h).toBeLessThanOrEqual(701);
  }, 20_000);

  test("marks a capped read incomplete", async () => {
    const many = Array.from(
      { length: 3000 },
      (_, i) =>
        "<i style='position:absolute;font-size:4px;left:" +
        (i % 60) * 13 +
        "px;top:" +
        Math.floor(i / 60) * 10 +
        "px'>" +
        i +
        "</i>",
    ).join("");
    const { out } = await readReal("<body style='margin:0'>" + many + "</body>");
    expect(out?.complete).toBe(false);
    expect(out?.cells.length).toBeGreaterThan(100);
    expect(out?.cells.length).toBeLessThan(3000);
  }, 20_000);
});
