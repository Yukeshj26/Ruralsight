<#
.SYNOPSIS
  Development mode: FastAPI with auto-reload on http://127.0.0.1:8000 and the Vite dev server
  on http://127.0.0.1:5173 (open this one; it proxies /api to FastAPI).
.DESCRIPTION
  Press Ctrl+C once to stop Vite; the script then stops the API process it started.
  If a window is closed abruptly, free the ports with:
    Get-NetTCPConnection -LocalPort 8000,5173 | Select-Object OwningProcess
    Stop-Process -Id <OwningProcess>
#>
[CmdletBinding()]
param(
    [int]$ApiPort = 0
)

. (Join-Path $PSScriptRoot '_common.ps1')
Assert-Venv
$npm = Get-NpmPath
if ($ApiPort -le 0) { $ApiPort = Get-ApiPort }

if (-not (Test-Path -LiteralPath (Join-Path $WebDir 'node_modules'))) {
    throw 'web/node_modules is missing. Run .\scripts\setup.ps1 first.'
}

Write-Step "Starting API on http://127.0.0.1:$ApiPort (auto-reload)"
$apiArgs = @('-m', 'uvicorn', 'app.main:create_app', '--factory', '--reload',
    '--host', '127.0.0.1', '--port', "$ApiPort")
$api = Start-Process -FilePath $VenvPython -ArgumentList $apiArgs -WorkingDirectory $BackendDir -PassThru -NoNewWindow

$previousApiUrl = $env:RURAL_SIGHT_API_URL
$env:RURAL_SIGHT_API_URL = "http://127.0.0.1:$ApiPort"
try {
    Write-Step 'Starting Vite dev server on http://127.0.0.1:5173  (Ctrl+C to stop both)'
    Push-Location $WebDir
    & $npm run dev
} finally {
    Pop-Location
    $env:RURAL_SIGHT_API_URL = $previousApiUrl
    Write-Step 'Stopping API'
    if ($api -and -not $api.HasExited) {
        if ($IsWin) {
            & taskkill.exe /PID $api.Id /T /F | Out-Null
        } else {
            & kill -TERM $api.Id
            if (-not $api.WaitForExit(10000)) { Stop-Process -Id $api.Id -Force }
        }
    }
    Write-Host 'Stopped.'
}
