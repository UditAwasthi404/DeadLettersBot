# Disposable Windows guest setup, version windows-guest-adapter/1.
# Run only inside a virtual machine that will be discarded after the evaluation.
$ErrorActionPreference = 'Stop'
$system = Get-CimInstance Win32_ComputerSystem
$text = "$($system.Manufacturer) $($system.Model)"
if ($text -notmatch 'Virtual Machine|VMware|VirtualBox|innotek|QEMU|KVM|Xen|Parallels|Amazon EC2|Google Compute Engine|Bochs') {
  throw "Refusing guest setup: this host is not a recognized virtual machine ($text)."
}
if ($env:AGENTOS_DISPOSABLE_GUEST -ne '1') {
  throw 'Set AGENTOS_DISPOSABLE_GUEST=1 only inside the disposable guest.'
}
Write-Output "guest-setup windows-guest-adapter/1 $($system.Manufacturer) $($system.Model)"
