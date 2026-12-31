#!/usr/bin/env bun
/**
 * Synthetic Gemini Live Guide smoke.
 * Uses generated frames and speech. Never prints credentials or raw media.
 *
 *   bun bench/pc-driver-gemini-live-smoke.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { createLiveGuideSession } from "../packages/box-host/src/live-guide.ts";
import { LiveMediaHub } from "../packages/box-host/src/live-media.ts";
import { observeLiveEvents } from "../packages/box-host/src/live-observe.ts";

const OUT = "bench/results/pc-driver-gemini-live-smoke.json";
const TMP = "tmp/live-smoke";

function synthJpeg(label: string, camera: boolean): string {
  mkdirSync(TMP, { recursive: true });
  const path = join(TMP, camera ? "combined.jpg" : "screen.jpg");
  const script = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 1280,720
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(20,40,90))
$brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
$font = New-Object System.Drawing.Font 'Segoe UI', 48
$g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(30,90,200))), 80, 260, 420, 140)
$g.DrawString('${label}', $font, $brush, 140, 290)
${camera ? "$g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(180,30,30))), 1040, 80, 180, 180)" : ""}
$bmp.Save('${path.replaceAll("\\", "\\\\")}', [System.Drawing.Imaging.ImageFormat]::Jpeg)
$g.Dispose(); $bmp.Dispose()
`;
  const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  if (result.status !== 0) throw new Error("synthetic JPEG generation failed");
  return readFileSync(path).toString("base64");
}

function resampleTo16k(pcm: Buffer, sampleRate: number): Buffer {
  if (sampleRate === 16_000) return pcm;
  const input = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  const ratio = sampleRate / 16_000;
  const out = new Int16Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = input[Math.min(input.length - 1, Math.floor(i * ratio))] ?? 0;
  }
  return Buffer.from(out.buffer);
}

function wavPcm(bytes: Buffer): { pcm: Buffer; sampleRate: number } {
  let offset = 12;
  let sampleRate = 16_000;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    if (id === "fmt ") sampleRate = bytes.readUInt32LE(offset + 12);
    if (id === "data") return { pcm: bytes.subarray(offset + 8, offset + 8 + size), sampleRate };
    offset += 8 + size + (size % 2);
  }
  return { pcm: bytes.subarray(44), sampleRate };
}

function synthPcm(question: string): string {
  mkdirSync(TMP, { recursive: true });
  const wav = join(TMP, "question.wav");
  const script = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.SetOutputToWaveFile('${wav.replaceAll("\\", "\\\\")}')
$synth.Speak('${question.replaceAll("'", "''")}')
$synth.Dispose()
`;
  const spoken = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  if (spoken.status !== 0) throw new Error("synthetic speech generation failed");
  const parsed = wavPcm(readFileSync(wav));
  return resampleTo16k(parsed.pcm, parsed.sampleRate).toString("base64");
}

function audioChunks(pcmBase64: string): string[] {
  const pcm = Buffer.from(pcmBase64, "base64");
  const withSilence = Buffer.concat([pcm, Buffer.alloc(16_000 * 2 * 2)]);
  const chunks: string[] = [];
  for (let offset = 0; offset < withSilence.length; offset += 3200) {
    chunks.push(withSilence.subarray(offset, offset + 3200).toString("base64"));
  }
  return chunks;
}

async function main() {
  const started = Date.now();
  const created = await createLiveGuideSession();
  if (created.status !== 200 || !created.body.interactionId) {
    const report = {
      recordedAt: new Date().toISOString(),
      ok: false,
      status: created.status,
      error: created.body.error ?? "live session was not created",
      ms: Date.now() - started,
    };
    writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ ok: false, status: created.status, out: OUT }));
    return;
  }
  const hub = new LiveMediaHub();
  const attached = await hub.attach(created.body.interactionId, "smoke-account");
  if (!attached.ok) {
    const report = { recordedAt: new Date().toISOString(), ok: false, error: attached.error, ms: Date.now() - started };
    writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ ok: false, error: attached.error, out: OUT }));
    return;
  }
  const frame = synthJpeg("MANGO", false);
  hub.accept(created.body.interactionId, { kind: "video", source: "screen", data: frame, masked: true }, "smoke-account");
  await Bun.sleep(1100);
  hub.accept(created.body.interactionId, { kind: "video", source: "screen", data: frame, masked: true }, "smoke-account");
  const pcm = synthPcm("What word is written on the button?");
  let acceptedChunks = 0;
  for (const chunk of audioChunks(pcm)) {
    const accepted = hub.accept(
      created.body.interactionId,
      { kind: "audio", source: "mic", data: chunk },
      "smoke-account",
    );
    if (accepted.ok) acceptedChunks += 1;
    await Bun.sleep(100);
  }
  const events: ReturnType<LiveMediaHub["drain"]> = [];
  for (let i = 0; i < 40; i += 1) {
    await Bun.sleep(500);
    events.push(...hub.drain(created.body.interactionId, "smoke-account"));
    const idle = events.some(
      (event) => event.eventType === "interaction.status_update" && /idle/i.test(event.text ?? event.status ?? ""),
    );
    if (
      events.some((event) => event.eventType === "output.audio.append") &&
      events.some((event) => event.text) &&
      (idle || events.some((event) => event.eventType === "output.audio.stop"))
    ) {
      break;
    }
  }
  const observation = observeLiveEvents(events);
  const audio = events.some((event) => event.eventType === "output.audio.append" && event.data);
  const transcript = observation.modelAnswers.join(" ");
  hub.end(created.body.interactionId, "smoke-account");
  const report = {
    recordedAt: new Date().toISOString(),
    ok: Boolean(audio && transcript),
    model: created.body.model,
    socket: true,
    frames: 2,
    audio,
    transcriptChars: transcript.length,
    transcriptHasMango: /mango/i.test(transcript),
    interrupted: observation.interrupted,
    complete: observation.complete,
    transcriptIds: observation.transcriptIds.length,
    eventTypes: [...new Set(events.map((event) => event.eventType))],
    acceptedChunks,
    pcmChars: pcm.length,
    refusedTools: 0,
    ms: Date.now() - started,
    mediaLogged: false,
  };
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ok: report.ok, audio, transcriptHasMango: report.transcriptHasMango, ms: report.ms, out: OUT }));
}

await main();
