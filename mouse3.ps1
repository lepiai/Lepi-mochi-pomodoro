param([int]$x=0,[int]$y=0)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SI2 {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] inputs, int cb);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
}
"@
[SI2]::SetProcessDPIAware() | Out-Null
$sw = [int][Math]::Round(3840); $sh = [int][Math]::Round(2160)
$nx = [int](($x * 65535.0) / ($sw - 1))
$ny = [int](($y * 65535.0) / ($sh - 1))
$arr = New-Object SI2+INPUT[] 3
$arr[0].type = 0; $arr[0].mi.dx = $nx; $arr[0].mi.dy = $ny; $arr[0].mi.dwFlags = 0x8001
$arr[1].type = 0; $arr[1].mi.dx = $nx; $arr[1].mi.dy = $ny; $arr[1].mi.dwFlags = 0x8001 -bor 0x0008
$arr[2].type = 0; $arr[2].mi.dx = $nx; $arr[2].mi.dy = $ny; $arr[2].mi.dwFlags = 0x8001 -bor 0x0010
$r = [SI2]::SendInput(3, $arr, [System.Runtime.InteropServices.Marshal]::SizeOf([type][SI2+INPUT]))
"sent=$r err=$([System.Runtime.InteropServices.Marshal]::GetLastWin32Error())"
$p = New-Object SI2+POINT; [SI2]::GetCursorPos([ref]$p) | Out-Null
"pos=$($p.X),$($p.Y)"
