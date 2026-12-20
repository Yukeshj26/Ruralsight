# Shared helpers for the RURAL-SIGHT PowerShell scripts. Dot-sourced; not run directly.
# Compatible with Windows PowerShell 5.1 and PowerShell 7+. Changes no system-wide settings.

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$script:Root = Split-Path -Parent $PSScriptRoot
$script:IsWin = ($env:OS -eq 'Windows_NT')
$script:BackendDir = Join-Path $script:Root 'backend'
$script:WebDir = Join-Path $script:Root 'web'
$script:VenvDir = Join-Path $script:Root '.venv'
if ($script:IsWin) {
    $script:VenvPython = Join-Path $script:VenvDir 'Scripts\python.exe'
} else {
    $script:VenvPython = Join-Path $script:VenvDir 'bin/python'
}

function Write-Step([string]$Message) {
    Write-Host ''
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$ArgumentList = @(),
        [Parameter(Mandatory = $true)][string]$Description
    )
    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) {
        throw "$Description failed (exit code $LASTEXITCODE)."
    }
}

function Assert-Venv {
    if (-not (Test-Path -LiteralPath $script:VenvPython)) {
        throw "Project virtual environment not found at '$script:VenvDir'. Run .\scripts\setup.ps1 first."
    }
}

function Get-NpmPath {
    foreach ($name in @('npm.cmd', 'npm')) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue
        if ($cmd) { return $cmd.Source }
    }
    throw 'npm was not found. Install Node.js 22 LTS or newer from https://nodejs.org and reopen PowerShell.'
}

function Get-ApiPort {
    if ($env:RURAL_SIGHT_PORT) { return [int]$env:RURAL_SIGHT_PORT }
    $envFile = Join-Path $script:Root '.env'
    if (Test-Path -LiteralPath $envFile) {
        foreach ($line in Get-Content -LiteralPath $envFile) {
            if ($line -match '^\s*RURAL_SIGHT_PORT\s*=\s*"?(\d+)"?\s*$') { return [int]$Matches[1] }
        }
    }
    return 8000
}

function Find-Python312 {
    # Prefer Python 3.12, then accept 3.13 or 3.14 when 3.12 is not installed.
    $candidates = @()
    if ($script:IsWin) {
        $candidates += , @('py', @('-3.12'))
        $candidates += , @('py', @('-3.13'))
        $candidates += , @('py', @('-3.14'))
        $candidates += , @('python', @())
    } else {
        $candidates += , @('python3.12', @())
        $candidates += , @('python3', @())
    }
    foreach ($candidate in $candidates) {
        $exe = $candidate[0]
        $extra = [string[]]$candidate[1]
        if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { continue }
        try {
            $version = & $exe @extra -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>$null
        } catch {
            continue
        }
        if ($LASTEXITCODE -eq 0) {
            $v = "$version".Trim()
            if ($v -in @('3.12', '3.13', '3.14')) {
                return , @($exe, $extra)
            }
        }
    }
    throw 'Python 3.12 (or 3.13/3.14) was not found. Install Python 3.12+ from https://www.python.org and reopen PowerShell.'
}
