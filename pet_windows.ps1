Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public class WinUtil2 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static List<string> Rows = new List<string>();
  public static bool CB(IntPtr h, IntPtr l) {
    RECT r; GetWindowRect(h, out r);
    int w = r.Right - r.Left, hh = r.Bottom - r.Top;
    uint pid; GetWindowThreadProcessId(h, out pid);
    var t = new StringBuilder(256); GetWindowText(h, t, 256);
    var c = new StringBuilder(256); GetClassName(h, c, 256);
    int ex = GetWindowLong(h, -20);
    bool vis = IsWindowVisible(h);
    Rows.Add(string.Format("h={0}|pid={1}|vis={2}|{3},{4}|{5}x{6}|'{7}'|cls={8}|ex=0x{9:X}|owner={10}", h, pid, vis, r.Left, r.Top, w, hh, t, c, ex, GetWindow(h, 4)));
    return true;
  }
}
"@
[WinUtil2]::SetProcessDPIAware() | Out-Null
[WinUtil2]::Rows.Clear()
[WinUtil2]::EnumWindows([WinUtil2+EnumProc]{ param($h,$l) [WinUtil2]::CB($h,$l) }, [IntPtr]::Zero) | Out-Null
[WinUtil2]::Rows | ForEach-Object { $_ }
