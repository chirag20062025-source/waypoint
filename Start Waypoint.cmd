@echo off
setlocal
cd /d "%~dp0"
if not exist "..\Waypoint-Local\private" goto failed
node local-windows.mjs --check >nul 2>&1
if not errorlevel 1 goto open
powershell.exe -NoProfile -Command "Start-Process -WindowStyle Hidden -FilePath (Get-Command node.exe).Source -ArgumentList 'local-windows.mjs' -WorkingDirectory (Get-Location).Path -RedirectStandardOutput '..\Waypoint-Local\private\startup.log' -RedirectStandardError '..\Waypoint-Local\private\error.log'"
if errorlevel 1 goto failed
for /l %%i in (1,1,15) do (
  node local-windows.mjs --check >nul 2>&1
  if not errorlevel 1 goto open
  timeout /t 1 /nobreak >nul
)
:failed
echo Could not start Waypoint. Check the private error.log and confirm port 8747 is available.
pause
exit /b 1
:open
node local-windows.mjs --open
if errorlevel 1 pause
