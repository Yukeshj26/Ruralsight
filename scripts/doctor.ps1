<#
.SYNOPSIS
  Read-only health and environment diagnostics for RURAL-SIGHT 2.0.
#>
[CmdletBinding()]
param(
    [int]$Port = 8010
)

. (Join-Path $PSScriptRoot '_common.ps1')

Write-Step 'Environment check'
Write-Host "  Repo root:       $Root"
Write-Host "  Core venv:       $(Test-Path $VenvPython)  ($VenvPython)"
if (Test-Path $VenvPython) { Write-Host "  Core Python:     $(& $VenvPython --version)" }

$vp = Join-Path $Root '.venv-vision\Scripts\python.exe'
Write-Host "  Vision venv:     $(Test-Path $vp)  ($vp)"
if (Test-Path $vp) {
    try {
        $vinfo = & $vp -c "import importlib.util as u, sys; mods={k:bool(u.find_spec(k)) for k in ('torch','torchvision','cv2','av','lap','ultralytics')}; print(sys.version.split()[0], mods)"
        Write-Host "  Vision check:    $vinfo"
    } catch {
        Write-Host "  Vision check:    FAILED ($_)" -ForegroundColor Red
    }
}

$modelPath = Join-Path $Root 'models\yolo11n.pt'
$manifestPath = Join-Path $Root 'models\manifest.json'
if ((Test-Path $modelPath) -and (Test-Path $manifestPath)) {
    $actual = (Get-FileHash -Algorithm SHA256 $modelPath).Hash.ToLower()
    $expected = (Get-Content $manifestPath -Raw | ConvertFrom-Json).sha256.ToLower()
    $match = if ($actual -eq $expected) { 'MATCH' } else { 'MISMATCH' }
    Write-Host "  yolo11n.pt SHA:  $match ($actual)"
} else {
    Write-Host '  yolo11n.pt:      missing or manifest missing' -ForegroundColor Yellow
}

Write-Host "  web/dist built:  $(Test-Path (Join-Path $WebDir 'dist\index.html'))"
Write-Host "  sw-manifest:     $(Test-Path (Join-Path $WebDir 'dist\sw-manifest.json'))"
Write-Host "  Pilot DB:        $(Test-Path (Join-Path $Root 'runtime\android-pilot\db\rural_sight.db'))"

$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
    Write-Host "  Port ${Port}:       LISTENING (PID $($listener.OwningProcess))" -ForegroundColor Cyan
} else {
    Write-Host "  Port ${Port}:       free"
}
