/**
 * GPU-accelerated icon detector for screen marks.
 * Runs Microsoft's MIT-licensed OmniParser icon_detect model (YOLOv9-E, ONNX)
 * in a persistent local Python worker using DirectML on the discrete GPU
 * (e.g. NVIDIA RTX) with static tensor shapes and vectorized NumPy NMS.
 * If Python, the runtime, or the model is missing, detection returns no boxes
 * and the rest of host control keeps working.
 */

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface IconBox {
  left: number;
  top: number;
  w: number;
  h: number;
  score: number;
}

const MODEL_URL =
  "https://huggingface.co/hjc4869/OmniParser-v2.0-ONNX/resolve/main/icon_detect/model.onnx";
const MODEL_BYTES = 116_430_055;

const WORKER = String.raw`
import ctypes, json, os, sys, uuid
import numpy as np
import onnxruntime as ort
from PIL import Image

def select_best_dml_device():
    if os.name != "nt":
        return 0, "default"
    try:
        from ctypes import wintypes
        class LUID(ctypes.Structure):
            _fields_ = [("LowPart", wintypes.DWORD), ("HighPart", wintypes.LONG)]
        class DXGI_ADAPTER_DESC1(ctypes.Structure):
            _fields_ = [
                ("Description", wintypes.WCHAR * 128),
                ("VendorId", wintypes.UINT),
                ("DeviceId", wintypes.UINT),
                ("SubSysId", wintypes.UINT),
                ("Revision", wintypes.UINT),
                ("DedicatedVideoMemory", ctypes.c_size_t),
                ("DedicatedSystemMemory", ctypes.c_size_t),
                ("SharedSystemMemory", wintypes.ULARGE_INTEGER if hasattr(wintypes, "ULARGE_INTEGER") else ctypes.c_size_t),
                ("AdapterLuid", LUID),
                ("Flags", wintypes.UINT),
            ]
        guid = uuid.UUID("{770aae78-f26f-4dba-a829-253c83d1b387}").bytes_le
        factory = ctypes.c_void_p()
        if ctypes.windll.dxgi.CreateDXGIFactory1(guid, ctypes.byref(factory)) != 0:
            return 0, "default"
        vt = ctypes.cast(ctypes.cast(factory, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
        enum_adapters = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, wintypes.UINT, ctypes.POINTER(ctypes.c_void_p))(vt[12])
        best_id, best_score, best_name = 0, -1, "default"
        idx = 0
        while True:
            adapter = ctypes.c_void_p()
            if enum_adapters(factory, idx, ctypes.byref(adapter)) != 0:
                break
            avt = ctypes.cast(ctypes.cast(adapter, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
            get_desc = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(DXGI_ADAPTER_DESC1))(avt[10])
            desc = DXGI_ADAPTER_DESC1()
            if get_desc(adapter, ctypes.byref(desc)) == 0 and not (desc.Flags & 2):
                vram = int(desc.DedicatedVideoMemory)
                discrete_bonus = (1 << 30) if desc.VendorId in (0x10DE, 0x1002) else 0
                score = vram + discrete_bonus
                if score > best_score:
                    best_score, best_id, best_name = score, idx, desc.Description
            idx += 1
        return best_id, best_name
    except Exception:
        return 0, "default"

model = sys.argv[1]
avail = ort.get_available_providers()
so = ort.SessionOptions()
so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
so.enable_mem_pattern = False
so.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL

gpu_id, gpu_name = 0, "cpu"
providers = []
if "CUDAExecutionProvider" in avail:
    providers.append("CUDAExecutionProvider")
    gpu_name = "CUDA"
if "DmlExecutionProvider" in avail:
    gpu_id, gpu_name = select_best_dml_device()
    providers.append(("DmlExecutionProvider", {"device_id": gpu_id}))
providers.append("CPUExecutionProvider")

session = ort.InferenceSession(model, sess_options=so, providers=providers)
input_name = session.get_inputs()[0].name
# Pre-compile DirectML GPU shaders on the standard landscape tensor shape once at startup.
session.run(None, {input_name: np.zeros((1, 3, 480, 864), dtype=np.float32)})
sys.stdout.write(json.dumps({"ready": True, "gpu": gpu_name, "deviceId": gpu_id}) + "\n")
sys.stdout.flush()

def nms(boxes, scores, iou_thresh=0.45, limit=80):
    if len(scores) == 0:
        return []
    order = np.argsort(scores)[::-1]
    x1, y1, x2, y2 = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
    areas = np.maximum(0.0, x2 - x1) * np.maximum(0.0, y2 - y1)
    kept = []
    while order.size > 0 and len(kept) < limit:
        i = int(order[0])
        kept.append(i)
        if order.size == 1:
            break
        rest = order[1:]
        xx1 = np.maximum(x1[i], x1[rest])
        yy1 = np.maximum(y1[i], y1[rest])
        xx2 = np.minimum(x2[i], x2[rest])
        yy2 = np.minimum(y2[i], y2[rest])
        inter = np.maximum(0.0, xx2 - xx1) * np.maximum(0.0, yy2 - yy1)
        union = areas[i] + areas[rest] - inter
        iou = np.where(union > 0.0, inter / union, 0.0)
        order = rest[iou < iou_thresh]
    return kept

def detect(path, raw=None):
    if raw:
        width, height = int(raw[0]), int(raw[1])
        with open(path, "rb") as handle:
            pixels = np.frombuffer(handle.read(), dtype=np.uint8).reshape(height, width, 4)
        image = Image.fromarray(np.ascontiguousarray(pixels[:, :, 2::-1]))
    else:
        image = Image.open(path).convert("RGB")
    width, height = image.size
    pad_h, pad_w = (480, 864) if width >= height else (864, 480)
    scale = min(pad_w / max(1, width), pad_h / max(1, height))
    rw = max(1, min(pad_w, int(round(width * scale))))
    rh = max(1, min(pad_h, int(round(height * scale))))
    resized = image.resize((rw, rh), Image.BILINEAR)
    canvas = np.full((pad_h, pad_w, 3), 114, dtype=np.uint8)
    canvas[:rh, :rw, :] = np.asarray(resized, dtype=np.uint8)
    tensor = (canvas.transpose(2, 0, 1).astype(np.float32) / 255.0)[None]
    outputs = session.run(None, {input_name: tensor})
    box_parts, score_parts = [], []
    for index, stride in enumerate((8, 16, 32)):
        logits = np.clip(outputs[index * 2][0, 0], -40.0, 40.0)
        prob = 1.0 / (1.0 + np.exp(-logits))
        ys, xs = np.where(prob > 0.12)
        if ys.size == 0:
            continue
        ltrb = outputs[index * 2 + 1][0][:, ys, xs]
        s_inv = float(stride) / scale
        cx = (xs.astype(np.float32) + 0.5) * s_inv
        cy = (ys.astype(np.float32) + 0.5) * s_inv
        b = np.stack([
            cx - ltrb[0] * s_inv,
            cy - ltrb[1] * s_inv,
            cx + ltrb[2] * s_inv,
            cy + ltrb[3] * s_inv,
        ], axis=1)
        box_parts.append(b)
        score_parts.append(prob[ys, xs].astype(np.float32))
    if not box_parts:
        return []
    all_boxes = np.concatenate(box_parts, axis=0)
    all_scores = np.concatenate(score_parts, axis=0)
    kept = nms(all_boxes, all_scores, 0.45, 80)
    found = []
    for i in kept:
        x1, y1, x2, y2 = all_boxes[i]
        x1 = float(max(0.0, min(width - 1, x1)))
        y1 = float(max(0.0, min(height - 1, y1)))
        x2 = float(max(0.0, min(width, x2)))
        y2 = float(max(0.0, min(height, y2)))
        if x2 - x1 < 6.0 or y2 - y1 < 6.0:
            continue
        found.append({
            "left": round(x1, 1),
            "top": round(y1, 1),
            "w": round(x2 - x1, 1),
            "h": round(y2 - y1, 1),
            "score": round(float(all_scores[i]), 3),
        })
    return found

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req_id = None
    capture_id = None
    try:
        message = json.loads(line)
        req_id = message.get("id")
        capture_id = message.get("captureId")
        boxes = detect(message["path"], message.get("raw"))
        sys.stdout.write(json.dumps({"id": req_id, "captureId": capture_id, "boxes": boxes}) + "\n")
    except Exception as error:
        sys.stdout.write(json.dumps({"id": req_id, "captureId": capture_id, "boxes": [], "error": str(error)[:200]}) + "\n")
    sys.stdout.flush()
`;

type SpawnFn = (command: string, args: string[]) => ChildProcessWithoutNullStreams;
type PythonCommand = { command: string; args: string[] };

export interface PythonProbeOptions {
  signal?: AbortSignal;
  spawn?: SpawnFn;
  timeoutMs?: number;
}

function killQuietly(proc: ChildProcessWithoutNullStreams): void {
  try {
    if (!proc.killed) proc.kill();
  } catch {
    // Already gone.
  }
}

export function pythonWorksAsync(
  command: string,
  args: string[],
  timeoutMs = 4_000,
  options: PythonProbeOptions = {},
): Promise<boolean> {
  const { signal } = options;
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    let settled = false;
    let probe: ChildProcessWithoutNullStreams | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      resolve(ok);
    };
    const cancel = () => {
      if (probe) killQuietly(probe);
      finish(false);
    };
    try {
      const argv = [...args, "-c", "import onnxruntime, PIL, numpy"];
      probe = options.spawn
        ? options.spawn(command, argv)
        : (spawn(command, argv, {
            windowsHide: true,
            stdio: "ignore",
          }) as unknown as ChildProcessWithoutNullStreams);
      timer = setTimeout(cancel, timeoutMs);
      signal?.addEventListener("abort", cancel, { once: true });
      probe.on("error", () => finish(false));
      probe.on("exit", (code) => finish(code === 0));
    } catch {
      finish(false);
    }
  });
}

export async function findPythonAsync(
  candidates: PythonCommand[] = [
    { command: "python", args: [] },
    { command: "py", args: ["-3"] },
  ],
  options: PythonProbeOptions = {},
): Promise<PythonCommand | null> {
  for (const candidate of candidates) {
    if (options.signal?.aborted) return null;
    if (await pythonWorksAsync(candidate.command, candidate.args, options.timeoutMs, options)) {
      return options.signal?.aborted ? null : candidate;
    }
  }
  return null;
}

/** Test seams and limits for the detector. */
export interface IconDetectorOptions {
  findPython?: (signal: AbortSignal) => Promise<PythonCommand | null>;
  ensureModel?: (signal: AbortSignal) => Promise<boolean>;
  spawn?: SpawnFn;
  startupTimeoutMs?: number;
  /** A detection slower than this retires the worker. */
  detectTimeoutMs?: number;
  restartCooldownMs?: number;
}

interface IconWorker {
  proc: ChildProcessWithoutNullStreams;
  ready: boolean;
  retired: boolean;
  buffer: string;
  waiters: Map<number, { captureId: string; settle: (boxes: IconBox[]) => void }>;
  abandon: (error: Error) => void;
}

export function createIconDetector(
  userData: string,
  options: IconDetectorOptions = {},
): {
  /**
   * `raw` marks the file as headerless BGRA pixels of that size. Boxes for a capture
   * that a newer capture superseded come back empty.
   */
  detect(
    imagePath: string,
    raw?: { width: number; height: number },
    captureId?: string | number,
  ): Promise<IconBox[]>;
  warmup(): void;
  stop(): void;
  status(): string;
} {
  const modelPath = join(userData, "models", "icon-detect.onnx");
  const scriptPath = join(userData, "host-helper", "host-icons.py");
  const startupTimeoutMs = options.startupTimeoutMs ?? 45_000;
  const detectTimeoutMs = options.detectTimeoutMs ?? 4_000;
  const cooldownMs = options.restartCooldownMs ?? 5_000;
  let worker: IconWorker | null = null;
  let starting: { controller: AbortController; done: Promise<void> } | null = null;
  let nextId = 1;
  let latestCapture = "";
  let note = "icon detector not started";
  let python: PythonCommand | null | undefined;
  let generation = 0;
  let warmed = -1;
  let retryAt = 0;
  let failures = 0;

  async function ensureModel(signal: AbortSignal): Promise<boolean> {
    if (options.ensureModel) return options.ensureModel(signal);
    if (existsSync(modelPath)) return true;
    mkdirSync(join(userData, "models"), { recursive: true });
    note = "downloading icon detector";
    const response = await fetch(MODEL_URL, { signal });
    if (!response.ok) {
      note = `icon detector download failed (${response.status})`;
      return false;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== MODEL_BYTES) {
      note = "icon detector download was incomplete";
      return false;
    }
    if (signal.aborted) return false;
    writeFileSync(modelPath, bytes);
    return true;
  }

  function retire(target: IconWorker, reason: string): void {
    if (target.retired) return;
    target.retired = true;
    target.ready = false;
    if (worker === target) worker = null;
    for (const waiter of [...target.waiters.values()]) waiter.settle([]);
    target.waiters.clear();
    target.abandon(new Error(reason));
    killQuietly(target.proc);
  }

  function backOff(): void {
    failures += 1;
    retryAt = Date.now() + Math.min(cooldownMs * 2 ** Math.min(failures - 1, 5), 120_000);
  }

  function launch(command: PythonCommand): Promise<void> {
    const argv = [...command.args, "-u", scriptPath, modelPath];
    let proc: ChildProcessWithoutNullStreams;
    if (options.spawn) proc = options.spawn(command.command, argv);
    else {
      mkdirSync(join(userData, "host-helper"), { recursive: true });
      writeFileSync(scriptPath, WORKER, "utf8");
      proc = spawn(command.command, argv, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    }
    const own: IconWorker = {
      proc,
      ready: false,
      retired: false,
      buffer: "",
      waiters: new Map(),
      abandon: () => undefined,
    };
    worker = own;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => retire(own, "icon detector did not start"),
        startupTimeoutMs,
      );
      own.abandon = (error) => {
        clearTimeout(timer);
        own.abandon = () => undefined;
        reject(error);
      };
      const gone = (reason: string) => {
        if (own.retired) return;
        if (own.ready) {
          note = reason;
          generation += 1;
          backOff();
        }
        retire(own, reason);
      };
      proc.stdin.on("error", () => undefined);
      proc.stderr?.on("data", () => undefined);
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk: string) => {
        if (own.retired) return;
        own.buffer += chunk;
        let newline = own.buffer.indexOf("\n");
        while (newline >= 0) {
          const line = own.buffer.slice(0, newline).trim();
          own.buffer = own.buffer.slice(newline + 1);
          newline = own.buffer.indexOf("\n");
          if (!line) continue;
          let message: {
            ready?: boolean;
            gpu?: string;
            id?: number;
            captureId?: unknown;
            boxes?: IconBox[];
          };
          try {
            message = JSON.parse(line);
          } catch {
            // Ignore a partial or non-JSON line.
            continue;
          }
          if (!message || typeof message !== "object") continue;
          if (message.ready) {
            if (own.ready) continue;
            clearTimeout(timer);
            own.ready = true;
            own.abandon = () => undefined;
            note = message.gpu ? `icon detector ready (${message.gpu})` : "icon detector ready";
            resolve();
            continue;
          }
          if (typeof message.id !== "number") continue;
          const waiter = own.waiters.get(message.id);
          if (!waiter) continue;
          failures = 0;
          const current =
            String(message.captureId ?? "") === waiter.captureId &&
            waiter.captureId === latestCapture;
          waiter.settle(current && Array.isArray(message.boxes) ? message.boxes : []);
        }
      });
      proc.on("exit", () => gone("icon detector stopped"));
      proc.on("error", (error) => gone(error.message));
    });
  }

  function ensure(): void {
    if (worker || starting) return;
    const controller = new AbortController();
    const { signal } = controller;
    const run = { controller, done: Promise.resolve() };
    starting = run;
    run.done = (async () => {
      if (python === undefined) {
        const found = options.findPython
          ? await options.findPython(signal)
          : await findPythonAsync(undefined, { signal });
        // A cancelled probe says nothing about whether Python exists.
        if (signal.aborted) return;
        python = found;
      }
      if (!python) {
        note = "icon detector needs Python with onnxruntime, pillow and numpy";
        return;
      }
      const haveModel = await ensureModel(signal);
      if (signal.aborted) return;
      if (!haveModel) {
        backOff();
        return;
      }
      await launch(python);
    })()
      .catch((error: unknown) => {
        if (signal.aborted) return;
        note = error instanceof Error ? error.message : String(error);
        if (worker) retire(worker, note);
        backOff();
      })
      .finally(() => {
        if (starting === run) starting = null;
      });
  }

  return {
    status: () => note,
    warmup: () => {
      if (warmed === generation) return;
      warmed = generation;
      ensure();
    },
    stop: () => {
      generation += 1;
      retryAt = 0;
      failures = 0;
      latestCapture = "";
      const run = starting;
      starting = null;
      run?.controller.abort();
      if (worker) retire(worker, "icon detector stopped");
    },
    detect: async (imagePath, raw, captureId) => {
      const own = worker;
      if (!own && !starting && python !== null && Date.now() >= retryAt) {
        warmed = generation;
        ensure();
      }
      if (!own?.ready) return [];
      const id = nextId;
      nextId += 1;
      const capture = captureId === undefined ? `auto-${id}` : String(captureId);
      latestCapture = capture;
      for (const waiter of [...own.waiters.values()]) {
        if (waiter.captureId !== capture) waiter.settle([]);
      }
      return await new Promise<IconBox[]>((resolve) => {
        const timer = setTimeout(() => {
          note = "icon detector stalled";
          generation += 1;
          backOff();
          retire(own, note);
        }, detectTimeoutMs);
        const settle = (boxes: IconBox[]) => {
          clearTimeout(timer);
          own.waiters.delete(id);
          resolve(boxes);
        };
        own.waiters.set(id, { captureId: capture, settle });
        try {
          own.proc.stdin.write(
            `${JSON.stringify({
              id,
              captureId: capture,
              path: imagePath,
              ...(raw ? { raw: [raw.width, raw.height] } : {}),
            })}\n`,
          );
        } catch {
          settle([]);
        }
      });
    },
  };
}
