@echo off
setlocal
set "TARGET=%~1"

if /i "%TARGET%"=="yandex" goto yandex

set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if exist "%CHROME%" (
  start "" "%CHROME%" "chrome://extensions"
  exit /b 0
)

:yandex
set "YANDEX=%ProgramFiles%\Yandex\YandexBrowser\Application\browser.exe"
if not exist "%YANDEX%" set "YANDEX=%ProgramFiles(x86)%\Yandex\YandexBrowser\Application\browser.exe"
if not exist "%YANDEX%" set "YANDEX=%LocalAppData%\Yandex\YandexBrowser\Application\browser.exe"
if exist "%YANDEX%" (
  start "" "%YANDEX%" "chrome://extensions"
  exit /b 0
)

start "" explorer.exe "%~dp0extension"
exit /b 0
