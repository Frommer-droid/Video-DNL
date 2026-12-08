[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$InstallDir,
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
}

$install = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$manifestPath = Join-Path $install "native-manifest.json"
$hostName = "com.videodnl.host"
$keys = @(
    "Software\Google\Chrome\NativeMessagingHosts\$hostName",
    "Software\Yandex\YandexBrowser\NativeMessagingHosts\$hostName"
)

if ($Uninstall) {
    foreach ($subKey in $keys) {
        $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($subKey)
        if ($null -ne $key) {
            $value = $key.GetValue($null)
            $key.Close()
            if ($value -eq $manifestPath) {
                try {
                    [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($subKey, $false)
                } catch {
                }
            }
        }
    }
    if (Test-Path -LiteralPath $manifestPath) {
        Remove-Item -LiteralPath $manifestPath -Force
    }
    exit 0
}

$extensionIdFile = Join-Path $install "extension\extension-id.txt"
if (-not (Test-Path -LiteralPath $extensionIdFile)) {
    throw "Не найден extension\extension-id.txt в $install"
}
$extensionId = (Get-Content -LiteralPath $extensionIdFile -Raw).Trim()
if ($extensionId -notmatch "^[a-p]{32}$") {
    throw "Некорректный ID расширения: $extensionId"
}

$helperPath = Join-Path $install "helper\run-helper.cmd"
if (-not (Test-Path -LiteralPath $helperPath)) {
    throw "Не найден helper\run-helper.cmd в $install"
}

$manifest = [ordered]@{
    name            = $hostName
    description     = "Video-DNL native helper"
    path            = $helperPath
    type            = "stdio"
    allowed_origins = @("chrome-extension://$extensionId/")
}
$manifestJson = $manifest | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText(
    $manifestPath,
    $manifestJson,
    (New-Object System.Text.UTF8Encoding($false))
)

foreach ($subKey in $keys) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($subKey)
    if ($null -eq $key) {
        throw "Не удалось создать ключ реестра: HKCU\$subKey"
    }
    $key.SetValue($null, $manifestPath, [Microsoft.Win32.RegistryValueKind]::String)
    $key.Close()
}

exit 0
