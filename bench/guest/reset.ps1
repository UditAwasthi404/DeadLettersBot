# Disposable Windows guest reset, version windows-guest-adapter/1.
# Closes evaluation apps. Refuses a physical host.
$ErrorActionPreference = 'Stop'
$system = Get-CimInstance Win32_ComputerSystem
$text = "$($system.Manufacturer) $($system.Model)"
if ($text -notmatch 'Virtual Machine|VMware|VirtualBox|innotek|QEMU|KVM|Xen|Parallels|Amazon EC2|Google Compute Engine|Bochs') {
  throw "Refusing guest reset: this host is not a recognized virtual machine ($text)."
}
if ($env:AGENTOS_DISPOSABLE_GUEST -ne '1') {
  throw 'Set AGENTOS_DISPOSABLE_GUEST=1 only inside the disposable guest.'
}
Get-Process notepad, Calculator, SystemSettings -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Write-Output 'guest-reset windows-guest-adapter/1'
