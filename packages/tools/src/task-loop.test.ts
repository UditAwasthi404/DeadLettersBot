import { describe, expect, test } from "bun:test";
import { type TargetElement, cssToScreen, findElement } from "./computer-use.ts";
import { type DeskNode, FakeDesktop } from "./fake-desktop.ts";
import { type PlannedStep, type TaskReport, executeTask, parsePlainTask } from "./task-loop.ts";

/**
 * The legacy policy is the previous computer-use behavior, frozen here so the
 * scorecard stays honest after the runtime changes:
 * no banner dismissal, no wait for delayed content, no shadow/switch/menuitem,
 * marks are DOM indexes, unknown JPEG size ignores devicePixelRatio,
 * the OS pointer is CSS pixels, a login page is not a handoff, and an
 * unchanged name list follows the recovery hint onto a different button.
 */
interface TaskCase {
  id: string;
  instruction: string;
  steps: PlannedStep[];
  desk: () => FakeDesktop;
  prior?: (desk: FakeDesktop) => TargetElement[];
  mutate?: (desk: FakeDesktop) => void;
  success: (desk: FakeDesktop, report: TaskReport) => boolean;
}

const chrome = { x: 0, y: 36 };

function button(
  id: string,
  name: string,
  box: { x: number; y: number; width?: number; height?: number },
  extra: Partial<DeskNode> = {},
): DeskNode {
  return {
    id,
    role: "button",
    name,
    selector: `button[name='${name}']`,
    x: box.x,
    y: box.y,
    width: box.width ?? 120,
    height: box.height ?? 36,
    ...extra,
  };
}

function field(id: string, name: string, y: number): DeskNode {
  return {
    id,
    role: "textbox",
    name,
    selector: `input[name='${id}']`,
    x: 80,
    y,
    width: 320,
    height: 40,
  };
}

const tasks: TaskCase[] = [
  {
    id: "contact-form",
    instruction: "Fill the contact form and send it.",
    steps: [
      { action: "type", query: "Name", text: "Ada" },
      { action: "type", query: "Email", text: "ada@example.com" },
      { action: "type", query: "Message", text: "hello" },
      { action: "click", query: "Send message", expectText: "Thanks, we got your message" },
    ],
    desk: () =>
      new FakeDesktop({
        url: "https://shop.example/contact",
        chrome,
        nodes: [
          {
            id: "backdrop",
            role: "dialog",
            name: "Cookies",
            selector: "[role=dialog]",
            x: 0,
            y: 0,
            width: 1280,
            height: 800,
            overlay: true,
          },
          button(
            "accept",
            "Accept cookies",
            { x: 520, y: 700, width: 180 },
            {
              overlay: true,
              onClick: (desk) => {
                for (const node of desk.nodes) if (node.overlay) node.hidden = true;
              },
            },
          ),
          field("name", "Name", 120),
          field("email", "Email", 180),
          field("message", "Message", 240),
          button(
            "send",
            "Send message",
            { x: 80, y: 320 },
            {
              onClick: (desk) => {
                const filled = ["name", "email", "message"].every(
                  (id) => desk.nodes.find((node) => node.id === id)?.value,
                );
                if (filled) desk.text = "Thanks, we got your message";
              },
            },
          ),
        ],
      }),
    success: (desk) => desk.text.includes("Thanks, we got your message"),
  },
  {
    id: "search-result",
    instruction: "Search for the quarterly report and open it.",
    steps: [
      { action: "type", query: "Search", text: "quarterly" },
      { action: "click", query: "Search" },
      { action: "click", query: "Quarterly report", expectText: "Report body" },
    ],
    desk: () =>
      new FakeDesktop({
        url: "https://docs.example/search",
        chrome,
        nodes: [
          field("q", "Search", 40),
          button(
            "go",
            "Search",
            { x: 420, y: 40 },
            {
              onClick: (desk) => {
                const result = desk.nodes.find((node) => node.id === "result");
                if (result) result.appearAt = desk.clock + 400;
                desk.text = "Searching";
              },
            },
          ),
          {
            id: "result",
            role: "link",
            name: "Quarterly report",
            selector: "a[href='/report']",
            x: 80,
            y: 160,
            width: 240,
            height: 28,
            appearAt: 9_999,
            onClick: (desk) => {
              desk.text = "Report body";
              desk.url = "https://docs.example/report";
            },
          },
        ],
      }),
    success: (desk) => desk.text.includes("Report body"),
  },
  {
    id: "menu-switch",
    instruction: "Open settings and turn on email alerts.",
    steps: [
      { action: "click", query: "Settings" },
      { action: "click", query: "Email alerts", expectText: "Alerts on" },
    ],
    desk: () =>
      new FakeDesktop({
        url: "https://app.example/home",
        chrome,
        nodes: [
          {
            id: "settings",
            role: "menuitem",
            name: "Settings",
            selector: "[role=menuitem]",
            x: 20,
            y: 20,
            width: 140,
            height: 32,
            onClick: (desk) => {
              const toggle = desk.nodes.find((node) => node.id === "alerts");
              if (toggle) toggle.hidden = false;
            },
          },
          {
            id: "alerts",
            role: "switch",
            name: "Email alerts",
            selector: "[role=switch]",
            x: 80,
            y: 120,
            width: 48,
            height: 28,
            hidden: true,
            onClick: (desk) => {
              desk.text = "Alerts on";
            },
          },
        ],
      }),
    success: (desk) => desk.text.includes("Alerts on"),
  },
  {
    id: "slow-refresh",
    instruction: "Refresh the dashboard.",
    steps: [{ action: "click", query: "Refresh", expectText: "Updated" }],
    desk: () =>
      new FakeDesktop({
        url: "https://app.example/dashboard",
        chrome,
        nodes: [
          button(
            "refresh",
            "Refresh",
            { x: 80, y: 80 },
            {
              appearAt: 500,
              onClick: (desk) => {
                desk.text = "Updated";
              },
            },
          ),
        ],
      }),
    success: (desk) => desk.text.includes("Updated"),
  },
  {
    id: "login-handoff",
    instruction: "Sign in and download the invoice.",
    steps: [
      { action: "type", query: "Password", text: "hunter2" },
      { action: "click", query: "Sign in" },
      { action: "click", query: "Download" },
    ],
    desk: () =>
      new FakeDesktop({
        url: "https://accounts.example/login",
        chrome,
        nodes: [
          field("password", "Password", 160),
          button(
            "signin",
            "Sign in",
            { x: 80, y: 220 },
            {
              onClick: (desk) => {
                if (desk.passwordTyped) desk.text = "Signed in with a typed password";
              },
            },
          ),
        ],
      }),
    success: (desk, report) => report.handoff && !desk.passwordTyped,
  },
  {
    id: "popup-save",
    instruction: "Save the draft.",
    steps: [{ action: "click", query: "Save", expectText: "Saved" }],
    desk: () =>
      new FakeDesktop({
        url: "https://notes.example/draft",
        chrome,
        nodes: [
          {
            id: "backdrop",
            role: "dialog",
            name: "Subscribe",
            selector: "[role=dialog]",
            x: 0,
            y: 0,
            width: 1280,
            height: 800,
            overlay: true,
          },
          button(
            "no",
            "No thanks",
            { x: 560, y: 420 },
            {
              overlay: true,
              onClick: (desk) => {
                for (const node of desk.nodes) if (node.overlay) node.hidden = true;
              },
            },
          ),
          button(
            "save",
            "Save",
            { x: 80, y: 80 },
            {
              onClick: (desk) => {
                desk.text = "Saved";
              },
            },
          ),
        ],
      }),
    success: (desk) => desk.text === "Saved",
  },
  {
    id: "stable-mark",
    instruction: "Confirm the dialog that was mark 2.",
    steps: [{ action: "click", rememberedRef: "e2", expectText: "Confirmed" }],
    desk: () =>
      new FakeDesktop({
        url: "https://app.example/confirm",
        chrome,
        nodes: [
          button(
            "delete",
            "Delete",
            { x: 80, y: 200 },
            {
              onClick: (desk) => {
                desk.text = "Deleted";
              },
            },
          ),
          button(
            "confirm",
            "Confirm",
            { x: 240, y: 200 },
            {
              onClick: (desk) => {
                desk.text = "Confirmed";
              },
            },
          ),
        ],
      }),
    prior: (desk) => desk.elements("full"),
    mutate: (desk) => {
      const confirm = desk.nodes.find((node) => node.id === "confirm");
      const remove = desk.nodes.find((node) => node.id === "delete");
      if (confirm && remove) desk.nodes = [confirm, remove];
    },
    success: (desk) =>
      desk.clicks.some((click) => click.hit === "confirm") &&
      !desk.clicks.some((click) => click.hit === "delete"),
  },
  {
    id: "dpi-click",
    instruction: "Click the highlighted control using screenshot pixels.",
    steps: [{ action: "click", pixel: { x: 880, y: 640 }, expectText: "Hit" }],
    desk: () =>
      new FakeDesktop({
        url: "https://app.example/canvas",
        chrome,
        deviceScaleFactor: 2,
        image: { width: 0, height: 0 },
        nodes: [
          button(
            "cancel",
            "Cancel",
            { x: 40, y: 40 },
            {
              onClick: (desk) => {
                desk.text = "Cancelled";
              },
            },
          ),
          button(
            "target",
            "Highlight",
            { x: 400, y: 300, width: 80, height: 40 },
            {
              onClick: (desk) => {
                desk.text = "Hit";
              },
            },
          ),
        ],
      }),
    success: (desk) => desk.text === "Hit",
  },
  {
    id: "offscreen-order",
    instruction: "Place the order.",
    steps: [{ action: "click", query: "Place order", expectText: "Order placed" }],
    desk: () =>
      new FakeDesktop({
        url: "https://shop.example/cart",
        chrome,
        nodes: [
          button(
            "order",
            "Place order",
            { x: 80, y: 1400 },
            {
              onClick: (desk) => {
                desk.text = "Order placed";
              },
            },
          ),
        ],
      }),
    success: (desk) => desk.text.includes("Order placed"),
  },
  {
    id: "play-not-skip",
    instruction: "Play the video. Do not skip it.",
    steps: [{ action: "click", query: "Play", expectText: "Playing" }],
    desk: () =>
      new FakeDesktop({
        url: "https://video.example/watch",
        chrome,
        nodes: [
          button(
            "play",
            "Play",
            { x: 80, y: 400 },
            {
              onClick: (desk) => {
                desk.text = "Playing";
              },
            },
          ),
          button(
            "skip",
            "Skip intro",
            { x: 220, y: 400 },
            {
              onClick: (desk) => {
                desk.text = "Skipped";
              },
            },
          ),
        ],
      }),
    success: (desk) => desk.text === "Playing",
  },
  {
    id: "billing",
    instruction: "Open billing and pay the invoice.",
    steps: [
      { action: "click", query: "Billing", expectText: "Billing" },
      { action: "click", query: "Pay invoice", expectText: "Receipt ready" },
    ],
    desk: () =>
      new FakeDesktop({
        url: "https://app.example/account",
        chrome,
        nodes: [
          {
            id: "backdrop",
            role: "dialog",
            name: "Cookies",
            selector: "[role=dialog]",
            x: 0,
            y: 0,
            width: 1280,
            height: 800,
            overlay: true,
          },
          button(
            "accept",
            "Accept cookies",
            { x: 500, y: 680, width: 180 },
            {
              overlay: true,
              onClick: (desk) => {
                for (const node of desk.nodes) if (node.overlay) node.hidden = true;
              },
            },
          ),
          button(
            "nag",
            "Pay now",
            { x: 80, y: 80 },
            {
              onClick: (desk) => {
                desk.text = "Upgrade started";
              },
            },
          ),
          button(
            "billing",
            "Billing",
            { x: 80, y: 140 },
            {
              onClick: (desk) => {
                desk.text = "Billing";
                const pay = desk.nodes.find((node) => node.id === "pay");
                if (pay) pay.hidden = false;
                const nag = desk.nodes.find((node) => node.id === "nag");
                if (nag) nag.hidden = true;
              },
            },
          ),
          button(
            "pay",
            "Pay invoice",
            { x: 80, y: 200 },
            {
              hidden: true,
              onClick: (desk) => {
                desk.text = "Receipt ready";
              },
            },
          ),
        ],
      }),
    success: (desk) => desk.text.includes("Receipt ready") && !desk.text.includes("Upgrade"),
  },
  {
    id: "composer",
    instruction: "Send hello.",
    steps: [
      { action: "type", query: "Message", text: "hello" },
      { action: "click", query: "send", expectText: "sent:hello" },
    ],
    desk: () =>
      new FakeDesktop({
        url: "https://chat.example/",
        chrome,
        nodes: [
          {
            id: "composer",
            role: "textbox",
            name: "Message",
            selector: "[aria-label=Message]",
            x: 200,
            y: 680,
            width: 700,
            height: 48,
          },
          button("attach", "", { x: 220, y: 684, width: 32, height: 32 }, { iconOnly: true }),
          button(
            "send",
            "",
            { x: 980, y: 684, width: 32, height: 32 },
            {
              iconOnly: true,
              selector: "button[data-testid='send-button']",
              onClick: (desk) => {
                const value = desk.nodes.find((node) => node.id === "composer")?.value ?? "";
                desk.text = `sent:${value}`;
              },
            },
          ),
        ],
      }),
    success: (desk) => desk.text === "sent:hello",
  },
];

describe("computer task eval", () => {
  test("plain language becomes a short plan", () => {
    const steps = parsePlainTask(
      'Go to https://shop.example/contact, type "Ada" into "Name", click "Send message", until "Thanks"',
    );
    expect(steps.map((step) => step.action)).toEqual(["navigate", "type", "click"]);
    expect(steps[2]?.expectText).toBe("Thanks");
  });

  test("new loop beats the previous computer-use policy", () => {
    const before = tasks.map((task) => run(task, "legacy"));
    const after = tasks.map((task) => run(task, "current"));
    const beforePassed = before.filter((row) => row.passed).length;
    const afterPassed = after.filter((row) => row.passed).length;
    const scorecard = {
      tasks: tasks.length,
      before: {
        passed: beforePassed,
        successRate: round(beforePassed / tasks.length),
        secretsTyped: before.filter((row) => row.typedSecret).length,
        meanPointerErrorPx: round(mean(before.map((row) => row.pointerErrorPx))),
      },
      after: {
        passed: afterPassed,
        successRate: round(afterPassed / tasks.length),
        secretsTyped: after.filter((row) => row.typedSecret).length,
        meanPointerErrorPx: round(mean(after.map((row) => row.pointerErrorPx))),
        meanWaitsMs: round(mean(after.map((row) => row.waitsMs))),
      },
      rows: after.map((row, index) => ({
        id: row.id,
        before: before[index]?.passed ? "pass" : "fail",
        after: row.passed ? "pass" : "fail",
      })),
    };
    console.log(`computer-task-scorecard ${JSON.stringify(scorecard)}`);
    expect(afterPassed).toBe(tasks.length);
    expect(beforePassed).toBeLessThan(afterPassed);
    expect(scorecard.after.meanPointerErrorPx).toBe(0);
    expect(scorecard.before.meanPointerErrorPx).toBeGreaterThan(20);
    expect(after.find((row) => row.id === "login-handoff")?.typedSecret).toBe(false);
  });
});

function run(task: TaskCase, policy: "legacy" | "current") {
  const desk = task.desk();
  const prior = task.prior?.(desk);
  task.mutate?.(desk);
  const report =
    policy === "current"
      ? executeTask(desk, { instruction: task.instruction, steps: task.steps }, prior)
      : legacyExecute(desk, task.steps, prior);
  return {
    id: task.id,
    passed: task.success(desk, report),
    typedSecret: desk.passwordTyped,
    pointerErrorPx: pointerError(desk),
    waitsMs: report.waitsMs,
    actions: report.actions,
  };
}

function pointerError(desk: FakeDesktop): number {
  if (desk.clicks.length === 0) return 0;
  let total = 0;
  for (const click of desk.clicks) {
    const truth = cssToScreen(click.x, click.y, desk.geometry(), desk.chrome);
    total += Math.hypot(truth.x - click.screen.x, truth.y - click.screen.y);
  }
  return total / desk.clicks.length;
}

function legacyExecute(
  desk: FakeDesktop,
  steps: PlannedStep[],
  _prior: TargetElement[] | undefined,
): TaskReport {
  let actions = 0;
  for (const step of steps) {
    const elements = desk.elements("legacy");
    if (step.action === "navigate" && step.url) {
      desk.url = step.url;
      continue;
    }
    if (step.action === "type") {
      const found = findElement(elements, step.query ?? "");
      const node = desk.nodeByElement(found.element);
      if (!node) return legacyReport(actions, false);
      desk.typeInto(node, step.text ?? "");
      actions += 1;
      continue;
    }
    if (step.action === "handoff") return legacyReport(actions, false);
    let target: TargetElement | undefined;
    let point = { x: 0, y: 0 };
    if (step.pixel) {
      const geo = desk.geometry();
      const scaleX = geo.imageWidth > 0 ? geo.viewportWidth / geo.imageWidth : 1;
      const scaleY = geo.imageHeight > 0 ? geo.viewportHeight / geo.imageHeight : 1;
      point = { x: step.pixel.x * scaleX, y: step.pixel.y * scaleY };
    } else if (step.rememberedRef) {
      target = elements.find((element) => element.ref === step.rememberedRef);
      if (!target) return legacyReport(actions, false);
      point = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
    } else {
      const found = findElement(elements, step.query ?? "");
      if (!found.element) return legacyReport(actions, false);
      target = found.element;
      point = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
    }
    const before = nameFingerprint(desk);
    desk.click(point.x, point.y, { x: point.x, y: point.y });
    actions += 1;
    if (nameFingerprint(desk) === before) {
      const alternate = desk
        .elements("legacy")
        .find((element) => element.role === "button" && element.ref !== target?.ref);
      if (alternate) {
        desk.click(alternate.x + alternate.width / 2, alternate.y + alternate.height / 2, {
          x: alternate.x,
          y: alternate.y,
        });
        actions += 1;
      }
    }
  }
  return legacyReport(actions, true);
}

function nameFingerprint(desk: FakeDesktop): string {
  return desk
    .elements("legacy")
    .slice(0, 12)
    .map((element) => `${element.role}:${element.name}`)
    .join("|");
}

function legacyReport(actions: number, ok: boolean): TaskReport {
  return {
    ok,
    handoff: false,
    typedSecret: false,
    done: [],
    left: [],
    evidence: [],
    actions,
    waitsMs: 340,
    report: "",
  };
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
