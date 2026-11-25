param([string]$out = "shot.png")
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CapApi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool GetCursorInfo(ref CURSORINFO ci);
  [DllImport("user32.dll")] public static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr hIcon, int w, int h, uint step, IntPtr brush, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct CURSORINFO { public int cbSize; public int flags; public IntPtr hCursor; public POINT ptScreenPos; }
}
"@
[CapApi]::SetProcessDPIAware() | Out-Null
$bmp = New-Object System.Drawing.Bitmap 3840, 2160
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(0, 0, 0, 0, $bmp.Size)
$ci = New-Object CapApi+CURSORINFO
$ci.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($ci)
[CapApi]::GetCursorInfo([ref]$ci) | Out-Null
if ($ci.flags -eq 1) {
  $hdc = $g.GetHdc()
  [CapApi]::DrawIconEx($hdc, $ci.ptScreenPos.X, $ci.ptScreenPos.Y, $ci.hCursor, 0, 0, 0, [IntPtr]::Zero, 3) | Out-Null
  $g.ReleaseHdc($hdc)
}
# 红色圆点标记鼠标位置（半径20px，8个方位），便于截图辨别
$cx = $ci.ptScreenPos.X; $cy = $ci.ptScreenPos.Y
foreach ($a in 0,45,90,135,180,225,270,315) {
  $rad = $a * [Math]::PI / 180
  $px = [int]($cx + 20 * [Math]::Cos($rad)) - 3
  $py = [int]($cy + 20 * [Math]::Sin($rad)) - 3
  $g.FillEllipse([System.Drawing.Brushes]::Red, $px, $py, 6, 6)
}
$g.Dispose()
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"cursor=$($ci.ptScreenPos.X),$($ci.ptScreenPos.Y) saved=$out"
