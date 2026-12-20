<#
.SYNOPSIS
  Create a timestamped backup of a RURAL-SIGHT runtime directory.
  Stop the server first so SQLite WAL/DB files are consistent.
#>
[CmdletBinding()]
param(
    [string]$Source = '',
    [string]$DestinationRoot = ''
)

. (Join-Path $PSScriptRoot '_common.ps1')
if (-not $Source) {
    $pilot = Join-Path $Root 'runtime\android-pilot'
    $Source = if (Test-Path $pilot) { $pilot } else { Join-Path $Root 'runtime' }
}
if (-not (Test-Path $Source)) { throw "Source runtime directory not found: $Source" }
if (-not $DestinationRoot) { $DestinationRoot = Join-Path (Split-Path -Parent $Root) 'rural-sight-backups' }
New-Item -ItemType Directory -Force -Path $DestinationRoot | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dest = Join-Path $DestinationRoot "rs2-backup-$stamp"
Write-Step "Backing up $Source -> $dest"
Copy-Item -Recurse -Path $Source -Destination $dest
Write-Host "Backup complete: $dest" -ForegroundColor Green
