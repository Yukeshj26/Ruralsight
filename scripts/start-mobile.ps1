<#
.SYNOPSIS
  Start RURAL-SIGHT 2.0 and configure Android USB adb reverse forwarding on port 8010.
#>
[CmdletBinding()]
param(
    [int]$Port = 8010
)

. (Join-Path $PSScriptRoot '_common.ps1')

$adb = Get-Command adb -ErrorAction SilentlyContinue
if (-not $adb) {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'),
        'C:\platform-tools\adb.exe'
    )
    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath $c) { $adb = Get-Item $c; break }
    }
}

if ($adb) {
    Write-Step 'Checking connected Android devices'
    $adbPath = if ($adb.Source) { $adb.Source } else { $adb.FullName }
    $devs = & $adbPath devices
    $devs | ForEach-Object { Write-Host "  $_" }
    if ($devs -match '\tdevice$') {
        & $adbPath reverse "tcp:$Port" "tcp:$Port"
        Write-Host "USB port forwarding ready: open http://127.0.0.1:$Port in Android Chrome." -ForegroundColor Green
    } else {
        Write-Host 'No authorized Android device detected. Enable USB Debugging and accept the prompt, then rerun.' -ForegroundColor Yellow
    }
} else {
    Write-Host 'adb not found in PATH or standard Android SDK locations. Install Android platform-tools for USB forwarding.' -ForegroundColor Yellow
}

& (Join-Path $PSScriptRoot 'start.ps1') -Port $Port
