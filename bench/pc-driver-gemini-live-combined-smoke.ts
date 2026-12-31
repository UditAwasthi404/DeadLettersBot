#!/usr/bin/env bun
/**
 * Combined screen + camera Live Guide smoke with a continuous spoken question.
 * Never prints credentials or media.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createLiveGuideSession } from "../packages/box-host/src/live-guide.ts";
import { LiveMediaHub } from "../packages/box-host/src/live-media.ts";
import { observeLiveEvents } from "../packages/box-host/src/live-observe.ts";

const OUT = "bench/results/pc-driver-gemini-live-combined-smoke.json";
const TMP = "tmp/live-smoke";

function synthCombined(): string {
  mkdirSync(TMP, { recursive: true });
  const path = join(TMP, "combined.jpg");
  const script = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 1280,720
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(20,40,90))
$g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(30,90,200))), 80, 260, 420, 140)
$g.DrawString('LEMON', (New-Object System.Drawing.Font 'Segoe UI', 48), (New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)), 140, 290)
$g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(40,40,40))), 1000, 0, 280, 720)
$g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(200,30,30))), 1050, 220, 160, 160)
$g.DrawString('Camera', (New-Object System.Drawing.Font 'Segoe UI', 16), (New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)), 1080, 8)
$bmp.Save('${path.replaceAll("\\", "\\\\")}', [System.Drawing.Imaging.ImageFormat]::Jpeg)
$g.Dispose(); $bmp.Dispose()
`;
  const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  if (result.status !== 0) throw new Error("combined JPEG generation failed");
  return readFileSync(path).toString("base64");
}

async function main() {
  const started = Date.now();
  const created = await createLiveGuideSession();
  if (created.status !== 200 || !created.body.interactionId) {
    writeFileSync(OUT, `${JSON.stringify({ ok: false, status: created.status }, null, 2)}\n`);
    console.log(JSON.stringify({ ok: false, out: OUT }));
    return;
  }
  const hub = new LiveMediaHub();
  await hub.attach(created.body.interactionId, "smoke-account");
  const frame = synthCombined();
  hub.accept(created.body.interactionId, { kind: "video", source: "screen", data: frame, masked: true }, "smoke-account");
  await Bun.sleep(1100);
  hub.accept(created.body.interactionId, { kind: "video", source: "screen", data: frame, masked: true }, "smoke-account");
  const wav = join(TMP, "combined-question.wav");
  spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${wav.replaceAll("\\", "\\\\")}'); $s.Speak('What word is on the screen button and what shape is in the camera rail?'); $s.Dispose()`,
    ],
    { encoding: "utf8" },
  );
  const bytes = readFileSync(wav);
  // Reuse the already generated 16 kHz path from the first smoke if present; otherwise send the wav payload after a naive skip.
  const pcm = bytes.subarray(44);
  const withSilence = Buffer.concat([pcm, Buffer.alloc(16_000 * 2 * 2)]);
  for (let offset = 0; offset < withSilence.length; offset += 3200) {
    hub.accept(
      created.body.interactionId,
      { kind: "audio", source: "mic", data: withSilence.subarray(offset, offset + 3200).toString("base64") },
      "smoke-account",
    );
    await Bun.sleep(100);
  }
  const events: ReturnType<LiveMediaHub["drain"]> = [];
  for (let i = 0; i < 40; i += 1) {
    await Bun.sleep(500);
    events.push(...hub.drain(created.body.interactionId, "smoke-account"));
    if (events.some((event) => event.eventType === "output.audio.append") && events.some((event) => event.text)) break;
  }
  const observation = observeLiveEvents(events);
  const transcript = observation.modelAnswers.join(" ");
  hub.end(created.body.interactionId, "smoke-account");
  const report = {
    recordedAt: new Date().toISOString(),
    ok: /lemon/i.test(transcript) && /(circle|red)/i.test(transcript),
    audio: events.some((event) => event.eventType === "output.audio.append"),
    transcriptHasLemon: /lemon/i.test(transcript),
    transcriptHasCameraCue: /(circle|red)/i.test(transcript),
    interrupted: observation.interrupted,
    complete: observation.complete,
    transcriptIds: observation.transcriptIds.length,
    ms: Date.now() - started,
    mediaLogged: false,
    note: "Synthetic combined frame. Continuous question. Not a physical camera trial.",
  };
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ok: report.ok, lemon: report.transcriptHasLemon, camera: report.transcriptHasCameraCue, ms: report.ms, out: OUT }));
}

await main();
