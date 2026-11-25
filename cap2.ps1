param([string]$out = "shot.png")
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Cap2Api {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
}
"@
[Cap2Api]::SetProcessDPIAware() | Out-Null
$pt = New-Object Cap2Api+POINT
[Cap2Api]::GetCursorPos([ref]$pt) | Out-Null

$bmp = New-Object System.Drawing.Bitmap 3840, 2160
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(0, 0, 0, 0, $bmp.Size)

$cx = [int]$pt.X
$cy = [int]$pt.Y
$col = [System.Drawing.Color]::FromArgb(255, 255, 0, 0)
$pen = New-Object -TypeName System.Drawing.Pen -ArgumentList @($col, [float]4)
$g.DrawEllipse($pen, [float]($cx - 22), [float]($cy - 22), [float]44, [float]44)
$g.DrawLine($pen, [float]($cx - 34), [float]$cy, [float]($cx - 8), [float]$cy)
$g.DrawLine($pen, [float]($cx + 8), [float]$cy, [float]($cx + 34), [float]$cy)
$g.DrawLine($pen, [float]$cx, [float]($cy - 34), [float]$cx, [float]($cy - 8))
$g.DrawLine($pen, [float]$cx, [float]($cy + 8), [float]$cx, [float]($cy + 34))
$pen.Dispose()
$g.Dispose()
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"cursor=$cx,$cy saved=$out"
