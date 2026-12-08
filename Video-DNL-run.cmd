@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo Video-DNL development launcher
echo.

if exist "helper\.venv\Scripts\python.exe" (
  echo Helper self-test:
  "helper\.venv\Scripts\python.exe" "helper\native_host.py" --selftest
) else (
  echo Helper is not installed.
  echo Run: pwsh -ExecutionPolicy Bypass -File "%~dp0install-helper.ps1"
)

echo.
set "TARGET=%~1"
if /i "%TARGET%"=="yandex" goto yandex

set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"

if exist "%CHROME%" (
  echo Opening chrome://extensions in Google Chrome...
  start "" "%CHROME%" "chrome://extensions"
) else (
  echo Google Chrome was not found. Trying Yandex Browser...
  goto yandex
)
goto folder

:yandex
set "YANDEX=%ProgramFiles%\Yandex\YandexBrowser\Application\browser.exe"
if not exist "%YANDEX%" set "YANDEX=%ProgramFiles(x86)%\Yandex\YandexBrowser\Application\browser.exe"
if not exist "%YANDEX%" set "YANDEX=%LocalAppData%\Yandex\YandexBrowser\Application\browser.exe"
if exist "%YANDEX%" (
  echo Opening chrome://extensions in Yandex Browser...
  start "" "%YANDEX%" "chrome://extensions"
) else (
  echo Neither Google Chrome nor Yandex Browser was found.
)

:folder
echo Opening the extension folder...
start "" explorer.exe "%~dp0extension"
echo.
echo Load the "extension" folder as an unpacked extension.
endlocal
