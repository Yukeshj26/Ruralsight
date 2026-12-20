<#
.SYNOPSIS
  Start (or reuse) RURAL-SIGHT 2.0 on loopback and configure Android USB adb reverse forwarding.
  Compatible with Windows PowerShell 5.1 and PowerShell 7+ under Set-StrictMode -Version 3.0.
  Does NOT modify system PATH or terminate unrelated processes.
#>
[CmdletBinding()]
param(
    [int]$Port = 8010
)

. (Join-Path $PSScriptRoot '_common.ps1')

function Find-AdbPath {
    # 1. PATH lookup (adb.exe then adb) with strict-mode-safe property check
    foreach ($name in @('adb.exe', 'adb')) {
        $cmd = Get-Command -Name $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($null -ne $cmd) {
            $srcProp = $cmd.PSObject.Properties['Source']
            if ($null -ne $srcProp -and -not [string]::IsNullOrWhiteSpace([string]$srcProp.Value)) {
                $candidate = [string]$srcProp.Value
                if (Test-Path -LiteralPath $candidate -PathType Leaf) {
                    return $candidate
                }
            }
        }
    }

    # 2. SDK environment variables and standard Windows install locations
    $sdkRoots = New-Object System.Collections.Generic.List[string]
    foreach ($varName in @('ANDROID_SDK_ROOT', 'ANDROID_HOME')) {
        $val = [Environment]::GetEnvironmentVariable($varName)
        if (-not [string]::IsNullOrWhiteSpace($val)) {
            $sdkRoots.Add($val)
        }
    }
    $localAppData = [Environment]::GetEnvironmentVariable('LOCALAPPDATA')
    if (-not [string]::IsNullOrWhiteSpace($localAppData)) {
        $sdkRoots.Add((Join-Path $localAppData 'Android\Sdk'))
    }

    $candidates = New-Object System.Collections.Generic.List[string]
    foreach ($sdk in $sdkRoots) {
        $candidates.Add((Join-Path $sdk 'platform-tools\adb.exe'))
    }
    $candidates.Add('C:\platform-tools\adb.exe')

    foreach ($candidate in $candidates) {
        if (-not [string]::IsNullOrWhiteSpace($candidate) -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return $candidate
        }
    }

    return $null
}

function Invoke-Adb {
    param([string[]]$AdbArgs)
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = @(& $adbPath @AdbArgs 2>&1 | ForEach-Object { "$_" })
        return [PSCustomObject]@{
            ExitCode = $LASTEXITCODE
            Output   = $output
        }
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

$adbPath = Find-AdbPath
if ($null -ne $adbPath) {
    Write-Host "Using ADB: $adbPath" -ForegroundColor DarkGray
    Write-Step 'Checking connected Android devices'
    $devResult = Invoke-Adb -AdbArgs @('devices')
    $deviceLines = @($devResult.Output | Where-Object { $_ -and $_.Trim() -ne '' })
    foreach ($line in $deviceLines) {
        Write-Host "  $line"
    }

    $authorized = New-Object System.Collections.Generic.List[string]
    $unauthorized = New-Object System.Collections.Generic.List[string]
    $offline = New-Object System.Collections.Generic.List[string]

    foreach ($line in $deviceLines) {
        $text = $line.Trim()
        if ($text -match '^(\S+)\s+device$') {
            $authorized.Add($Matches[1])
        } elseif ($text -match '^(\S+)\s+unauthorized$') {
            $unauthorized.Add($Matches[1])
        } elseif ($text -match '^(\S+)\s+offline$') {
            $offline.Add($Matches[1])
        }
    }

    if ($unauthorized.Count -gt 0) {
        Write-Host ("Unauthorized device(s): {0}. Unlock the phone and tap 'Allow USB debugging'." -f ($unauthorized -join ', ')) -ForegroundColor Yellow
    }
    if ($offline.Count -gt 0) {
        Write-Host ("Offline device(s): {0}. Reconnect the USB cable or restart adb ('adb kill-server')." -f ($offline -join ', ')) -ForegroundColor Yellow
    }

    if ($authorized.Count -ge 1) {
        if ($authorized.Count -gt 1) {
            Write-Host ("Multiple authorized devices detected ({0}). Forwarding port {1} on the first device; disconnect others if unexpected." -f ($authorized -join ', '), $Port) -ForegroundColor Yellow
        }
        $serial = $authorized[0]
        $revResult = Invoke-Adb -AdbArgs @('-s', $serial, 'reverse', "tcp:$Port", "tcp:$Port")
        if ($revResult.ExitCode -eq 0) {
            Write-Host "USB port forwarding ready on $serial : open http://127.0.0.1:$Port in Android Chrome." -ForegroundColor Green
            $revList = Invoke-Adb -AdbArgs @('-s', $serial, 'reverse', '--list')
            foreach ($rl in $revList.Output) {
                if ($rl.Trim() -ne '') { Write-Host "  reverse: $rl" -ForegroundColor DarkGray }
            }
        } else {
            Write-Host "ADB reverse forwarding failed on $serial : $($revResult.Output -join ' ')" -ForegroundColor Red
        }
    } elseif ($unauthorized.Count -eq 0 -and $offline.Count -eq 0) {
        Write-Host 'No authorized Android device detected. Connect via USB, enable USB Debugging, accept the prompt, then rerun.' -ForegroundColor Yellow
    }
} else {
    Write-Host 'adb.exe not found in PATH, ANDROID_SDK_ROOT, ANDROID_HOME, or %LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe.' -ForegroundColor Yellow
    Write-Host 'Install Android SDK platform-tools to enable USB port forwarding.' -ForegroundColor Yellow
}

& (Join-Path $PSScriptRoot 'start.ps1') -Port $Port
