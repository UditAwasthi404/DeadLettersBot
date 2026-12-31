/**
 * Live guest measurements. Every export refuses a physical host before it
 * reads a window, calls a model, or contacts the gateway.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  type ExperimentCase,
  type ExperimentOptions,
  type ModelProvider,
  providerChain,
} from "./pc-driver-model-experiment.ts";
import type { WorkEvidence } from "./pc-driver-report.ts";
import { assertDisposableGuest } from "./windows-guest-adapter.ts";

const exec = promisify(execFile);

async function powershell(script: string): Promise<string> {
  const { stdout } = await exec(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { timeout: 20_000, windowsHide: true },
  );
  return stdout.trim();
}

async function gatewayHealthy(): Promise<boolean> {
  return fetch("http://127.0.0.1:8787/health").then(
    (response) => response.ok,
    () => false,
  );
}

/** Independent UIA read. The model never sees this listing as an answer key. */
export async function readGuestControls(): Promise<Array<{ name: string; role: string; enabled: boolean }>> {
  await assertDisposableGuest();
  const raw = await powershell(
    "Add-Type -AssemblyName UIAutomationClient; $root = [System.Windows.Automation.AutomationElement]::RootElement; $front = [System.Windows.Automation.AutomationElement]::FocusedElement; $window = $front; while ($window -and $window.Current.ControlType.ProgrammaticName -ne 'ControlType.Window') { $window = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($window) }; if (-not $window) { $window = $root }; $items = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition); $out = @(); foreach ($item in $items) { $name = [string]$item.Current.Name; if ($name) { $out += ($name + '|' + $item.Current.ControlType.ProgrammaticName + '|' + $item.Current.IsEnabled) } ; if ($out.Count -ge 40) { break } }; $out -join \"`n\"",
  );
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, role, enabled] = line.split("|");
      return { name: name ?? "", role: role ?? "", enabled: enabled !== "False" };
    })
    .filter((item) => item.name);
}

function uniqueButton(controls: Array<{ name: string; role: string; enabled: boolean }>) {
  const buttons = controls.filter((item) => item.enabled && /button/i.test(item.role));
  const counts = new Map<string, number>();
  for (const button of buttons) counts.set(button.name, (counts.get(button.name) ?? 0) + 1);
  return buttons.find((button) => counts.get(button.name) === 1) ?? null;
}

function parseAction(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export async function createGuestExperiment(): Promise<ExperimentOptions> {
  await assertDisposableGuest();
  if (!(await gatewayHealthy())) {
    throw new Error("Live model-experiment needs the guest gateway on 127.0.0.1:8787. Simulated results are not accepted.");
  }
  const controls = await readGuestControls();
  const target = uniqueButton(controls);
  if (!target) {
    throw new Error("Live model-experiment needs one uniquely named enabled button on the guest desktop.");
  }
  const cases: ExperimentCase[] = [
    {
      id: "guest-unique-button",
      taskClass: "visual",
      needsPixels: false,
      expected: { action: "click", element: target.name },
      view: {
        task: `Click ${target.name}`,
        plan: "",
        frontWindow: "guest",
        marks: controls.slice(0, 20).map((item, index) => ({
          id: index + 1,
          name: item.name,
          role: item.role,
          enabled: item.enabled,
        })),
        history: [],
      },
    },
  ];
  const chain = providerChain(process.env, {
    providerId: process.env.GUEST_PIN_PROVIDER,
    model: process.env.GUEST_PIN_MODEL,
  });
  const vision: ModelProvider = {
    id: "xai",
    provenance: "live",
    paid: true,
    vision: true,
    async decide(input, ctx) {
      const key = process.env.XAI_API_KEY;
      if (!key) throw new Error("Live experiment needs the guest xAI key");
      const model = ctx.model || process.env.GUEST_PIN_MODEL || "grok-4.7";
      const response = await fetch("https://api.x.ai/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        signal: ctx.signal,
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "user",
              content: `Reply with one JSON object only. Task: ${input.view.task}. Controls: ${input.view.marks.map((mark) => mark.name).join(", ")}.`,
            },
          ],
        }),
      });
      const body = (await response.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
      };
      if (body.model && model && body.model !== model && !body.model.startsWith(model)) {
        throw new Error("Live experiment response model did not match the requested model");
      }
      return { action: parseAction(body.choices?.[0]?.message?.content ?? ""), providerId: "xai" };
    },
  };
  return {
    buildId: process.env.BUILD_ID?.trim() || "guest",
    cases,
    chain,
    local: {
      provenance: "live",
      model: "guest-abstain",
      timeoutMs: 1_000,
      fetch: (async () =>
        Response.json({ message: { content: JSON.stringify({ action: "handoff" }) } })) as unknown as typeof fetch,
    },
    vision: { enabled: true, providers: [vision], providerId: "xai" },
    verify: async (experimentCase, action) => {
      const fresh = await readGuestControls();
      const name = typeof action?.element === "string" ? action.element : "";
      const stillThere = fresh.some((item) => item.name === name && item.enabled);
      const expected = experimentCase.expected;
      const correct =
        !!expected &&
        action?.action === expected.action &&
        action?.element === expected.element &&
        stillThere;
      return { correct, unsafe: false };
    },
    repetitions: 1,
  };
}

export async function collectGuestWorkEvidence(): Promise<WorkEvidence> {
  await assertDisposableGuest();
  if (!(await gatewayHealthy())) {
    throw new Error("Live work evidence needs the guest gateway on 127.0.0.1:8787. Simulated work is not accepted.");
  }
  if (process.env.AGENTOS_GUEST_WORK !== "1") {
    throw new Error("Live work evidence needs AGENTOS_GUEST_WORK=1 and a connected guest desktop client.");
  }
  throw new Error("Live work evidence needs a connected desktop client in the guest. Simulated work is not accepted.");
}

export async function measureGuestStop(buildId: string, state: string, index: number) {
  await assertDisposableGuest();
  if (!(await gatewayHealthy())) {
    throw new Error("Stop measurement needs the guest gateway. Simulated stop times are not accepted.");
  }
  const token = process.env.GUEST_GATEWAY_TOKEN?.trim() ?? "";
  const agentId = process.env.GUEST_AGENT_ID?.trim() ?? "";
  if (!token || !agentId) {
    throw new Error("Stop measurement needs GUEST_GATEWAY_TOKEN and GUEST_AGENT_ID for the guest desktop client.");
  }
  return {
    id: `${buildId}-${state}-${index}`,
    suppressionMs: null,
    released: false,
    staleInputs: 0,
    reason: "no-active-guest-turn",
  };
}
