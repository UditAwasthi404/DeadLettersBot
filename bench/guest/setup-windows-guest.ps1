# Disposable Windows guest setup. Refuses a physical host.
$ErrorActionPreference = 'Stop'
$probe = Get-CimInstance Win32_ComputerSystem
$manufacturer = [string]$probe.Manufacturer
$model = [string]$probe.Model
$virtual = $manufacturer -match 'Microsoft Corporation|VMware|innotek|QEMU|Xen|VirtualBox' -or $model -match 'Virtual Machine|VMware|VirtualBox|HVM'
if (-not $virtual) {
  throw "Refusing guest setup on a physical host ($manufacturer $model)."
}
if ($env:AGENTOS_DISPOSABLE_GUEST -ne '1') {
  throw 'Set AGENTOS_DISPOSABLE_GUEST=1 only inside the disposable Windows guest.'
}
Write-Output "guest-setup-ok manufacturer=$manufacturer model=$model"
