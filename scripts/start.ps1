<#
.SYNOPSIS
  Start the compiled app (API + built web UI) at http://127.0.0.1:8000 (or RURAL_SIGHT_PORT).
.DESCRIPTION
  Requires .\scripts\setup.ps1 to have been run once. Works without internet.
  Use -Build to rebuild web/dist first. Stop with Ctrl+C.
#>
[CmdletBinding()]
param(
    [switch]$Build
)

. (Join-Path $PSScriptRoot '_common.ps1')
Assert-Venv

if ($Build) {
    $npm = Get-NpmPath
    Write-Step 'Building the web app'
    Push-Location $WebDir
    try {
        Invoke-Checked -FilePath $npm -ArgumentList @('run', 'build') -Description 'Web build'
    } finally {
        Pop-Location
    }
}

if (-not (Test-Path -LiteralPath (Join-Path $WebDir 'dist\index.html'))) {
    throw 'web/dist is missing. Run .\scripts\setup.ps1 (or .\scripts\start.ps1 -Build) first.'
}

$port = Get-ApiPort
Write-Step "Starting RURAL-SIGHT 2.0 at http://127.0.0.1:$port  (Ctrl+C to stop)"
Push-Location $BackendDir
try {
    Invoke-Checked -FilePath $VenvPython -ArgumentList @('-m', 'app.main') -Description 'Server'
} finally {
    Pop-Location
}
