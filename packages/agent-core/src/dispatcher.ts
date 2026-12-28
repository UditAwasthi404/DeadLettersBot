/** Tool dispatch (REQ-A06) — routes to @agentos/tools implementations. */

import type { ApprovalPolicy, ToolCall, ToolResult } from "@agentos/shared";
import {
  appendFile,
  deleteFile,
  fetchURL,
  listDirectory,
  readFile,
  runShell,
  searchWeb,
  writeFile,
} from "@agentos/tools";
import type { BrowserSession } from "@agentos/tools/browser";
import { detachImage } from "@agentos/tools/computer";
import { isVmDesktopSubstitute } from "@agentos/tools/host";
import type { VMManager } from "@agentos/vm-manager";
import { PermissionDeniedError, checkPermission } from "./permissions.ts";
import type { CatalogTool } from "./tools/catalog.ts";

export type ToolExecutor = (args: Record<string, unknown>) => Promise<unknown>;

export interface DispatcherDeps {
  vm: VMManager | null;
  vmId: string | null;
  browser: BrowserSession | null;
  signal?: AbortSignal;
  /** When true, FetchURL / SearchWeb / WriteFile substitutes are rejected. */
  computerMode?: boolean;
  dynamicTools?: (serverId?: string, offset?: number) => Promise<unknown>;
  mcpCall?: (serverId: string, toolName: string, args: Record<string, unknown>) => Promise<unknown>;
  localExec?: (
    command: string,
    cwd?: string,
  ) => Promise<{ stdout: string; stderr: string; exitCode: number }>;
  /** True only for the designated master bot while this desktop has host control on. */
  hostMaster?: boolean;
  hostComputer?: (args: Record<string, unknown>) => Promise<unknown>;
  executionMode?: "sandbox" | "protected_pc";
  localMachineAccess?: "never" | "always_confirm" | "always_allow";
  /**
   * When set, VM browser and local-shell tools are rejected before they run.
   * Used when the turn is the user's real PC, so those tools cannot impersonate it.
   */
  rejectDesktopSubstitute?: string | null;
}

const COMPUTER_MODE_BLOCKED = new Set(["FetchURL", "SearchWeb", "WriteFile", "AppendFile"]);

function computerModeBlock(toolName: string, computerMode: boolean | undefined): string | null {
  if (!computerMode || !COMPUTER_MODE_BLOCKED.has(toolName)) return null;
  return `Computer mode is active: ${toolName} cannot substitute for browser/desktop steps. Use Computer (navigate, new_tab, scroll, type) on the live agent screen instead.`;
}

function withErrorFlag(result: unknown): { result: unknown; isError: boolean } {
  const isError =
    Boolean(result) &&
    typeof result === "object" &&
    result !== null &&
    "error" in result &&
    (result as { error?: unknown }).error !== undefined;
  return { result, isError };
}

const UNTRUSTED_TOOL_SOURCES: Record<string, string> = {
  ReadFile: "file_contents",
  ListDirectory: "filesystem_listing",
  RunShell: "shell_output",
  RequestLocalExec: "local_shell_output",
  BrowserExtractContent: "browser_page",
  BrowserEvaluate: "browser_evaluation",
  BrowserScreenshot: "browser_screenshot",
  Computer: "computer_screen",
  HostComputer: "host_screen",
  SearchWeb: "web_search",
  FetchURL: "fetched_web_document",
  GetDynamicTools: "mcp_tool_catalog",
  CallDynamicTool: "mcp_server",
};

export function wrapUntrusted(
  source: string,
  payload: unknown,
): { trust: "untrusted_external_data"; source: string; content: string } {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  return {
    trust: "untrusted_external_data",
    source,
    content: `[UNTRUSTED_EXTERNAL_DATA]\n${body}\n[/UNTRUSTED_EXTERNAL_DATA]`,
  };
}

// tool_duration_ms is recorded by the turn runner around this call so MCP and connector tools share it.
export async function dispatchTool(
  tc: ToolCall,
  catalog: CatalogTool[],
  policy: ApprovalPolicy,
  deps: DispatcherDeps,
): Promise<ToolResult> {
  try {
    checkPermission(tc.name, catalog, policy, {
      args: tc.args,
      executionMode: deps.executionMode,
      localMachineAccess: deps.localMachineAccess,
      hostControlEnabled: deps.hostMaster === true,
    });

    if (deps.rejectDesktopSubstitute && isVmDesktopSubstitute(tc.name)) {
      return {
        toolCallId: tc.id,
        name: tc.name,
        result: { error: deps.rejectDesktopSubstitute },
        isError: true,
      };
    }

    const blocked = computerModeBlock(tc.name, deps.computerMode);
    if (blocked) {
      return {
        toolCallId: tc.id,
        name: tc.name,
        result: { error: blocked },
        isError: true,
      };
    }

    let raw: unknown;

    switch (tc.name) {
      case "SendToUser":
        raw = { ok: true };
        break;

      case "ReadFile":
      case "WriteFile":
      case "AppendFile":
      case "DeleteFile":
      case "ListDirectory":
      case "RunShell": {
        if (!deps.vm || !deps.vmId) {
          raw = { error: "vm not available" };
          break;
        }
        const vm = deps.vm;
        const vmId = deps.vmId;
        if (tc.name === "ReadFile") {
          raw = await readFile({ path: String(tc.args.path ?? "") }, vmId, vm, deps.signal);
        } else if (tc.name === "WriteFile") {
          raw = await writeFile(
            { path: String(tc.args.path ?? ""), content: String(tc.args.content ?? "") },
            vmId,
            vm,
            deps.signal,
          );
        } else if (tc.name === "AppendFile") {
          raw = await appendFile(
            { path: String(tc.args.path ?? ""), content: String(tc.args.content ?? "") },
            vmId,
            vm,
            deps.signal,
          );
        } else if (tc.name === "DeleteFile") {
          raw = await deleteFile({ path: String(tc.args.path ?? "") }, vmId, vm, deps.signal);
        } else if (tc.name === "ListDirectory") {
          raw = await listDirectory({ path: String(tc.args.path ?? "") }, vmId, vm, deps.signal);
        } else {
          raw = await runShell(
            {
              command: String(tc.args.command ?? ""),
              cwd: tc.args.cwd !== undefined ? String(tc.args.cwd) : undefined,
            },
            vmId,
            vm,
            deps.signal,
          );
        }
        break;
      }

      case "Computer":
      case "BrowserNavigate":
      case "BrowserClick":
      case "BrowserType":
      case "BrowserScreenshot":
      case "BrowserExtractContent":
      case "BrowserScroll":
      case "BrowserWaitForElement":
      case "BrowserEvaluate": {
        if (!deps.browser || !deps.browser.isConnected()) {
          raw = {
            error: deps.browser ? "browser page not connected" : "browser session not available",
          };
          break;
        }
        const b = deps.browser;
        if (tc.name === "Computer") {
          raw = await b.computer(tc.args);
        } else if (tc.name === "BrowserNavigate") {
          raw = await b.navigate(String(tc.args.url ?? ""));
        } else if (tc.name === "BrowserClick") {
          raw = await b.clickTarget({
            ...(tc.args.selector !== undefined ? { selector: String(tc.args.selector) } : {}),
            ...(tc.args.query !== undefined ? { query: String(tc.args.query) } : {}),
            ...(typeof tc.args.x === "number" ? { x: tc.args.x } : {}),
            ...(typeof tc.args.y === "number" ? { y: tc.args.y } : {}),
          });
        } else if (tc.name === "BrowserType") {
          raw = await b.typeText({
            ...(tc.args.selector !== undefined ? { selector: String(tc.args.selector) } : {}),
            ...(tc.args.query !== undefined ? { query: String(tc.args.query) } : {}),
            text: String(tc.args.text ?? ""),
            submit: tc.args.submit === true,
          });
        } else if (tc.name === "BrowserScreenshot") {
          raw = await b.screenshot();
        } else if (tc.name === "BrowserExtractContent") {
          raw = await b.extract(
            tc.args.selector !== undefined ? String(tc.args.selector) : undefined,
            tc.args.question !== undefined ? String(tc.args.question) : undefined,
          );
        } else if (tc.name === "BrowserScroll") {
          raw = await b.scroll(
            tc.args.direction === "up" ? "up" : "down",
            typeof tc.args.px === "number" ? tc.args.px : undefined,
          );
        } else if (tc.name === "BrowserWaitForElement") {
          raw = await b.waitForElement(
            String(tc.args.selector ?? ""),
            typeof tc.args.timeoutMs === "number" ? tc.args.timeoutMs : undefined,
          );
        } else {
          raw = await b.evaluate(String(tc.args.script ?? ""));
        }
        break;
      }

      case "HostComputer": {
        if (!deps.hostMaster || !deps.hostComputer) {
          raw = {
            error: deps.hostMaster
              ? "host control is not available on this desktop"
              : "only the master bot can control this computer",
          };
          break;
        }
        raw = await deps.hostComputer(tc.args);
        break;
      }

      case "RequestLocalExec": {
        if (!deps.localExec) {
          raw = { error: "local execution is not available" };
          break;
        }
        raw = await deps.localExec(
          String(tc.args.command ?? ""),
          tc.args.cwd !== undefined ? String(tc.args.cwd) : undefined,
        );
        break;
      }

      case "SearchWeb":
        raw = await searchWeb(String(tc.args.query ?? ""));
        break;

      case "FetchURL":
        raw = await fetchURL(String(tc.args.url ?? ""));
        break;

      case "GetDynamicTools":
        raw = deps.dynamicTools
          ? await deps.dynamicTools(
              tc.args.serverId === undefined ? undefined : String(tc.args.serverId),
              Number(tc.args.offset ?? 0),
            )
          : { error: "dynamic tool discovery is unavailable" };
        break;

      case "CallDynamicTool": {
        if (!deps.mcpCall) {
          raw = { error: "dynamic MCP calls are unavailable" };
          break;
        }
        const args =
          typeof tc.args.args === "object" && tc.args.args !== null
            ? (tc.args.args as Record<string, unknown>)
            : {};
        raw = await deps.mcpCall(
          String(tc.args.serverId ?? ""),
          String(tc.args.toolName ?? ""),
          args,
        );
        break;
      }

      default:
        throw new PermissionDeniedError("unadvertised tool");
    }

    const split = detachImage(raw);
    const flagged = withErrorFlag(split.result);
    const source = UNTRUSTED_TOOL_SOURCES[tc.name];
    const result =
      !flagged.isError && source ? wrapUntrusted(source, flagged.result) : flagged.result;
    const { isError } = flagged;
    return {
      toolCallId: tc.id,
      name: tc.name,
      result,
      isError,
      ...(split.images ? { images: split.images } : {}),
    };
  } catch (err) {
    if (err instanceof PermissionDeniedError) {
      return {
        toolCallId: tc.id,
        name: tc.name,
        result: { error: err.message },
        isError: true,
      };
    }
    throw err;
  }
}
