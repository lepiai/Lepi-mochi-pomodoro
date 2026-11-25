Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WI2 {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
[WI2]::SetProcessDPIAware() | Out-Null
$p = Get-Process mochi-pomodoro -ErrorAction SilentlyContinue
if (-not $p) { "not running"; exit }
"pid=$($p.Id) hwnd=$($p.MainWindowHandle) title='$($p.MainWindowTitle)'"
$h = $p.MainWindowHandle
$r = New-Object WI2+RECT
[WI2]::GetWindowRect([IntPtr]$h, [ref]$r) | Out-Null
"rect=$($r.Left),$($r.Top) - $($r.Right),$($r.Bottom) size=$($r.Right-$r.Left)x$($r.Bottom-$r.Top)"
"visible=$([WI2]::IsWindowVisible([IntPtr]$h)) ex=0x$('{0:X}' -f [WI2]::GetWindowLong([IntPtr]$h,-20)) st=0x$('{0:X}' -f [WI2]::GetWindowLong([IntPtr]$h,-16))"
