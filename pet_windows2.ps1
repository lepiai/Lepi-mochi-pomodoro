Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public class WinUtil3 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static List<string> Rows = new List<string>();
  public static bool CB(IntPtr h, IntPtr l) {
    RECT r; GetWindowRect(h, out r);
    int w = r.Right - r.Left, hh = r.Bottom - r.Top;
    bool vis = IsWindowVisible(h);
    if (w < 150 || w > 700 || hh < 150 || hh > 700) return true;
    uint pid; GetWindowThreadProcessId(h, out pid);
    var t = new StringBuilder(256); GetWindowText(h, t, 256);
    var c = new StringBuilder(256); GetClassName(h, c, 256);
    int ex = GetWindowLong(h, -20);
    Rows.Add(string.Format("h={0}|pid={1}|vis={2}|{3},{4}|{5}x{6}|'{7}'|cls={8}|ex=0x{9:X}", h, pid, vis, r.Left, r.Top, w, hh, t, c, ex));
    return true;
  }
}
"@
[WinUtil3]::SetProcessDPIAware() | Out-Null
[WinUtil3]::Rows.Clear()
[WinUtil3]::EnumWindows([WinUtil3+EnumProc]{ param($h,$l) [WinUtil3]::CB($h,$l) }, [IntPtr]::Zero) | Out-Null
[WinUtil3]::Rows | ForEach-Object { $_ }
"---- processes:"
Get-Process | Where-Object { $_.ProcessName -match 'python|node|electron|mochi|MiniHome|Rocket|tauri|taomato|clock|timer' } | Select-Object Id,ProcessName,Path | Format-Table -AutoSize | Out-String -Width 200
