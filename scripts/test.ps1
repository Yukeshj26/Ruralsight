<#
.SYNOPSIS
  Run every foundation check: backend tests, frontend tests, TypeScript check, production build.
.DESCRIPTION
  All checks run even if one fails; a summary is printed and the exit code is 1 on any failure.
#>
[CmdletBinding()]
param()

. (Join-Path $PSScriptRoot '_common.ps1')
Assert-Venv
$npm = Get-NpmPath

$results = New-Object System.Collections.Generic.List[object]

function Invoke-Check([string]$Name, [string]$Directory, [string]$FilePath, [string[]]$ArgumentList) {
    Write-Step $Name
    Push-Location $Directory
    try {
        & $FilePath @ArgumentList
        $code = $LASTEXITCODE
    } catch {
        Write-Host $_ -ForegroundColor Red
        $code = 1
    } finally {
        Pop-Location
    }
    $status = 'PASS'
    if ($code -ne 0) { $status = 'FAIL' }
    $results.Add([pscustomobject]@{ Check = $Name; Result = $status; ExitCode = $code })
}

Invoke-Check 'Backend tests (pytest)' $BackendDir $VenvPython @('-m', 'pytest', '-q')
Invoke-Check 'Frontend tests (vitest)' $WebDir $npm @('test')
Invoke-Check 'TypeScript check (tsc --noEmit)' $WebDir $npm @('run', 'typecheck')
Invoke-Check 'Production build (vite build)' $WebDir $npm @('run', 'build')

Write-Step 'Summary'
foreach ($r in $results) {
    $color = 'Green'
    if ($r.Result -ne 'PASS') { $color = 'Red' }
    Write-Host ('  {0,-4}  {1}  (exit {2})' -f $r.Result, $r.Check, $r.ExitCode) -ForegroundColor $color
}
if (@($results | Where-Object { $_.Result -ne 'PASS' }).Count -gt 0) {
    Write-Host 'One or more checks FAILED.' -ForegroundColor Red
    exit 1
}
Write-Host 'All checks passed.' -ForegroundColor Green
