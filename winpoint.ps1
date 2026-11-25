Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WP {
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint ga);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
}
"@
[WP]::SetProcessDPIAware() | Out-Null
function Desc($h) {
  if ($h -eq [IntPtr]::Zero) { return "null" }
  $t = New-Object System.Text.StringBuilder 256; [WP]::GetWindowText($h, $t, 256) | Out-Null
  $c = New-Object System.Text.StringBuilder 256; [WP]::GetClassName($h, $c, 256) | Out-Null
  $p = 0; [WP]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
  "h=$h pid=$p cls=$c title='$t' ex=0x$('{0:X}' -f [WP]::GetWindowLong($h,-20))"
}
$pt = New-Object WP+POINT; $pt.X = 1705; $pt.Y = 1113
$h = [WP]::WindowFromPoint($pt)
"WindowFromPoint(1705,1113): " + (Desc $h)
$root = [WP]::GetAncestor($h, 2)
"root: " + (Desc $root)
"parent chain:"
$ch = $h
for ($i=0; $i -lt 5 -and $ch -ne [IntPtr]::Zero; $i++) { "  " + (Desc $ch); $ch = [WP]::GetParent($ch) }
"fg=" + (Desc ([WP]::GetForegroundWindow()))
