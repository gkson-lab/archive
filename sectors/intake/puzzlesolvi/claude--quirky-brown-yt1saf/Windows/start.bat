@echo off
rem starts puzzlesolvi. keep this file in the same folder as puzzlesolvi.exe
cd /d "%~dp0"
if not exist "puzzlesolvi.exe" (
  echo puzzlesolvi.exe isn't here. right-click the zip, choose "extract all", and run start.bat from the new folder.
  pause
  exit /b 1
)
tasklist /fi "imagename eq puzzlesolvi.exe" 2>nul | find /i "puzzlesolvi.exe" >nul
if not errorlevel 1 (
  echo puzzlesolvi is already running. look for the small dark bar on your screen.
  ping -n 4 127.0.0.1 >nul
  exit /b 0
)
start "" "puzzlesolvi.exe"
ping -n 4 127.0.0.1 >nul
tasklist /fi "imagename eq puzzlesolvi.exe" 2>nul | find /i "puzzlesolvi.exe" >nul
if errorlevel 1 (
  echo puzzlesolvi didn't stay open. windows or your antivirus may have blocked it.
  echo if windows asked, choose "more info", then "run anyway".
  pause
  exit /b 1
)
