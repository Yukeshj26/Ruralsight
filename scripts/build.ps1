<#
.SYNOPSIS
  Build frontend production assets (TypeScript check + Vite bundle + versioned sw-manifest.json).
#>
[CmdletBinding()]
param()

. (Join-Path $PSScriptRoot '_common.ps1')
$npm = Get-NpmPath
Write-Step 'Typechecking and building production web app'
Push-Location $WebDir
try {
    Invoke-Checked -FilePath $npm -ArgumentList @('run', 'build') -Description 'Production build'
} finally {
    Pop-Location
}
Write-Host 'Build complete: web/dist/sw-manifest.json generated.' -ForegroundColor Green
