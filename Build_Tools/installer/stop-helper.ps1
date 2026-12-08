[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$InstallDir
)

$ErrorActionPreference = "SilentlyContinue"
$root = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\') + '\'
$rootComparison = [System.StringComparison]::OrdinalIgnoreCase

Get-CimInstance Win32_Process | Where-Object {
    $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, $rootComparison)
} | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force
}
