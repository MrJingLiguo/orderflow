# 桌面置顶小窗：用 Edge/Chrome 应用模式打开 /desktop.html，并把窗口置顶。
# 用法:  powershell -File scripts\desktop-mini.ps1 [-Url http://127.0.0.1:8787/desktop.html] [-Toggle]
param(
  [string]$Url = "http://127.0.0.1:8787/desktop.html",
  [switch]$Toggle
)

$ErrorActionPreference = "Stop"
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win32 {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@

$browser = @("msedge.exe", "chrome.exe") | Where-Object { Get-Command $_ -ErrorAction SilentlyContinue } | Select-Object -First 1
if (-not $browser) {
  Write-Host "未找到 Edge 或 Chrome，请先安装其一。"
  exit 1
}

Start-Process $browser -ArgumentList "--app=$Url", "--window-size=360,560"

# 等窗口出现（最多 10 秒），按窗口标题「待催办」匹配
$title = "待催办"
$hwnd = [IntPtr]::Zero
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 250
  $proc = Get-Process | Where-Object { $_.MainWindowTitle -like "*$title*" -and $_.ProcessName -match "msedge|chrome" } | Select-Object -First 1
  if ($proc -and $proc.MainWindowHandle -ne 0) { $hwnd = $proc.MainWindowHandle; break }
}

if ($hwnd -eq [IntPtr]::Zero) {
  Write-Host "已打开小窗，但未能自动置顶；可手动运行本脚本时加 -Toggle 重试。"
  exit 0
}

# HWND_TOPMOST = -1；再按 -Toggle 时在 TOPMOST / NOTOPMOST 间切换
$flag = if ($Toggle) { [IntPtr](-2) } else { [IntPtr](-1) }
[Win32]::SetWindowPos($hwnd, $flag, 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0040) | Out-Null

if ($Toggle) {
  Write-Host "小窗已取消置顶。"
} else {
  Write-Host "小窗已置顶。再次运行 scripts\desktop-mini.ps1 -Toggle 可取消置顶。"
}
