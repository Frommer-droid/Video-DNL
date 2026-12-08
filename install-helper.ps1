[CmdletBinding()]
param(
    [ValidateSet("all", "chrome", "yandex")]
    [string[]]$Browser = @("chrome", "yandex"),

    [switch]$Uninstall,
    [switch]$RemoveVenv,
    [switch]$Force
)

$ErrorActionPreference = "Stop"
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
}

$root = $PSScriptRoot
$helper = Join-Path $root "helper"
$venv = Join-Path $helper ".venv"
$venvPython = Join-Path $venv "Scripts\python.exe"
$extensionIdFile = Join-Path $root "extension\extension-id.txt"
$manifestPath = Join-Path $helper "native-manifest.json"
$hostName = "com.videodnl.host"

$registryKeys = @{
    chrome = "HKCU\Software\Google\Chrome\NativeMessagingHosts\$hostName"
    yandex = "HKCU\Software\Yandex\YandexBrowser\NativeMessagingHosts\$hostName"
}

function Get-SelectedBrowsers {
    if ($Browser -contains "all") {
        return @($registryKeys.Keys | Sort-Object)
    }
    return @($Browser | Where-Object { $_ -ne "all" } | Sort-Object -Unique)
}

function Invoke-RegAdd([string]$key, [string]$value) {
    & reg.exe add "$key" /ve /t REG_SZ /d "$value" /f | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Не удалось записать ключ реестра: $key"
    }
}

if ($Uninstall) {
    $selected = Get-SelectedBrowsers
    foreach ($name in $selected) {
        $key = $registryKeys[$name]
        & reg.exe delete "$key" /f 2>$null | Out-Null
        Write-Host "Удалена регистрация: $name" -ForegroundColor Yellow
    }
    if (Test-Path $manifestPath) {
        Remove-Item -LiteralPath $manifestPath -Force
        Write-Host "Удалён манифест: $manifestPath" -ForegroundColor Yellow
    }
    if ($RemoveVenv -and (Test-Path $venv)) {
        Remove-Item -LiteralPath $venv -Recurse -Force
        Write-Host "Удалено окружение: $venv" -ForegroundColor Yellow
    }
    Write-Host "Помощник удалён." -ForegroundColor Green
    return
}

if (-not (Test-Path (Join-Path $helper "native_host.py"))) {
    throw "Не найден helper\native_host.py. Запустите установщик из корня проекта."
}
if (-not (Test-Path (Join-Path $helper "run-helper.cmd"))) {
    throw "Не найден helper\run-helper.cmd. Запустите установщик из корня проекта."
}

$python = $null
$pythonArgs = @()
$pythonCommand = Get-Command python -ErrorAction SilentlyContinue
if ($pythonCommand) {
    $python = $pythonCommand.Source
} else {
    $pyCommand = Get-Command py -ErrorAction SilentlyContinue
    if ($pyCommand) {
        $python = $pyCommand.Source
        $pythonArgs = @("-3")
    }
}
if (-not $python) {
    throw "Python не найден. Установите Python 3.10 или новее и повторите."
}

$versionText = (& $python @pythonArgs -c "import sys; print(str(sys.version_info.major) + '.' + str(sys.version_info.minor))" 2>$null | Select-Object -First 1)
$parts = "$versionText".Trim().Split(".")
if ($parts.Count -lt 2 -or [int]$parts[0] -lt 3 -or ([int]$parts[0] -eq 3 -and [int]$parts[1] -lt 10)) {
    throw "Нужен Python 3.10 или новее, найден: $versionText"
}
Write-Host "Python: $versionText ($python)" -ForegroundColor DarkGray

if ($Force -and (Test-Path $venv)) {
    Write-Host "Удаляю старое окружение helper..." -ForegroundColor Yellow
    Remove-Item -LiteralPath $venv -Recurse -Force
}

if (-not (Test-Path $venvPython)) {
    Write-Host "Создаю виртуальное окружение helper..." -ForegroundColor Cyan
    & $python @pythonArgs -m venv $venv
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $venvPython)) {
        throw "Не удалось создать виртуальное окружение helper."
    }
}

Write-Host "Устанавливаю зависимости helper..." -ForegroundColor Cyan
& $venvPython -m pip install --disable-pip-version-check --quiet -r (Join-Path $helper "requirements.txt")
if ($LASTEXITCODE -ne 0) {
    throw "Не удалось установить зависимости helper (yt-dlp)."
}

if (-not (Test-Path $extensionIdFile)) {
    throw "Не найден extension\extension-id.txt. Проект повреждён."
}
$extensionId = (Get-Content -LiteralPath $extensionIdFile -Raw).Trim()
if ($extensionId -notmatch "^[a-p]{32}$") {
    throw "Некорректный ID расширения в extension\extension-id.txt: $extensionId"
}

$manifest = [ordered]@{
    name            = $hostName
    description     = "Video-DNL native helper (yt-dlp)"
    path            = (Join-Path $helper "run-helper.cmd")
    type            = "stdio"
    allowed_origins = @("chrome-extension://$extensionId/")
}
$manifestJson = $manifest | ConvertTo-Json -Depth 5
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($manifestPath, $manifestJson, $utf8NoBom)
Write-Host "Манифест: $manifestPath" -ForegroundColor DarkGray

$selected = Get-SelectedBrowsers
foreach ($name in $selected) {
    Invoke-RegAdd $registryKeys[$name] $manifestPath
    Write-Host "Зарегистрировано: $name" -ForegroundColor Green
}

$ffmpegCommand = Get-Command ffmpeg -ErrorAction SilentlyContinue
if (-not $ffmpegCommand) {
    Write-Warning "ffmpeg не найден в PATH. Видео со звуком может не склеиваться. Укажите путь в настройках расширения."
} else {
    Write-Host "ffmpeg: $($ffmpegCommand.Source)" -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "Самопроверка helper:" -ForegroundColor Cyan
& $venvPython (Join-Path $helper "native_host.py") --selftest
if ($LASTEXITCODE -ne 0) {
    Write-Warning "Самопроверка завершилась с ошибкой. Проверьте сообщение выше."
}

Write-Host ""
Write-Host "Готово." -ForegroundColor Green
Write-Host "ID расширения: $extensionId"
Write-Host "Зарегистрированные браузеры: $($selected -join ', ')"
Write-Host ""
Write-Host "Дальше:" -ForegroundColor Cyan
Write-Host "  1. Откройте chrome://extensions"
Write-Host "  2. Включите «Режим разработчика»"
Write-Host "  3. Нажмите «Загрузить распакованное» и выберите:"
Write-Host "     $(Join-Path $root 'extension')"
Write-Host "  4. После установки помощника перезагрузите расширение."
