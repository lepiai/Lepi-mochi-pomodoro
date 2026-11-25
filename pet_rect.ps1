Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WI {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
[WI]::SetProcessDPIAware() | Out-Null
$h = [IntPtr]4526548
$r = New-Object WI+RECT
[WI]::GetWindowRect($h, [ref]$r) | Out-Null
$t = New-Object System.Text.StringBuilder 256
[WI]::GetWindowText($h, $t, 256) | Out-Null
$c = New-Object System.Text.StringBuilder 256
[WI]::GetClassName($h, $c, 256) | Out-Null
"title=$t cls=$c"
"rect=$($r.Left),$($r.Top) - $($r.Right),$($r.Bottom) size=$($r.Right-$r.Left)x$($r.Bottom-$r.Top)"
"visible=$([WI]::IsWindowVisible($h)) iconic=$([WI]::IsIconic($h)) ex=0x$('{0:X}' -f [WI]::GetWindowLong($h,-20)) st=0x$('{0:X}' -f [WI]::GetWindowLong($h,-16))"
"fg=$([WI]::GetForegroundWindow())"
"--- process tree ---"
Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq 45468 -or $_.ProcessId -eq 45468 } | Select-Object ProcessId,Name,ParentProcessId | Format-Table -AutoSize | Out-String -Width 200
