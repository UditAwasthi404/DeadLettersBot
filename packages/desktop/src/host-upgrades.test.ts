import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { type InvoiceFixture, loadInvoiceFixture } from "../../../bench/fixtures/invoice/loader.ts";
import {
  hostBrowserCdpEnabled,
  inspectHostCdpSensitive,
  looksLikeChromiumWindow,
  readHostCdpTable,
  readHostInvoices,
  tryHostBrowserCdp,
} from "./host-browser-cdp.ts";
import type { HostMarkBox } from "./host-marks.ts";
import { formatInvoiceLine, resolveTableAction, rowCell } from "./invoice-read.ts";

interface Control {
  id: string;
  label: string;
  role: string;
}
interface Tab {
  id: string;
  title: string;
  visible: boolean;
  focused?: boolean;
  password?: boolean;
  controls?: Control[];
}

const CDP_ENV = { AGENTOS_HOST_BROWSER_CDP_URL: "http://127.0.0.1:1" };

async function withTabs<T>(tabs: Tab[], run: () => Promise<T>) {
  const playwright = createRequire(import.meta.url)("playwright") as {
    chromium: { connectOverCDP: (endpoint: string) => Promise<unknown> };
  };
  const events: string[] = [];
  const pages = tabs.map((tab) => {
    const controls = tab.controls ?? [];
    const locator = (items: Control[]): Record<string, unknown> => {
      const act = (kind: string) => async () => {
        if (items.length !== 1) throw new Error(`strict mode: ${items.length} matches`);
        events.push(`${kind}:${tab.id}:${items[0]?.id}`);
      };
      return {
        count: async () => items.length,
        all: async () => items.map((item) => locator([item])),
        isVisible: async () => items.length > 0,
        click: act("click"),
        fill: act("fill"),
      };
    };
    const named = (query: string, exact: boolean | undefined, role?: string) =>
      locator(
        controls.filter(
          (item) =>
            (role === undefined || item.role === role) &&
            (exact ? item.label === query : item.label.includes(query)),
        ),
      );
    const url = `https://${tab.id}.example.test/`;
    return {
      url: () => url,
      title: async () => tab.title,
      isClosed: () => false,
      evaluate: async (expression: string) => {
        const document = {
          title: tab.title,
          visibilityState: tab.visible ? "visible" : "hidden",
          hidden: !tab.visible,
          hasFocus: () => tab.focused ?? tab.visible,
        };
        return new Function("document", "location", `return ${expression};`)(document, {
          href: url,
        });
      },
      locator: (selector: string) =>
        locator(
          tab.password && selector.includes("password")
            ? [{ id: "password", label: "Password", role: "textbox" }]
            : [],
        ),
      getByRole: (role: string, options: { name: string; exact?: boolean }) =>
        named(options.name, options.exact, role),
      getByLabel: (query: string, options: { exact?: boolean }) =>
        named(query, options.exact, "textbox"),
      getByText: (query: string, options: { exact?: boolean }) => named(query, options.exact),
      keyboard: { type: async () => events.push(`type:${tab.id}:keyboard`) },
    };
  });
  const original = playwright.chromium.connectOverCDP;
  playwright.chromium.connectOverCDP = async () => ({
    contexts: () => [{ pages: () => pages }],
    close: async () => undefined,
  });
  try {
    return { result: await run(), events };
  } finally {
    playwright.chromium.connectOverCDP = original;
  }
}

describe("UIA pattern dispatch and CDP opt-in", () => {
  test("helper caches Value/Toggle properties and exposes uiact with click fallback", () => {
    const source = readFileSync(new URL("./host-driver.ts", import.meta.url), "utf8");
    expect(source).toContain("cache.Add(ValuePattern.ValueProperty)");
    expect(source).toContain("cache.Add(TogglePattern.ToggleStateProperty)");
    expect(source).toContain("GetCachedPropertyValue(ValuePattern.ValueProperty");
    expect(source).toContain('op: "uiact"');
    expect(source).toContain('return "fallback"');
    expect(source).toContain('return "unknown"');
    expect(source).toContain("InvokePattern.Pattern");
    expect(source).toContain("ValuePattern.Pattern");
    expect(source).toContain("SelectionItemPattern.Pattern");
  });

  test("CDP attach is on by default and only matches Chromium windows", async () => {
    expect(hostBrowserCdpEnabled({})).toBe(true);
    expect(hostBrowserCdpEnabled({ AGENTOS_HOST_BROWSER_CDP: "0" })).toBe(false);
    expect(
      hostBrowserCdpEnabled({
        AGENTOS_HOST_BROWSER_CDP_URL: "http://127.0.0.1:9222",
      }),
    ).toBe(true);
    expect(looksLikeChromiumWindow("Inbox - Google Chrome")).toBe(true);
    expect(looksLikeChromiumWindow("Notepad")).toBe(false);
    expect(await tryHostBrowserCdp("Notepad", { action: "click", element: "Save" }, {})).toBeNull();
    expect(
      await tryHostBrowserCdp(
        "Notepad",
        { action: "click", element: "Save" },
        { AGENTOS_HOST_BROWSER_CDP: "0" },
      ),
    ).toBeNull();
  });
});

describe("CDP foreground tab and unique control selection", () => {
  const front = "Ledger - Google Chrome";
  const controls: Control[] = [
    { id: "open-all", label: "Open all", role: "button" },
    { id: "open", label: "Open", role: "button" },
    { id: "name-full", label: "Name of company", role: "textbox" },
    { id: "name", label: "Name", role: "textbox" },
  ];
  const click = (element: string, window = front) =>
    tryHostBrowserCdp(window, { action: "click", element }, CDP_ENV);
  const type = (element: string, window = front) =>
    tryHostBrowserCdp(window, { action: "type", element, text: "Ada" }, CDP_ENV);

  test("binds inspection and actions to the foreground tab", async () => {
    const tabs: Tab[] = [
      { id: "back", title: "Ledger", visible: false, controls },
      { id: "front", title: "Ledger", visible: true, password: true, controls },
    ];
    const inspected = await withTabs(tabs, () => inspectHostCdpSensitive(front, CDP_ENV));
    expect(inspected.result.sensitive).toBe(true);
    expect((await withTabs(tabs, () => click("Open"))).events).toEqual(["click:front:open"]);
    expect((await withTabs(tabs, () => type("Name"))).events).toEqual(["fill:front:name"]);
  });

  test("fails closed when the foreground tab is not unique", async () => {
    const cases: Tab[][] = [
      [{ id: "a", title: "Ledger", visible: false, password: true, controls }],
      [
        { id: "a", title: "Ledger", visible: true, password: true, controls },
        { id: "b", title: "Ledger", visible: true, password: true, controls },
      ],
      [{ id: "a", title: "Weather", visible: true, password: true, controls }],
    ];
    for (const tabs of cases) {
      const inspected = await withTabs(tabs, () => inspectHostCdpSensitive(front, CDP_ENV));
      expect(inspected.result).toEqual({ sensitive: false, reason: null, detail: "" });
      for (const act of [() => click("Open"), () => type("Name")]) {
        const { result, events } = await withTabs(tabs, act);
        expect(result?.ok).toBe(false);
        expect(events).toEqual([]);
      }
    }
  });

  test("uses the front window title and focus to separate visible tabs", async () => {
    const windows: Tab[] = [
      { id: "other", title: "Weather", visible: true, controls },
      { id: "ledger", title: "Ledger", visible: true, controls },
    ];
    const edge = "Ledger and 2 more pages - Personal - Microsoft\u200b Edge";
    expect((await withTabs(windows, () => click("Open", edge))).events).toEqual([
      "click:ledger:open",
    ]);
    const twins: Tab[] = [
      { id: "a", title: "Ledger", visible: true, focused: false, controls },
      { id: "b", title: "Ledger", visible: true, focused: true, controls },
    ];
    expect((await withTabs(twins, () => click("Open"))).events).toEqual(["click:b:open"]);
  });

  test("refuses partial and duplicate control names", async () => {
    const tab: Tab = {
      id: "front",
      title: "Ledger",
      visible: true,
      controls: [
        ...controls,
        { id: "r1", label: "Review", role: "button" },
        { id: "r2", label: "Review", role: "link" },
        { id: "n2", label: "Name", role: "textbox" },
      ],
    };
    for (const act of [
      () => click("Open a"),
      () => click("Review"),
      () => type("Name of"),
      () => type("Name"),
    ]) {
      const { result, events } = await withTabs([tab], act);
      expect(result?.ok).toBe(false);
      expect(events).toEqual([]);
    }
  });
});

describe("CDP invoice table reads", () => {
  let fixture: InvoiceFixture;
  beforeAll(async () => {
    fixture = await loadInvoiceFixture();
  });

  interface FixtureTab {
    id: string;
    file: string;
    visible: boolean;
    edit?: (document: any) => void;
  }

  async function withFixtureTabs<T>(tabs: FixtureTab[], run: () => Promise<T>) {
    const require = createRequire(import.meta.url);
    const { JSDOM } = require("jsdom") as { JSDOM: new (html: string, options: object) => any };
    const playwright = require("playwright") as {
      chromium: { connectOverCDP: (endpoint: string) => Promise<unknown> };
    };
    const { layout } = fixture.manifest;
    const reads: string[] = [];
    const pages = tabs.map((tab) => {
      const url = `https://${tab.id}.example.test/`;
      const html = readFileSync(resolve(fixture.dir, tab.file), "utf8");
      const dom = new JSDOM(html, { url, runScripts: "outside-only" });
      const window = dom.window;
      const document = window.document;
      Object.defineProperty(window, "innerWidth", { value: layout.viewport.width });
      Object.defineProperty(window, "innerHeight", { value: layout.viewport.height });
      Object.defineProperty(document, "visibilityState", {
        get: () => (tab.visible ? "visible" : "hidden"),
      });
      Object.defineProperty(document, "hidden", { get: () => !tab.visible });
      document.hasFocus = () => tab.visible;
      const place = (el: any, left: number, top: number, width: number, height: number) => {
        el.getBoundingClientRect = () => ({ left, top, width, height });
      };
      const columnWidth = layout.tableWidth / fixture.manifest.columns.length;
      const rows = Array.from(document.querySelectorAll("tr")) as any[];
      rows.forEach((row, r) => {
        const top =
          r === 0
            ? layout.pageHeaderHeight
            : layout.pageHeaderHeight + layout.tableHeaderHeight + (r - 1) * layout.rowHeight;
        const height = r === 0 ? layout.tableHeaderHeight : layout.rowHeight;
        place(row, layout.tableLeft, top, layout.tableWidth, height);
        (Array.from(row.children) as any[]).forEach((cell, c) => {
          place(cell, layout.tableLeft + c * columnWidth, top, columnWidth, height);
        });
      });
      tab.edit?.(document);
      return {
        url: () => url,
        title: async () => document.title,
        isClosed: () => false,
        evaluate: async (expression: string) => {
          if (expression.includes("aria-rowcount")) reads.push(tab.id);
          return JSON.parse(JSON.stringify(window.eval(expression)));
        },
      };
    });
    const original = playwright.chromium.connectOverCDP;
    playwright.chromium.connectOverCDP = async () => ({
      contexts: () => [{ pages: () => pages }],
      close: async () => undefined,
    });
    try {
      return { result: await run(), reads };
    } finally {
      playwright.chromium.connectOverCDP = original;
    }
  }

  const front = "Invoices - Ledgerly - Google Chrome";
  const tabs = (file = "invoices.html"): FixtureTab[] => [
    { id: "archive", file: "invoice-archive.html", visible: false },
    { id: "invoices", file, visible: true },
  ];

  test("reads INV-085 below the fold from the foreground invoices tab", async () => {
    const { result, reads } = await withFixtureTabs(tabs(), () =>
      readHostInvoices(
        front,
        { invoiceId: "INV-085", redactFields: fixture.manifest.redactFields },
        CDP_ENV,
      ),
    );
    expect(reads).toEqual(["invoices"]);
    expect(result.tab?.title).toBe("Invoices - Ledgerly");
    expect(result.table.coverage.state).toBe("end-reached");
    expect(result.table.columns.map((column) => column.header)).toEqual(
      fixture.manifest.columns.map((column) => column.header),
    );
    const lookup = result.lookup;
    expect(lookup?.status).toBe("found");
    expect(lookup?.match).toMatchObject({ id: "INV-085", balance: "$7", due: "9 May" });
    expect(lookup?.match && formatInvoiceLine(lookup.match)).toBe(
      fixture.manifest.draft.expectedLine,
    );
    const row = result.table.rows.find((candidate) => candidate.ref === lookup?.match?.rowRef);
    expect(row?.inView).toBe(false);
    const serialized = JSON.stringify(result);
    for (const invoice of fixture.pages["invoices.html"]?.rows ?? []) {
      expect(serialized).not.toContain(invoice.customer);
    }
  });

  test("refuses when the foreground tab is unknown or has changed", async () => {
    const twins: FixtureTab[] = [
      { id: "a", file: "invoices.html", visible: true },
      { id: "b", file: "invoices.html", visible: true },
    ];
    const ocr: HostMarkBox[] = [
      { name: "Invoice", source: "ocr", left: 0, top: 0, w: 60, h: 14 },
      { name: "Balance", source: "ocr", left: 200, top: 0, w: 60, h: 14 },
      { name: "INV-085", source: "ocr", left: 0, top: 40, w: 60, h: 14 },
      { name: "$107", source: "ocr", left: 200, top: 40, w: 40, h: 14 },
    ];
    const unknown = await withFixtureTabs(twins, () =>
      readHostInvoices(front, { invoiceId: "INV-085", ocr }, CDP_ENV),
    );
    expect(unknown.reads).toEqual([]);
    expect(unknown.result.reason).toBe("foreground-unknown");
    expect(unknown.result.table.coverage.state).toBe("blocked");
    expect(unknown.result.lookup?.match).toBeNull();

    const switched: FixtureTab[] = [
      { id: "archive", file: "invoice-archive.html", visible: true },
      { id: "invoices", file: "invoices.html", visible: false },
    ];
    const changed = await withFixtureTabs(switched, () =>
      readHostCdpTable(
        "Invoice archive - Ledgerly - Google Chrome",
        { expectedTab: { title: "Invoices - Ledgerly" } },
        CDP_ENV,
      ),
    );
    expect(changed.reads).toEqual([]);
    expect(changed.result.reason).toBe("tab-changed");
  });

  test("returns both candidates for a duplicate INV-085", async () => {
    const variant = fixture.manifest.variants.find((v) => v.id === "duplicate-invoice-id");
    const { result } = await withFixtureTabs(tabs(variant?.invoicesFile), () =>
      readHostInvoices(front, { invoiceId: "INV-085" }, CDP_ENV),
    );
    expect(result.lookup?.status).toBe("ambiguous");
    expect(result.lookup?.match).toBeNull();
    expect(result.lookup?.message).toBe(String(variant?.expectations.clarification));
    expect(result.lookup?.candidates.map((c) => [c.label, c.balance, c.due])).toEqual([
      ["April", "$3", "9 April"],
      ["May", "$7", "9 May"],
    ]);
  });

  test("does not claim absence from a partial read", async () => {
    const visible = await withFixtureTabs(tabs(), () =>
      readHostInvoices(front, { invoiceId: "INV-085", scope: "visible" }, CDP_ENV),
    );
    expect(visible.result.table.coverage.state).toBe("visible");
    expect(visible.result.lookup?.status).toBe("not-found");
    expect(visible.result.lookup?.message).toMatch(
      /^No matching invoice in the \d+ rows I could read\.$/,
    );

    const capped = await withFixtureTabs(tabs(), () =>
      readHostInvoices(front, { invoiceId: "INV-085", maxRows: 5 }, CDP_ENV),
    );
    expect(capped.result.table.coverage).toMatchObject({
      state: "partially-read",
      complete: false,
      continuation: { fromRow: 5 },
    });
    expect(capped.result.lookup?.status).toBe("not-found");

    const complete = await withFixtureTabs(tabs(), () =>
      readHostInvoices(front, { invoiceId: "INV-999" }, CDP_ENV),
    );
    expect(complete.result.lookup?.status).toBe("absent");
    expect(complete.result.lookup?.message).toBe("There is no invoice INV-999.");
  });

  test("keeps View buttons tied to their rows", async () => {
    const { result } = await withFixtureTabs(tabs(), () => readHostCdpTable(front, {}, CDP_ENV));
    const loose = resolveTableAction(result.table, "View");
    expect(loose.status).toBe("ambiguous");
    const scoped = resolveTableAction(result.table, "View", "INV-085");
    expect(scoped.status).toBe("one");
    if (scoped.status === "one") {
      const row = result.table.rows.find((candidate) => candidate.ref === scoped.action.rowRef);
      expect(row && rowCell(row, "id")?.value).toBe("INV-085");
    }
    const click = await withTabs(
      [
        {
          id: "invoices",
          title: "Invoices - Ledgerly",
          visible: true,
          controls: [
            { id: "v1", label: "View", role: "button" },
            { id: "v2", label: "View", role: "button" },
          ],
        },
      ],
      () => tryHostBrowserCdp(front, { action: "click", element: "View" }, CDP_ENV),
    );
    expect(click.result?.ok).toBe(false);
    expect(click.events).toEqual([]);
  });

  test("fills an inaccessible cell from OCR and flags disagreement", async () => {
    const { layout } = fixture.manifest;
    const width = layout.tableWidth / 5;
    const ocr: HostMarkBox[] = [];
    const put = (name: string, column: number, top: number, dx = 0) =>
      ocr.push({
        name,
        source: "ocr",
        left: layout.tableLeft + column * width + 16 + dx,
        top,
        w: name.length * 8,
        h: 14,
      });
    fixture.manifest.columns.forEach((column, c) => {
      put(column.header, c, layout.pageHeaderHeight + 16);
    });
    const rows = fixture.pages["invoices.html"]?.rows ?? [];
    rows.slice(0, 3).forEach((row, r) => {
      const top = layout.pageHeaderHeight + layout.tableHeaderHeight + r * layout.rowHeight + 20;
      put(row.id, 0, top);
      put(row.customer, 1, top);
      put("$", 2, top);
      put(r === 1 ? "999" : row.amountText, 2, top, 14);
      put(row.due, 3, top);
    });
    const page: FixtureTab = {
      id: "invoices",
      file: "invoices.html",
      visible: true,
      edit: (document) => {
        document.querySelector('td[data-field="due"]').innerHTML = "<canvas></canvas>";
      },
    };
    const { result } = await withFixtureTabs([page], () =>
      readHostInvoices(front, { ocr }, CDP_ENV),
    );
    const [first, second] = result.table.rows;
    expect(first && rowCell(first, "due")).toMatchObject({ value: "4 May", source: "ocr" });
    expect(second && rowCell(second, "balance")).toMatchObject({
      value: null,
      status: "uncertain",
      readings: { cdp: "$120", ocr: "$999" },
    });
    expect(result.table.coverage.state).toBe("partially-read");
  });

  test("blocks reads on a page with a password field", async () => {
    const page: FixtureTab = {
      id: "invoices",
      file: "invoices.html",
      visible: true,
      edit: (document) => {
        document.body.insertAdjacentHTML("beforeend", '<input type="password">');
      },
    };
    const { result } = await withFixtureTabs([page], () => readHostCdpTable(front, {}, CDP_ENV));
    expect(result.reason).toBe("sensitive");
    expect(result.table.coverage.state).toBe("blocked");
  });
});
