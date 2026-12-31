/**
 * Runs one shell command on this PC in the background: no window, no stdin,
 * a fresh PATH, and the whole process tree stopped on timeout or cancel.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, statSync, unlink, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export interface HostShellResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  cancelled: boolean;
}

export interface HostShellOptions {
  timeoutMs: number;
  cwd?: string;
  /** Run `command` as source code in this language instead of the shell. */
  language?: HostScriptLanguage;
  /** Polled while the command runs. True stops the whole process tree. */
  cancelled?: () => boolean;
}

const KEEP_HEAD = 20_000;
const KEEP_TAIL = 60_000;

/** Drop wrappers that only make sense in an interactive terminal. */
export function normalizeWindowsCommand(raw: string): string {
  let command = raw.trim();
  const fenced = /^```[\w-]*\r?\n([\s\S]*?)\r?\n```$/.exec(command);
  if (fenced?.[1]) command = fenced[1].trim();
  command = command.replace(
    /((?:^|[\s;&|"'(])(?:powershell|pwsh)(?:\.exe)?["']?(?:\s+-\w+(?:\s+(?!-)\w+)??)*?)\s+-NoExit\b/gi,
    "$1",
  );
  // `powershell -Command "..."` inside PowerShell only adds a layer of quoting.
  const wrapped =
    /^(?:powershell|pwsh)(?:\.exe)?(?:\s+-(?:NoProfile|NonInteractive|NoLogo|ExecutionPolicy\s+\w+|WindowStyle\s+\w+))*\s+-(?:Command|c)\s+(["'])([\s\S]*)\1$/i.exec(
      command,
    );
  if (wrapped?.[1] && wrapped[2] && !wrapped[2].includes(wrapped[1])) {
    command = wrapped[2].trim();
  }
  return translateBash(command);
}

/** Rewrite a few common Unix habits that Windows PowerShell 5.1 rejects. */
function translateBash(command: string): string {
  // Scripts with here-strings or embedded source are left alone.
  if (/@['"]|^\s*(?:cmd|bash|wsl|sh)(?:\.exe)?\s/im.test(command)) return command;
  const parts = command.split(/("[^"\n]*"|'[^'\n]*')/);
  let out = "";
  for (let i = 0; i < parts.length; i += 1) {
    let part = parts[i] ?? "";
    if (i % 2 === 0) {
      part = part
        .replace(/\s*2>\s*\/dev\/null/g, " 2>$null")
        .replace(/\s*&?>\s*\/dev\/null/g, " >$null")
        .replace(/(^|[;&\n]\s*)mkdir\s+-p\s+([^\s;&|]+)/g, "$1New-Item -ItemType Directory -Force -Path $2 | Out-Null")
        .replace(/(^|[;&\n]\s*)export\s+([A-Za-z_]\w*)=/g, "$1$env:$2=")
        .replace(/\s*&&\s*/g, "; if (-not $?) { exit $(if ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }) }; ");
    }
    out += part;
  }
  return out;
}

const WINDOWS_PRELUDE = String.raw`$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
$__dlbPath = @($env:Path, [Environment]::GetEnvironmentVariable('Path','Machine'), [Environment]::GetEnvironmentVariable('Path','User')) -join ';'
$__dlbSeen = @{}
$env:Path = (($__dlbPath -split ';') | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_.Trim()) } | Where-Object { $_ -and -not $__dlbSeen.ContainsKey($_.ToLower()) -and ($__dlbSeen[$_.ToLower()] = $true) }) -join ';'
$__dlbPy = Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue | Where-Object { $_.Source -notmatch '\\WindowsApps\\' } | Select-Object -First 1
$__dlbPy3 = Get-Command python3.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($__dlbPy -and (-not $__dlbPy3 -or $__dlbPy3.Source -match '\\WindowsApps\\')) { Set-Alias -Name python3 -Value $__dlbPy.Source -Scope Global }
if ($__dlbPy -and -not (Get-Command pip -ErrorAction SilentlyContinue)) { function global:pip { & $__dlbPy.Source -m pip @args } }
if (-not (Get-Command which -ErrorAction SilentlyContinue)) { function global:which { foreach ($n in $args) { $c = Get-Command $n -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { if ($c.Source) { $c.Source } else { $c.Definition } } else { Write-Error "$n not found"; $global:LASTEXITCODE = 1 } } } }
if ((Get-Command curl -ErrorAction SilentlyContinue).CommandType -eq 'Alias' -and (Get-Command curl.exe -ErrorAction SilentlyContinue)) { Remove-Item Alias:curl -Force -ErrorAction SilentlyContinue }
$__dlbExtra = @("$env:LOCALAPPDATA\Microsoft\WinGet\Links", "$env:APPDATA\npm", "$env:USERPROFILE\.local\bin", "$env:USERPROFILE\.cargo\bin", "$env:USERPROFILE\scoop\shims")
if ($__dlbPy) { $__dlbExtra += (Join-Path (Split-Path $__dlbPy.Source) 'Scripts') }
$__dlbExtra += @(Get-ChildItem "$env:APPDATA\Python\Python*\Scripts" -Directory -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
foreach ($__dlbDir in $__dlbExtra) { if ((Test-Path -LiteralPath $__dlbDir) -and -not $__dlbSeen.ContainsKey($__dlbDir.ToLower())) { $env:Path += ";$__dlbDir"; $__dlbSeen[$__dlbDir.ToLower()] = $true } }
$Desktop = [Environment]::GetFolderPath('Desktop')
$Documents = [Environment]::GetFolderPath('MyDocuments')
$Downloads = try { (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path } catch { $null }
if (-not $Downloads) { $Downloads = Join-Path $HOME 'Downloads' }
$env:DESKTOP_DIR = $Desktop; $env:DOCUMENTS_DIR = $Documents; $env:DOWNLOADS_DIR = $Downloads
$global:LASTEXITCODE = 0
$Error.Clear()
`;

function windowsScript(command: string): string {
  // A leading param()/using statement cannot follow other code.
  if (/^\s*(?:#requires|using\s|param\s*\(|\[CmdletBinding)/i.test(command)) return command;
  return `${WINDOWS_PRELUDE}
$global:__dlbOk = $true
& {
${command}
$global:__dlbOk = $?
} | Out-Default
if (-not $global:__dlbOk) {
  if ($LASTEXITCODE) { exit $LASTEXITCODE }
  if ($Error.Count -and '${/SilentlyContinue|Ignore|2>\s*\$null/i.test(command) ? "" : "strict"}') { exit 1 }
}
exit 0
`;
}

/** Save inline `python -c '...'` / `node -e '...'` code so PowerShell 5 cannot strip its quotes. */
export function liftInlineCode(
  command: string,
  save: (extension: string, code: string) => string,
): string {
  const match = /^(\s*(?:python3?|py|node|bun)(?:\.exe)?)\s+(-c|-e|--eval)\s+(['"])([\s\S]*)\3\s*$/i.exec(command);
  if (!match?.[1] || !match[3] || !match[4]) return command;
  const [, tool, , quote, body] = match;
  const code = quote === "'" ? body.replace(/''/g, "'") : body.replace(/`"/g, '"');
  if (body.replace(quote === "'" ? /''/g : /`"/g, "").includes(quote)) return command;
  if (!code.includes('"') || (quote === '"' && code.includes("$"))) return command;
  const path = save(/node|bun/i.test(tool) ? ".js" : ".py", code);
  return `${tool} '${path.replace(/'/g, "''")}'`;
}

export type HostScriptLanguage = "python" | "node";

/** "$Desktop", "$env:DOWNLOADS_DIR\x" and similar names for the user's folders. */
function knownFolder(path: string): { name: string; rest: string } | null {
  const match = /^(?:\$env:|\$|%)(desktop|documents|downloads)(?:_DIR)?%?((?:[\\/].*)?)$/i.exec(path);
  if (!match?.[1]) return null;
  return { name: match[1][0]?.toUpperCase() + match[1].slice(1).toLowerCase(), rest: match[2] ?? "" };
}

export function resolveShellCwd(cwd: string | undefined): string | null {
  const home = homedir();
  const wanted = (cwd ?? "").trim().replace(/^["']|["']$/g, "");
  if (!wanted) return home;
  let path = wanted.replace(/^(?:~|\$HOME|\$env:USERPROFILE|%USERPROFILE%)(?=$|[\\/])/i, home);
  const known = knownFolder(path);
  if (known) path = join(home, known.name) + known.rest;
  path = path.replace(/\$env:(\w+)|%(\w+)%/gi, (whole, a?: string, b?: string) => process.env[a ?? b ?? ""] ?? whole);
  const absolute = /^(?:[a-z]:[\\/]|[\\/])/i.test(path) ? path : join(home, path);
  try {
    return statSync(absolute).isDirectory() ? absolute : null;
  } catch {
    return null;
  }
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    killer.on("error", () => child.kill());
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export function runHostShell(command: string, options: HostShellOptions): Promise<HostShellResult> {
  // Windows may keep these folders under OneDrive, so the script resolves them itself.
  const known = process.platform === "win32" ? knownFolder((options.cwd ?? "").trim().replace(/^["']|["']$/g, "")) : null;
  const cwd = known ? homedir() : resolveShellCwd(options.cwd);
  if (!cwd) {
    return Promise.resolve({
      exitCode: 1,
      output: `Working directory not found: ${options.cwd}`,
      timedOut: false,
      cancelled: false,
    });
  }
  const windows = process.platform === "win32";
  const sources: string[] = [];
  const save = (extension: string, code: string) => {
    const path = join(tmpdir(), `dlb-${randomUUID()}${extension}`);
    writeFileSync(path, code, "utf8");
    sources.push(path);
    return path;
  };
  let body = command;
  if (options.language) {
    const python = options.language === "python";
    const path = save(python ? ".py" : ".js", command);
    body = windows
      ? `${python ? "python" : "node"} '${path.replace(/'/g, "''")}'`
      : `${python ? "python3" : "node"} '${path.replace(/'/g, "'\\''")}'`;
  } else if (windows) {
    body = liftInlineCode(normalizeWindowsCommand(command), save);
  }
  let script = "";
  let file = "/bin/sh";
  let args = ["-c", body];
  if (windows) {
    script = join(tmpdir(), `dlb-${randomUUID()}.ps1`);
    const enter = known
      ? `Set-Location -LiteralPath ($${known.name} + '${known.rest.replace(/'/g, "''")}') -ErrorAction Stop\n`
      : "";
    writeFileSync(script, `\uFEFF${windowsScript(enter + body)}`, "utf8");
    file = "powershell.exe";
    args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script];
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
    PYTHONUNBUFFERED: "1",
    PIP_DISABLE_PIP_VERSION_CHECK: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_PAGER: "cat",
    PAGER: "cat",
    NO_COLOR: "1",
    ...(windows ? {} : {
      DESKTOP_DIR: join(homedir(), "Desktop"),
      DOCUMENTS_DIR: join(homedir(), "Documents"),
      DOWNLOADS_DIR: join(homedir(), "Downloads"),
    }),
  };
  delete env.ELECTRON_RUN_AS_NODE;

  return new Promise((resolve) => {
    let head = "";
    let tail = "";
    let dropped = false;
    let timedOut = false;
    let cancelled = false;
    let done = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const child = spawn(file, args, {
      cwd,
      env,
      windowsHide: true,
      detached: !windows,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const collect = (text: string) => {
      if (head.length < KEEP_HEAD) {
        const room = KEEP_HEAD - head.length;
        head += text.slice(0, room);
        text = text.slice(room);
      }
      if (!text) return;
      tail += text;
      if (tail.length > KEEP_TAIL) {
        tail = tail.slice(-KEEP_TAIL);
        dropped = true;
      }
    };
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    const finish = (exitCode: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (poll) clearInterval(poll);
      if (grace) clearTimeout(grace);
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (script && existsSync(script)) unlink(script, () => undefined);
      let output = dropped ? `${head}\n[... output cut ...]\n${tail}` : head + tail;
      if (script) output = output.split(script).join("command");
      for (const source of sources) {
        unlink(source, () => undefined);
        output = output.split(source).join("script");
      }
      resolve({ exitCode, output, timedOut, cancelled });
    };
    const stop = () => {
      killTree(child);
      grace ??= setTimeout(() => finish(null), 4_000);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, options.timeoutMs);
    const poll = options.cancelled
      ? setInterval(() => {
          if (cancelled || !options.cancelled?.()) return;
          cancelled = true;
          stop();
        }, 250)
      : undefined;
    child.on("error", (error) => {
      collect(error.message);
      finish(null);
    });
    // A detached grandchild can hold the pipes open after the shell exits.
    child.on("exit", (code) => {
      if (grace) clearTimeout(grace);
      grace = setTimeout(() => finish(code), 1_500);
    });
    child.on("close", (code) => finish(code));
  });
}

/** Keep the start and, more usefully, the end of long output. */
export function clipShellOutput(text: string, limit: number): string {
  const clean = text
    .replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g"), "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line.includes("\r") ? (line.split("\r").filter(Boolean).pop() ?? "") : line))
    .join("\n")
    .trim();
  if (clean.length <= limit) return clean;
  const head = Math.floor(limit / 4);
  return `${clean.slice(0, head)}\n[... ${clean.length - limit} characters cut ...]\n${clean.slice(-(limit - head))}`;
}
