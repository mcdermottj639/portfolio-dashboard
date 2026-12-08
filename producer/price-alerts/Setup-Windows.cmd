@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install the current Node.js LTS from nodejs.org, then reopen this file.
  pause
  exit /b 1
)
node "%~dp0setup.mjs"
echo Close this window once you have saved any pairing code privately.
pause
