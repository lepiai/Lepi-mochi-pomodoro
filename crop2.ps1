param([string]$src, [int]$x, [int]$y, [int]$w, [int]$h, [string]$out)
Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::FromFile((Resolve-Path $src))
$rect = New-Object System.Drawing.Rectangle($x, $y, $w, $h)
$crop = $bmp.Clone($rect, $bmp.PixelFormat)
$crop.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$crop.Dispose(); $bmp.Dispose()
"saved $out (${w}x${h} from $src @ $x,$y)"
