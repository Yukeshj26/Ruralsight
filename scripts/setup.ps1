<#
.SYNOPSIS
  One-time setup: create .venv, install locked dependencies, apply migrations, build the web app.
.EXAMPLE
  .\scripts\setup.ps1
#>
[CmdletBinding()]
param()

. (Join-Path $PSScriptRoot '_common.ps1')

Write-Step "RURAL-SIGHT 2.0 setup in $Root"

Write-Step 'Checking Python 3.12'
$python = Find-Python312
Write-Host "Using: $($python[0]) $($python[1] -join ' ')"

Write-Step 'Checking Node.js / npm'
$npm = Get-NpmPath
$nodeVersion = (& node --version).Trim()
Write-Host "Node $nodeVersion, npm $((& $npm --version).Trim())"
if ($nodeVersion -notmatch '^v(\d+)\.(\d+)') { throw "Could not read the Node.js version ($nodeVersion)." }
if ([int]$Matches[1] -lt 22) { throw "Node.js 22 LTS or newer is required; found $nodeVersion." }

if (-not (Test-Path -LiteralPath $VenvPython)) {
    Write-Step 'Creating virtual environment (.venv)'
    $pyExe = $python[0]
    $pyArgs = [string[]]$python[1] + @('-m', 'venv', $VenvDir)
    Invoke-Checked -FilePath $pyExe -ArgumentList $pyArgs -Description 'Creating .venv'
} else {
    Write-Step 'Virtual environment already exists (.venv)'
}

Write-Step 'Installing Python dependencies (backend/requirements.txt)'
Invoke-Checked -FilePath $VenvPython -ArgumentList @('-m', 'pip', 'install', '--disable-pip-version-check', '-r', (Join-Path $BackendDir 'requirements.txt')) -Description 'pip install'

Write-Step 'Installing web dependencies (npm ci)'
Push-Location $WebDir
try {
    Invoke-Checked -FilePath $npm -ArgumentList @('ci', '--no-audit', '--no-fund') -Description 'npm ci'
} finally {
    Pop-Location
}

Write-Step 'Applying database migrations (alembic upgrade head)'
Push-Location $BackendDir
try {
    Invoke-Checked -FilePath $VenvPython -ArgumentList @('-m', 'alembic', 'upgrade', 'head') -Description 'Database migration'
} finally {
    Pop-Location
}

Write-Step 'Building the web app (web/dist)'
Push-Location $WebDir
try {
    Invoke-Checked -FilePath $npm -ArgumentList @('run', 'build') -Description 'Web build'
} finally {
    Pop-Location
}

Write-Step 'Setup complete'
Write-Host 'Start the app:   .\scripts\start.ps1   then open http://127.0.0.1:8000'
Write-Host 'Run all checks:  .\scripts\test.ps1'
