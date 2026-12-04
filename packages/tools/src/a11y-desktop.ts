/**
 * Desktop accessibility. Linux uses AT-SPI, the same API agent-desktop's Linux
 * adapter reads. Windows UI Automation and macOS AX are named here and refused
 * on this host. No agent-desktop code is vendored.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export interface DesktopProbe {
  platform: NodeJS.Platform;
  api: "AT-SPI" | "UI Automation" | "AX" | "none";
  available: boolean;
  reason: string;
}

export function desktopAccessibilityPlan(platform: NodeJS.Platform): DesktopProbe {
  if (platform === "linux") {
    return { platform, api: "AT-SPI", available: false, reason: "not probed" };
  }
  if (platform === "win32") {
    return {
      platform,
      api: "UI Automation",
      available: false,
      reason: "this host is not Windows, so UI Automation was not called",
    };
  }
  if (platform === "darwin") {
    return {
      platform,
      api: "AX",
      available: false,
      reason: "this host is not macOS, so the AX API was not called",
    };
  }
  return {
    platform,
    api: "none",
    available: false,
    reason: "no desktop accessibility API for this platform",
  };
}

/** Ask the session bus for the AT-SPI registry. Failure is a real result, not a tree. */
export async function probeAtspi(): Promise<DesktopProbe> {
  const plan = desktopAccessibilityPlan(process.platform);
  if (plan.api !== "AT-SPI") return plan;
  try {
    const { stdout } = await exec(
      "busctl",
      ["--user", "call", "org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus", "GetAddress"],
      { timeout: 2_000 },
    );
    const address = stdout.trim();
    if (!address) {
      return { ...plan, available: false, reason: "AT-SPI bus returned an empty address" };
    }
    return { ...plan, available: true, reason: "AT-SPI registry answered" };
  } catch (err) {
    const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
    return { ...plan, available: false, reason: message ?? "AT-SPI is not available" };
  }
}
