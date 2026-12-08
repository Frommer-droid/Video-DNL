@echo off
setlocal
set "PYTHONDONTWRITEBYTECODE=1"
if exist "%~dp0python\python.exe" goto embedded
set "PYTHON=%~dp0.venv\Scripts\python.exe"
if not exist "%PYTHON%" (
  >&2 echo Video-DNL helper is not installed. Run install-helper.ps1 from the project root.
  exit /b 1
)
"%PYTHON%" "%~dp0native_host.py"
exit /b %errorlevel%
:embedded
"%~dp0python\python.exe" "%~dp0native_host.py"
exit /b %errorlevel%
