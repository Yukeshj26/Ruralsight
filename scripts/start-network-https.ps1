<#
.SYNOPSIS
  Start RURAL-SIGHT 2.0 bound to loopback with pairing auth ENABLED (for private HTTPS proxy).
  Does NOT alter Windows Firewall or certificate stores.
#>
[CmdletBinding()]
param(
    [int]$Port = 8010
)

. (Join-Path $PSScriptRoot '_common.ps1')
$env:RURAL_SIGHT_REQUIRE_AUTH = '1'
$env:RURAL_SIGHT_HOST = '127.0.0.1'
$env:RURAL_SIGHT_PORT = "$Port"

Write-Step 'Authenticated network pilot mode (loopback behind HTTPS proxy)'
Write-Host '  1. Trust mkcert root CA on laptop + Android phone (no cert warnings).'
Write-Host '  2. Copy deploy\Caddyfile.example -> deploy\Caddyfile and run: caddy run --config deploy\Caddyfile'
Write-Host "  3. Issue a single-use pairing code on this laptop console:"
Write-Host "     Invoke-RestMethod -Method Post http://127.0.0.1:$Port/api/v1/auth/pairing-codes -ContentType 'application/json' -Body '{\"project_id\":\"<FIELD_PROJECT_ID>\",\"role\":\"field_officer\",\"ttl_minutes\":10}'"

& (Join-Path $PSScriptRoot 'start.ps1') -Port $Port
