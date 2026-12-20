<#
.SYNOPSIS
  Create the optional isolated Python 3.12 CPU vision venv (.venv-vision).
  Does NOT auto-download YOLO weights. Review AGPL-3.0 / MIT licences first.
#>
[CmdletBinding()]
param()

. (Join-Path $PSScriptRoot '_common.ps1')
$vpDir = Join-Path $Root '.venv-vision'
$vpPy = Join-Path $vpDir 'Scripts\python.exe'
if (-not (Test-Path -LiteralPath $vpPy)) {
    Write-Step 'Creating .venv-vision with Python 3.12'
    & py -3.12 -m venv $vpDir
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 is required to create .venv-vision.' }
}
Write-Step 'Installing optional CPU vision packages'
Invoke-Checked -FilePath $vpPy -ArgumentList @('-m', 'pip', 'install', '-r', (Join-Path $BackendDir 'requirements-vision.txt')) -Description 'Vision pip install'
Write-Host 'Optional vision venv ready. Verify models/yolo11n.pt SHA-256 in models/manifest.json manually.' -ForegroundColor Green
