<#
.SYNOPSIS
  Build a clean reviewer ZIP excluding runtime/, node_modules/, .venv/, caches, secrets and raw media.
.EXAMPLE
  .\scripts\package.ps1
#>
[CmdletBinding()]
param(
    [string]$OutZip = ''
)

. (Join-Path $PSScriptRoot '_common.ps1')

if (-not $OutZip) {
    $exportsDir = Join-Path $Root 'runtime\exports'
    New-Item -ItemType Directory -Force -Path $exportsDir | Out-Null
    $OutZip = Join-Path $exportsDir 'rural-sight-2.0-release.zip'
}

$stageDir = Join-Path ([System.IO.Path]::GetTempPath()) ("rs2-pkg-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

try {
    Write-Step "Staging clean release copy into $stageDir"
    $excludeDirs = @('.venv', 'node_modules', 'runtime', '__pycache__', '.pytest_cache', '.git', 'dist', '.venv-vision')
    $excludeFiles = @('.env', '*.pyc', '*.pyo', '*.log', '*.sqlite', '*.db')

    # Use robocopy on Windows for fast clean staging without excluded dirs/files.
    $rcArgs = @(
        $Root, $stageDir, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NC', '/NS',
        '/XD'
    ) + $excludeDirs + @('/XF') + $excludeFiles
    & robocopy @rcArgs | Out-Null
    if ($LASTEXITCODE -ge 8) {
        throw "robocopy failed with exit code $LASTEXITCODE."
    }

    if (Test-Path -LiteralPath $OutZip) { Remove-Item -LiteralPath $OutZip -Force }
    Write-Step "Compressing archive to $OutZip"
    $ProgressPreference = 'SilentlyContinue'
    Compress-Archive -Path (Join-Path $stageDir '*') -DestinationPath $OutZip -CompressionLevel Optimal
    Write-Host "Packaged release ZIP: $OutZip" -ForegroundColor Green
} finally {
    if (Test-Path -LiteralPath $stageDir) {
        Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
