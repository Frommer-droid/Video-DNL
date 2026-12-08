[CmdletBinding()]
param(
    [string]$Version = "",
    [string]$OutputDir = "",
    [string]$CacheDir = "",
    [string]$ISCC = "",
    [switch]$SkipPayload
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Version) {
    $Version = (Get-Content -LiteralPath (Join-Path $root "VERSION") -Raw).Trim()
}
if (-not $OutputDir) {
    $OutputDir = Join-Path $root "dist"
}
$output = [System.IO.Path]::GetFullPath($OutputDir)
New-Item -ItemType Directory -Force -Path $output | Out-Null

$payload = Join-Path $PSScriptRoot "payload"
if (-not $SkipPayload) {
    $payloadArgs = @{ OutputDir = $payload; Force = $true }
    if ($CacheDir) {
        $payloadArgs.CacheDir = $CacheDir
    }
    & (Join-Path $PSScriptRoot "build_payload.ps1") @payloadArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Payload build failed"
    }
}

$isccCandidates = @()
if ($ISCC) { $isccCandidates += $ISCC }
if ($env:INNO_SETUP_ISCC) { $isccCandidates += $env:INNO_SETUP_ISCC }
$isccCandidates += @(
    (Join-Path ${env:ProgramFiles(x86)} "Inno Setup 6\ISCC.exe"),
    (Join-Path $env:ProgramFiles "Inno Setup 6\ISCC.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 6\ISCC.exe")
)
$iscc = $isccCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (-not $iscc) {
    throw "ISCC.exe not found. Install Inno Setup 6 or set the path in Build_Tools/build_installer.ps1"
}

$iss = Join-Path $PSScriptRoot "installer\Video-DNL.iss"
Write-Host "Building Video-DNL $Version installer..." -ForegroundColor Cyan
& $iscc "/DMyAppVersion=$Version" "/DOutputDir=$output" $iss
if ($LASTEXITCODE -ne 0) {
    throw "Inno Setup compilation failed"
}

$installer = Join-Path $output "Video-DNL-Setup-$Version.exe"
if (-not (Test-Path -LiteralPath $installer)) {
    throw "Installer was not created: $installer"
}
$hash = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash
$size = (Get-Item -LiteralPath $installer).Length
Write-Host ""
Write-Host "Installer: $installer" -ForegroundColor Green
Write-Host ("Size: {0:N1} MB" -f ($size / 1MB))
Write-Host "SHA-256: $hash"
