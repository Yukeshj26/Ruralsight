<#
.SYNOPSIS
  Start RURAL-SIGHT 2.0 safely on loopback (default port 8010 or RURAL_SIGHT_PORT).
  Reuses an already healthy RURAL-SIGHT instance instead of failing with WinError 10048.
  Never terminates unrelated processes.
#>
[CmdletBinding()]
param(
    [switch]$Build,
    [int]$Port = 0
)

. (Join-Path $PSScriptRoot '_common.ps1')
Assert-Venv

if ($Port -le 0) {
    if ($env:RURAL_SIGHT_PORT) { $Port = [int]$env:RURAL_SIGHT_PORT }
    elseif (Test-Path -LiteralPath (Join-Path $Root 'runtime\android-pilot')) { $Port = 8010 }
    else { $Port = Get-ApiPort }
}
$env:RURAL_SIGHT_HOST = '127.0.0.1'
$env:RURAL_SIGHT_PORT = "$Port"

$defaultVisionPy = Join-Path $Root '.venv-vision\Scripts\python.exe'
if (-not $env:RURAL_SIGHT_VISION_PYTHON -and (Test-Path -LiteralPath $defaultVisionPy)) {
    $env:RURAL_SIGHT_VISION_PYTHON = $defaultVisionPy
}
$pilotRt = Join-Path $Root 'runtime\android-pilot'
if (-not $env:RURAL_SIGHT_RUNTIME_DIR -and (Test-Path -LiteralPath $pilotRt)) {
    $env:RURAL_SIGHT_RUNTIME_DIR = $pilotRt
}

if ($Build -or -not (Test-Path -LiteralPath (Join-Path $WebDir 'dist\index.html'))) {
    $npm = Get-NpmPath
    Write-Step 'Building the production web app'
    Push-Location $WebDir
    try {
        Invoke-Checked -FilePath $npm -ArgumentList @('run', 'build') -Description 'Web build'
    } finally {
        Pop-Location
    }
}

# Check port occupancy safely before launching (avoids WinError 10048)
$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
    $ProgressPreference = 'SilentlyContinue'
    try {
        $h = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/v1/health" -TimeoutSec 2
        if ($h.status -eq 'ok') {
            $caps = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/v1/capabilities" -TimeoutSec 5
            Write-Host "RURAL-SIGHT 2.0 is already healthy on http://127.0.0.1:$Port (PID $($listener.OwningProcess)). Reusing existing instance." -ForegroundColor Green
            Write-Host "  Detector ready: $($caps.resources.detector_ready)  ($($caps.resources.detector_status))"
            exit 0
        }
    } catch {
        $proc = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
        $pname = if ($proc) { $proc.ProcessName } else { 'unknown' }
        throw "Port $Port is occupied by PID $($listener.OwningProcess) ($pname) which did not answer /api/v1/health. Stop it manually or pass -Port <free_port>."
    }
}

Write-Step "Starting RURAL-SIGHT 2.0 at http://127.0.0.1:$Port  (Ctrl+C to stop)"
Write-Host "  Runtime dir:   $($env:RURAL_SIGHT_RUNTIME_DIR)"
Write-Host "  Vision Python: $($env:RURAL_SIGHT_VISION_PYTHON)"
Push-Location $BackendDir
try {
    Invoke-Checked -FilePath $VenvPython -ArgumentList @('-m', 'app.main') -Description 'Server'
} finally {
    Pop-Location
}
