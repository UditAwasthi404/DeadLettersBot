# Measure Electron desktop baseline (Phase 0). Writes a report under docs/perf/ (gitignored runs preferred).
param(
  [string]$OutDir = "docs/perf",
  [int]$Samples = 3
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$report = Join-Path $OutDir "electron-baseline-$stamp.md"

$node = (node -v) 2>$null
$electronPkg = Join-Path $PSScriptRoot "..\packages\desktop\node_modules\electron\package.json"
$electronVer = if (Test-Path $electronPkg) {
  (Get-Content $electronPkg -Raw | ConvertFrom-Json).version
} else { "unknown" }

$os = [System.Environment]::OSVersion.VersionString
$machine = $env:COMPUTERNAME

$lines = @(
  "# Electron baseline",
  "",
  "- machine: $machine",
  "- os: $os",
  "- node: $node",
  "- electron: $electronVer",
  "- samples: $Samples",
  "- method: cold start to Vite ready (http://127.0.0.1:5173) then launch ``pnpm --filter @agentos/desktop electron``; record process count and wall time.",
  "",
  "## Notes",
  "",
  "Fill cold-start ms, RSS, and first-paint manually after each sample until automated probes land.",
  ""
)

Set-Content -Path $report -Value ($lines -join "`n") -Encoding utf8
Write-Host "Wrote $report"
Get-Content $report
