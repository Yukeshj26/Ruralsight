<#
.SYNOPSIS
  Launch RURAL-SIGHT 2.0 on http://127.0.0.1:8000 (or configured RURAL_SIGHT_PORT).
  Builds web/dist if missing. Seeds the synthetic DEMO workspace automatically on first run.
.EXAMPLE
  .\scripts\demo.ps1
#>
[CmdletBinding()]
param(
    [switch]$Build
)

. (Join-Path $PSScriptRoot '_common.ps1')
Assert-Venv

$distIndex = Join-Path $WebDir 'dist\index.html'
if ($Build -or -not (Test-Path -LiteralPath $distIndex)) {
    Write-Step 'Building web interface (web/dist)'
    $npm = Get-NpmPath
    Push-Location $WebDir
    try {
        Invoke-Checked -FilePath $npm -ArgumentList @('run', 'build') -Description 'Web build'
    } finally {
        Pop-Location
    }
}

$env:RURAL_SIGHT_ENABLE_DEMO_SEED = '1'
$env:RURAL_SIGHT_ENABLE_DEMO_CHECKS = '1'
$port = Get-ApiPort
Write-Step "Starting RURAL-SIGHT 2.0 at http://127.0.0.1:$port"
Write-Host 'Loopback only. Press Ctrl+C to stop.'
Write-Host 'DEMO mode uses synthetic example data only.'
Push-Location $BackendDir
try {
    Invoke-Checked -FilePath $VenvPython -ArgumentList @('-m', 'app.main') -Description 'RURAL-SIGHT server'
} finally {
    Pop-Location
}
