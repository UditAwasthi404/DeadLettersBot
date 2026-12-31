/**
 * Isolation checks for live Windows evaluation. Both the runner and the
 * observer process evaluate these independently.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { promisify } from "node:util";

export interface IsolationAttestation {
  schemaVersion: 1;
  kind: "disposable-windows-vm";
  environmentId: string;
  hostname: string;
  attestedBy: string;
  issuedAt: string;
  expiresAt: string;
  disposable: true;
  containsPersonalData: false;
  syntheticDataOnly: true;
  /** SHA-256 of the VM adapter module this attestation authorizes. */
  adapterSha256: string;
}

export interface HostContext {
  platform: string;
  hostname: string;
  now: number;
  ci?: boolean;
}

export type IsolationCheck =
  | { ok: true; attestation: IsolationAttestation }
  | { ok: false; reason: string };

const KEYS = [
  "schemaVersion",
  "kind",
  "environmentId",
  "hostname",
  "attestedBy",
  "issuedAt",
  "expiresAt",
  "disposable",
  "containsPersonalData",
  "syntheticDataOnly",
  "adapterSha256",
];
const MAX_VALIDITY_MS = 7 * 86_400_000;

export function currentHost(env: Record<string, string | undefined> = process.env): HostContext {
  return {
    platform: process.platform,
    hostname: hostname(),
    now: Date.now(),
    ci: Boolean(env.CI || env.GITHUB_ACTIONS),
  };
}

export function checkIsolationAttestation(raw: unknown, host: HostContext): IsolationCheck {
  const no = (reason: string): IsolationCheck => ({
    ok: false,
    reason: `Isolation attestation refused: ${reason}`,
  });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return no("missing");
  const a = raw as Record<string, unknown>;
  if (Object.keys(a).some((key) => !KEYS.includes(key))) return no("unknown field");
  if (a.schemaVersion !== 1 || a.kind !== "disposable-windows-vm") {
    return no("not a disposable Windows VM attestation");
  }
  if (a.disposable !== true || a.containsPersonalData !== false || a.syntheticDataOnly !== true) {
    return no("environment must be disposable with synthetic data only");
  }
  for (const key of ["environmentId", "hostname", "attestedBy"]) {
    const value = a[key];
    if (typeof value !== "string" || !/^[A-Za-z0-9_.-]{1,80}$/.test(value)) {
      return no(`invalid ${key}`);
    }
  }
  if (typeof a.adapterSha256 !== "string" || !/^[a-f0-9]{64}$/.test(a.adapterSha256)) {
    return no("invalid adapterSha256");
  }
  const issued = typeof a.issuedAt === "string" ? Date.parse(a.issuedAt) : Number.NaN;
  const expires = typeof a.expiresAt === "string" ? Date.parse(a.expiresAt) : Number.NaN;
  if (Number.isNaN(issued) || Number.isNaN(expires)) return no("invalid validity window");
  if (issued > host.now || expires <= host.now) return no("outside its validity window");
  if (expires - issued > MAX_VALIDITY_MS) return no("validity exceeds seven days");
  if (host.ci) return no("live evaluation is disabled in CI");
  if (host.platform !== "win32") return no("requires win32");
  if (String(a.hostname).toLowerCase() !== host.hostname.toLowerCase()) {
    return no("issued for a different host");
  }
  return { ok: true, attestation: a as unknown as IsolationAttestation };
}

export interface HostHardware {
  manufacturer: string;
  model: string;
}

const VIRTUAL = [
  /virtual machine/i,
  /vmware/i,
  /virtualbox|innotek/i,
  /qemu|kvm/i,
  /\bxen\b/i,
  /parallels/i,
  /amazon ec2/i,
  /google compute engine/i,
  /bochs/i,
];

export function classifyLiveHost(hw: HostHardware): { ok: boolean; reason: string } {
  const text = `${hw.manufacturer ?? ""} ${hw.model ?? ""}`;
  return VIRTUAL.some((pattern) => pattern.test(text))
    ? { ok: true, reason: "virtual machine" }
    : { ok: false, reason: "Isolation refused: this host is not a recognized virtual machine" };
}

/** Read-only hardware query. Only reached after a valid attestation. */
export async function probeWindowsHost(): Promise<HostHardware> {
  const { stdout } = await promisify(execFile)(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer,Model | ConvertTo-Json -Compress",
    ],
    { timeout: 20_000, windowsHide: true },
  );
  const row = JSON.parse(stdout) as { Manufacturer?: string; Model?: string };
  return { manufacturer: row.Manufacturer ?? "", model: row.Model ?? "" };
}

export function fileSha256(path: string): string {
  return createHash("sha256")
    .update(new Uint8Array(readFileSync(path)))
    .digest("hex");
}

export function assertPinnedAdapter(attestation: IsolationAttestation, path: string | undefined) {
  if (!path) throw new Error("Live evaluation needs a VM adapter module");
  let digest: string;
  try {
    digest = fileSha256(path);
  } catch {
    throw new Error("VM adapter module could not be read");
  }
  if (digest !== attestation.adapterSha256) {
    throw new Error("VM adapter module does not match the digest pinned in the attestation");
  }
}

export async function requireIsolation(
  raw: unknown,
  adapterPath: string | undefined,
  host: HostContext = currentHost(),
  probe: () => Promise<HostHardware> = probeWindowsHost,
): Promise<IsolationAttestation> {
  const check = checkIsolationAttestation(raw, host);
  if (!check.ok) throw new Error(check.reason);
  const hardware = classifyLiveHost(await probe());
  if (!hardware.ok) throw new Error(hardware.reason);
  assertPinnedAdapter(check.attestation, adapterPath);
  return check.attestation;
}
