[CmdletBinding()]
param(
    [string]$OutputDir = (Join-Path $PSScriptRoot "payload"),
    [string]$CacheDir = (Join-Path $env:LOCALAPPDATA "Video-DNL\build-cache"),
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$env:PYTHONDONTWRITEBYTECODE = "1"
$root = Split-Path -Parent $PSScriptRoot
$spec = Get-Content -LiteralPath (Join-Path $PSScriptRoot "payload.json") -Raw | ConvertFrom-Json
$payload = [System.IO.Path]::GetFullPath($OutputDir)

if ((Test-Path -LiteralPath $payload) -and $Force) {
    Remove-Item -LiteralPath $payload -Recurse -Force
}
if (Test-Path -LiteralPath $payload) {
    Remove-Item -LiteralPath $payload -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $payload | Out-Null
New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null

# --- embedded Python -------------------------------------------------------
$pythonDir = Join-Path $payload "helper\python"
$pythonZip = Join-Path $CacheDir "python-$($spec.python.version)-embed-amd64.zip"
if (-not (Test-Path -LiteralPath $pythonZip)) {
    Write-Host "Downloading Python $($spec.python.version) embeddable..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $spec.python.url -OutFile $pythonZip -UseBasicParsing
}
$actualHash = (Get-FileHash -LiteralPath $pythonZip -Algorithm SHA256).Hash
if ($actualHash -ne $spec.python.sha256) {
    throw "Python embeddable hash mismatch: $actualHash"
}

New-Item -ItemType Directory -Force -Path $pythonDir | Out-Null
Expand-Archive -LiteralPath $pythonZip -DestinationPath $pythonDir -Force
$pthFile = Get-ChildItem -LiteralPath $pythonDir -Filter "python*._pth" | Select-Object -First 1
if (-not $pthFile) {
    throw "python*._pth not found in the embeddable distribution"
}
$pthContent = @(
    "python$($spec.python.version.Replace('.', '').Substring(0, 3)).zip",
    ".",
    "Lib\site-packages",
    "import site"
) -join "`r`n"
[System.IO.File]::WriteAllText($pthFile.FullName, $pthContent + "`r`n", (New-Object System.Text.UTF8Encoding($false)))

$sitePackages = Join-Path $pythonDir "Lib\site-packages"
New-Item -ItemType Directory -Force -Path $sitePackages | Out-Null

$buildPython = (Get-Command python -ErrorAction Stop).Source
Write-Host "Installing payload packages with $buildPython..." -ForegroundColor Cyan
& $buildPython -m pip install --disable-pip-version-check --upgrade --target $sitePackages -r (Join-Path $root "helper\requirements.txt") pip
if ($LASTEXITCODE -ne 0) {
    throw "Failed to install Python packages into the payload"
}

# Strip build-time caches and console entry points that are not used at runtime.
Get-ChildItem -LiteralPath $pythonDir -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
Get-ChildItem -LiteralPath $pythonDir -Recurse -File -Filter "*.pyc" -ErrorAction SilentlyContinue | Remove-Item -Force
$siteBin = Join-Path $sitePackages "bin"
if (Test-Path -LiteralPath $siteBin) {
    Remove-Item -LiteralPath $siteBin -Recurse -Force
}

# --- ffmpeg and node -------------------------------------------------------
$binDir = Join-Path $payload "helper\bin"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null

function Resolve-RealPath([string]$path) {
    if (-not $path) { return "" }
    $item = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
    if (-not $item) { return "" }
    if ($item.LinkType -and $item.Target) {
        $target = $item.Target
        if (-not [System.IO.Path]::IsPathRooted($target)) {
            $target = Join-Path (Split-Path -Parent $item.FullName) $target
        }
        if (Test-Path -LiteralPath $target) { return [System.IO.Path]::GetFullPath($target) }
    }
    return $item.FullName
}

$ffmpegCommand = Get-Command ffmpeg -ErrorAction SilentlyContinue
$ffmpegSource = ""
if (Test-Path -LiteralPath $spec.ffmpeg.preferredPath) {
    $ffmpegSource = Resolve-RealPath $spec.ffmpeg.preferredPath
}
if (-not $ffmpegSource -and $ffmpegCommand) {
    $ffmpegSource = Resolve-RealPath $ffmpegCommand.Source
}
if (-not $ffmpegSource) {
    throw "ffmpeg.exe not found; install ffmpeg or update Build_Tools/payload.json"
}
Copy-Item -LiteralPath $ffmpegSource -Destination (Join-Path $binDir "ffmpeg.exe") -Force

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$nodeSource = ""
if (Test-Path -LiteralPath $spec.node.preferredPath) {
    $nodeSource = Resolve-RealPath $spec.node.preferredPath
}
if (-not $nodeSource -and $nodeCommand) {
    $nodeSource = Resolve-RealPath $nodeCommand.Source
}
if (-not $nodeSource) {
    throw "node.exe not found; install Node.js or update Build_Tools/payload.json"
}
Copy-Item -LiteralPath $nodeSource -Destination (Join-Path $binDir "node.exe") -Force

# --- extension, helper source and docs ------------------------------------
$extensionSource = Join-Path $root "extension"
Copy-Item -LiteralPath $extensionSource -Destination (Join-Path $payload "extension") -Recurse -Force

$helperSource = Join-Path $root "helper"
$helperTarget = Join-Path $payload "helper"
Copy-Item -LiteralPath (Join-Path $helperSource "native_host.py") -Destination $helperTarget -Force
Copy-Item -LiteralPath (Join-Path $helperSource "run-helper.cmd") -Destination $helperTarget -Force
Copy-Item -LiteralPath (Join-Path $helperSource "requirements.txt") -Destination $helperTarget -Force

foreach ($doc in @("README.md", "README.en.md", "BUILD.md", "RECOVERY.md", "RELEASE_NOTES.md", "LICENSE", "VERSION")) {
    $source = Join-Path $root $doc
    if (Test-Path -LiteralPath $source) {
        Copy-Item -LiteralPath $source -Destination $payload -Force
    }
}

Copy-Item -LiteralPath (Join-Path $PSScriptRoot "installer\register-host.ps1") -Destination $payload -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot "installer\open-browser.cmd") -Destination $payload -Force

# --- verification ----------------------------------------------------------
$embeddedPython = Join-Path $pythonDir "python.exe"
$packagesCheck = & $embeddedPython -c "import sys, pip, yt_dlp; print(sys.version.split()[0]); print(pip.__version__); print(yt_dlp.version.__version__)"
if ($LASTEXITCODE -ne 0) {
    throw "Embedded Python package check failed"
}
Write-Host "Embedded Python packages:" -ForegroundColor Green
$packagesCheck | ForEach-Object { Write-Host "  $_" }

$payloadInfo = [ordered]@{
    version = (Get-Content -LiteralPath (Join-Path $root "VERSION") -Raw).Trim()
    python = (& $embeddedPython -c "import sys; print(sys.version.split()[0])")
    pip = (& $embeddedPython -c "import pip; print(pip.__version__)")
    ytdlp = (& $embeddedPython -c "import yt_dlp; print(yt_dlp.version.__version__)")
    ffmpeg = (& (Join-Path $binDir "ffmpeg.exe") -version | Select-Object -First 1)
    node = (& (Join-Path $binDir "node.exe") --version)
    builtAt = (Get-Date).ToUniversalTime().ToString("o")
}
$payloadInfo | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $payload "payload-manifest.json") -Encoding UTF8
Write-Host "Payload ready: $payload" -ForegroundColor Green
Get-ChildItem -LiteralPath $payload -Recurse -File | Measure-Object -Property Length -Sum | ForEach-Object {
    Write-Host ("Payload size: {0:N1} MB in {1} files" -f ($_.Sum / 1MB), $_.Count)
}
