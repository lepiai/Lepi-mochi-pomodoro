param([string]$op="rclick",[int]$x=0,[int]$y=0)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SI {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] inputs, int cb);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
  public const uint MOVE=0x0001, LEFT_DOWN=0x0002, LEFT_UP=0x0004, RIGHT_DOWN=0x0008, RIGHT_UP=0x0010, ABS=0x8000;
}
"@
[SI]::SetProcessDPIAware() | Out-Null
function Send([uint32]$flags) {
  $inp = New-Object SI+INPUT
  $inp.type = 0
  $inp.mi.dwFlags = $flags
  $arr = New-Object SI+INPUT[] 1
  $arr[0] = $inp
  $r = [SI]::SendInput(1, $arr, [System.Runtime.InteropServices.Marshal]::SizeOf([type][SI+INPUT]))
  return $r
}
switch ($op) {
  "rclick" {
    [SI]::SetCursorPos($x,$y) | Out-Null
    Start-Sleep -Milliseconds 120
    $a = Send ([SI]::RIGHT_DOWN)
    Start-Sleep -Milliseconds 90
    $b = Send ([SI]::RIGHT_UP)
    "sent down=$a up=$b"
  }
  "click" {
    [SI]::SetCursorPos($x,$y) | Out-Null
    Start-Sleep -Milliseconds 120
    $a = Send ([SI]::LEFT_DOWN)
    Start-Sleep -Milliseconds 90
    $b = Send ([SI]::LEFT_UP)
    "sent down=$a up=$b"
  }
}
$p = New-Object SI+POINT; [SI]::GetCursorPos([ref]$p) | Out-Null
"pos=$($p.X),$($p.Y)"
