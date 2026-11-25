Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public class WinWalk {
  [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static List<string> Rows = new List<string>();
  public static void Walk(IntPtr h, int depth) {
    RECT r; GetWindowRect(h, out r);
    int w = r.Right-r.Left, hh = r.Bottom-r.Top;
    if (w >= 240 && w <= 460 && hh >= 280 && hh <= 520) {
      uint pid; GetWindowThreadProcessId(h, out pid);
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      Rows.Add(string.Format("h={0}|pid={1}|vis={2}|{3},{4}|{5}x{6}|'{7}'|cls={8}|ex=0x{9:X}|d={10}", h, pid, IsWindowVisible(h), r.Left, r.Top, w, hh, t, c, GetWindowLong(h,-20), depth));
    }
    IntPtr ch = GetWindow(h, 5);
    while (ch != IntPtr.Zero) { Walk(ch, depth+1); ch = GetWindow(ch, 2); }
  }
}
"@
[WinWalk]::SetProcessDPIAware() | Out-Null
$top = [WinWalk]::GetTopWindow([IntPtr]::Zero)
while ($top -ne [IntPtr]::Zero) {
  [WinWalk]::Walk($top, 0)
  $top = [WinWalk]::GetWindow($top, 2)
}
"--- windows with size ~300x380 (any depth):"
[WinWalk]::Rows | ForEach-Object { $_ }
