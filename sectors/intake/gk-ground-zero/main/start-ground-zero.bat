@echo off
rem GK Labs - GROUND ZERO launcher for Windows.
rem Double-click to build the simulator and open it in your browser.
rem   start-ground-zero.bat        optimised build, served at http://localhost:4173
rem   start-ground-zero.bat dev    development server with live reload
setlocal EnableExtensions
title GK Labs - GROUND ZERO
cd /d "%~dp0"

echo.
echo    GK LABS - GROUND ZERO
echo    =====================
echo.

rem ---- Node.js 18 or newer ---------------------------------------------------
where node >nul 2>nul
if errorlevel 1 goto :nonode
set "NODE_MAJOR="
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set "NODE_MAJOR=%%v"
if not defined NODE_MAJOR goto :nonode
if %NODE_MAJOR% LSS 18 goto :oldnode

rem ---- Dependencies: installed on the first run and whenever package-lock.json changes
fc /b "package-lock.json" "node_modules\.gk-installed" >nul 2>nul
if errorlevel 1 (
  echo Installing dependencies. The first run takes a minute or two...
  call npm install --no-fund --no-audit
  if errorlevel 1 goto :npmfail
  copy /y "package-lock.json" "node_modules\.gk-installed" >nul
)

if /i "%~1"=="dev" goto :dev

rem ---- Optimised build, then a local server ----------------------------------
echo Building GROUND ZERO...
call "node_modules\.bin\vite.cmd" build --logLevel warn
if errorlevel 1 goto :buildfail
echo.
echo Opening GROUND ZERO in your browser at http://localhost:4173
echo Keep this window open while you use it. Close it to stop the simulator.
echo.
call "node_modules\.bin\vite.cmd" preview --host localhost --port 4173 --open
goto :end

:dev
echo Starting the development server with live reload...
echo Keep this window open while you use it. Close it to stop the simulator.
echo.
call "node_modules\.bin\vite.cmd" --host localhost --open
goto :end

:nonode
echo Node.js is not installed. GROUND ZERO uses it to run a small local web server.
echo.
where winget >nul 2>nul
if errorlevel 1 goto :nodehelp
choice /c YN /m "Install Node.js LTS now with winget"
if errorlevel 2 goto :nodehelp
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
echo.
echo When the installer has finished, close this window and run start-ground-zero.bat again.
goto :fail

:nodehelp
echo Install the LTS version from https://nodejs.org and then run start-ground-zero.bat again.
goto :fail

:oldnode
echo Node.js %NODE_MAJOR% is too old. GROUND ZERO needs Node.js 18 or newer.
echo Install the LTS version from https://nodejs.org and then run start-ground-zero.bat again.
goto :fail

:npmfail
echo.
echo Installing dependencies failed. Check your internet connection and try again.
goto :fail

:buildfail
echo.
echo The build failed. The messages above say why.
goto :fail

:fail
echo.
pause
exit /b 1

:end
endlocal
