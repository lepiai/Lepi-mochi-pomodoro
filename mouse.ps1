param(
  [string]$op = "move",
  [int]$x = 0,
  [int]$y = 0,
  [int]$x2 = 0,
  [int]$y2 = 0,
  [int]$ms = 1000
)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MouseApi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, IntPtr e);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  public const uint LEFT_DOWN = 0x0002;
  public const uint LEFT_UP = 0x0004;
  public const uint RIGHT_DOWN = 0x0008;
  public const uint RIGHT_UP = 0x0010;
}
"@
[MouseApi]::SetProcessDPIAware() | Out-Null

function GetPos() { $p = New-Object MouseApi+POINT; [MouseApi]::GetCursorPos([ref]$p) | Out-Null; return "$($p.X),$($p.Y)" }

switch ($op) {
  "move" {
    [MouseApi]::SetCursorPos($x, $y) | Out-Null
    Start-Sleep -Milliseconds 80
    "pos=$(GetPos)"
  }
  "down" {
    [MouseApi]::SetCursorPos($x, $y) | Out-Null
    Start-Sleep -Milliseconds 60
    [MouseApi]::mouse_event([MouseApi]::LEFT_DOWN, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 30
    "down at $(GetPos)"
  }
  "up" {
    [MouseApi]::mouse_event([MouseApi]::LEFT_UP, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 30
    "up at $(GetPos)"
  }
  "click" {
    [MouseApi]::SetCursorPos($x, $y) | Out-Null
    Start-Sleep -Milliseconds 60
    [MouseApi]::mouse_event([MouseApi]::LEFT_DOWN, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    [MouseApi]::mouse_event([MouseApi]::LEFT_UP, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    "click at $(GetPos)"
  }
  "rclick" {
    [MouseApi]::SetCursorPos($x, $y) | Out-Null
    Start-Sleep -Milliseconds 60
    [MouseApi]::mouse_event([MouseApi]::RIGHT_DOWN, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    [MouseApi]::mouse_event([MouseApi]::RIGHT_UP, 0, 0, 0, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    "rclick at $(GetPos)"
  }
  "glide" {
    $steps = [Math]::Max(10, [int]($ms / 10))
    $sx = $x; $sy = $y; $ex = $x2; $ey = $y2
    $dx = ($ex - $sx) / $steps; $dy = ($ey - $sy) / $steps
    $sw = [Diagnostics.Stopwatch]::StartNew()
    for ($i = 1; $i -le $steps; $i++) {
      $nx = [int][Math]::Round($sx + $dx * $i)
      $ny = [int][Math]::Round($sy + $dy * $i)
      [MouseApi]::SetCursorPos($nx, $ny) | Out-Null
      $target = $ms * $i / $steps
      while ($sw.ElapsedMilliseconds -lt $target) { Start-Sleep -Milliseconds 1 }
    }
    $p = New-Object MouseApi+POINT; [MouseApi]::GetCursorPos([ref]$p) | Out-Null
    "glide done steps=$steps end=$($p.X),$($p.Y) elapsed=$($sw.ElapsedMilliseconds)ms"
  }
  default { "unknown op" }
}
