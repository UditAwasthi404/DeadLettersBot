Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class KittyMove3 {
  public delegate bool Proc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Proc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  public static IntPtr Find() {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512);
      GetWindowText(h, sb, sb.Capacity);
      if (sb.ToString() == "Kitty") { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$h = [KittyMove3]::Find()
Write-Output "hwnd=$h"
if ($h -eq [IntPtr]::Zero) { exit 1 }
[void][KittyMove3]::SetWindowPos($h, [IntPtr](-1), 160, 100, 900, 620, 0x0040)
Start-Sleep -Milliseconds 900
$bmp = New-Object System.Drawing.Bitmap 1100, 760
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(120, 60, 0, 0, (New-Object System.Drawing.Size 1100, 760))
$path = "D:\CODE\DeadLettersBot\docs\design\screenshots\acrylic-over-ide.png"
$bmp.Save($path)
function Sample($x, $y) {
  $c = $bmp.GetPixel($x, $y)
  "{0},{1} = {2},{3},{4}" -f $x, $y, $c.R, $c.G, $c.B
}
Sample 30 30
Sample 80 180
Sample 220 240
Sample 700 400
$g.Dispose()
$bmp.Dispose()
[void][KittyMove3]::SetWindowPos($h, [IntPtr](-2), 160, 100, 900, 620, 0x0040)
Write-Output "saved"
