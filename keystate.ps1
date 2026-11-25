Add-Type @"
using System;
using System.Runtime.InteropServices;
public class KS {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[KS]::SetProcessDPIAware() | Out-Null
"LBUTTON=0x{0:X4}" -f [KS]::GetAsyncKeyState(0x01)
"RBUTTON=0x{0:X4}" -f [KS]::GetAsyncKeyState(0x02)
"MBUTTON=0x{0:X4}" -f [KS]::GetAsyncKeyState(0x04)
"SHIFT=0x{0:X4}" -f [KS]::GetAsyncKeyState(0x10)
"CTRL=0x{0:X4}" -f [KS]::GetAsyncKeyState(0x11)
