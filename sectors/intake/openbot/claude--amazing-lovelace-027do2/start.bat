@echo off
rem Double-click to start openbot on Windows. It installs Bun the first time if it's missing, then runs
rem scripts\start.ts, which builds the desktop app the first time and opens it in its own window.
setlocal
title openbot
cd /d "%~dp0"

set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
where bun >nul 2>nul
if errorlevel 1 goto install_bun
goto run

:install_bun
echo openbot runs on Bun (bun.sh), which isn't installed yet.
echo Press any key to install it, or close this window to stop.
pause >nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://bun.sh/install.ps1 | iex"
where bun >nul 2>nul
if errorlevel 1 (
  echo.
  echo Bun couldn't be installed. Install it yourself from https://bun.sh, then start openbot again.
  pause
  exit /b 1
)

:run
bun scripts\start.ts %*
if errorlevel 1 (
  echo.
  echo openbot stopped with an error. The reason is above.
  pause
)
endlocal
