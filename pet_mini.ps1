Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public class WinUtil4 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static List<string> Rows = new List<string>();
  public static uint targetPid = 0;
  public static bool CB(IntPtr h, IntPtr l) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (targetPid != 0 && pid != targetPid) return true;
    RECT r; GetWindowRect(h, out r);
    var t = new StringBuilder(256); GetWindowText(h, t, 256);
    var c = new StringBuilder(256); GetClassName(h, c, 256);
    Rows.Add(string.Format("h={0}|pid={1}|vis={2}|{3},{4}|{5}x{6}|'{7}'|cls={8}|ex=0x{9:X}|st=0x{10:X}", h, pid, IsWindowVisible(h), r.Left, r.Top, r.Right-r.Left, r.Bottom-r.Top, t, c, GetWindowLong(h,-20), GetWindowLong(h,-16)));
    return true;
  }
}
"@
[WinUtil4]::SetProcessDPIAware() | Out-Null
$p = Get-CimInstance Win32_Process -Filter "ProcessId=15048"
"ExecutablePath=" + $p.ExecutablePath
"CommandLine=" + $p.CommandLine
"Parent=" + $p.ParentProcessId
[WinUtil4]::targetPid = 15048
[WinUtil4]::Rows.Clear()
[WinUtil4]::EnumWindows([WinUtil4+EnumProc]{ param($h,$l) [WinUtil4]::CB($h,$l) }, [IntPtr]::Zero) | Out-Null
"--- windows of pid 15048:"
[WinUtil4]::Rows | ForEach-Object { $_ }
$h = 197512
[WinUtil4]::Rows.Clear()
[WinUtil4]::EnumChildWindows([IntPtr]$h, [WinUtil4+EnumProc]{ param($a,$b) [WinUtil4]::CB($a,$b) }, [IntPtr]::Zero) | Out-Null
"--- children of RocketView:"
[WinUtil4]::Rows | ForEach-Object { $_ }
