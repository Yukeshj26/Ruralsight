<#
.SYNOPSIS
  Restore a RURAL-SIGHT runtime backup after explicit confirmation.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$BackupPath,
    [string]$Target = ''
)

. (Join-Path $PSScriptRoot '_common.ps1')
if (-not (Test-Path $BackupPath)) { throw "Backup not found: $BackupPath" }
if (-not $Target) { $Target = Join-Path $Root 'runtime\android-pilot' }
$confirm = Read-Host "Stop the server first! Type RESTORE to replace '$Target' with '$BackupPath'"
if ($confirm -ne 'RESTORE') { throw 'Restore cancelled.' }
if (Test-Path $Target) { Remove-Item -Recurse -Force $Target }
Copy-Item -Recurse -Path $BackupPath -Destination $Target
Write-Host "Restored $Target from $BackupPath" -ForegroundColor Green
