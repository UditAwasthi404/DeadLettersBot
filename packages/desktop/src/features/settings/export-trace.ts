import type { ExecutionMode } from "../host/execution-mode.ts";
import type { GroundingTelemetry, RouteTelemetry, StepWaterfall } from "./ProTelemetryPanel.tsx";

type TraceExportInput = {
  waterfall: StepWaterfall | null;
  route: RouteTelemetry | null;
  grounding: GroundingTelemetry | null;
  executionMode: ExecutionMode;
  policyRules: unknown;
};

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc ^= data[i] ?? 0;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function u16(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff);
}

function u32(value: number): Uint8Array {
  return Uint8Array.of(
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  );
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function storeZip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const local = concat([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(file.data.length),
      u32(file.data.length),
      u16(name.length),
      u16(0),
      name,
      file.data,
    ]);
    const central = concat([
      u32(0x02014b50),
      u16(20),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(file.data.length),
      u32(file.data.length),
      u16(name.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      name,
    ]);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralDir = concat(centrals);
  const end = concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralDir.length),
    u32(offset),
    u16(0),
  ]);
  return concat([...locals, centralDir, end]);
}

export function exportDesktopTrace(input: TraceExportInput): void {
  const now = new Date().toISOString();
  const timings = {
    capture_ms: input.waterfall?.capture_ms ?? 0,
    uia_ms: input.waterfall?.uia_ms ?? 0,
    ttft_ms: input.waterfall?.ttft_ms ?? 0,
    exec_ms: input.waterfall?.exec_ms ?? 0,
  };
  const manifest = {
    schemaVersion: 1,
    runId: "desktop-export",
    appVersion: "2027",
    repoVersion: "2027",
    taskPrompt: "Desktop Pro export",
    executionMode: input.executionMode,
    startedAt: now,
    endedAt: now,
    providerChain: input.route?.selectedProviderId ? [input.route.selectedProviderId] : [],
    summary: {
      totalSteps: 1,
      outcome: "pass",
      stages: {
        capture_ms: { median: timings.capture_ms, p95: timings.capture_ms, count: 1 },
        uia_ms: { median: timings.uia_ms, p95: timings.uia_ms, count: 1 },
        ttft_ms: { median: timings.ttft_ms, p95: timings.ttft_ms, count: 1 },
        exec_ms: { median: timings.exec_ms, p95: timings.exec_ms, count: 1 },
      },
      cacheHitRate: 0,
      groundingTierBreakdown: {
        native: 0,
        cdp: input.grounding?.cdpAttached ? 1 : 0,
        uia: 0,
        ocr: 0,
        vision: 0,
        cache: 0,
        human: 0,
        unknown: input.grounding?.tier ? 0 : 1,
      },
      totalTokens: 0,
      costEstimate: 0,
    },
  };
  const step = {
    index: 1,
    prompt: "Desktop Pro export",
    args: { policyRules: input.policyRules },
    diff: { added: [], removed: [], renamed: [] },
    decisionRoute: input.route
      ? {
          selectedProviderId: input.route.selectedProviderId ?? null,
          answeredBy: input.route.selectedProviderId ?? null,
          estimatedTokens: 0,
          rankedProviderIds: input.route.selectedProviderId ? [input.route.selectedProviderId] : [],
          skipped: (input.route.skipped ?? []).map((providerId) => ({
            providerId,
            code: "skipped",
            detail: (input.route?.reasons ?? []).join(", "),
          })),
        }
      : null,
    groundingTier: null,
    grounding: input.grounding?.tier ?? null,
    cacheHit: false,
    policy: null,
    timings,
    action: null,
    outcome: { ok: true, status: "exported" },
  };
  const encoder = new TextEncoder();
  const bytes = storeZip([
    { name: "manifest.json", data: encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`) },
    { name: "steps.jsonl", data: encoder.encode(`${JSON.stringify(step)}\n`) },
  ]);
  const blob = new Blob([bytes], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "deadlettersbot.dlbtrace.zip";
  link.click();
  URL.revokeObjectURL(url);
}
