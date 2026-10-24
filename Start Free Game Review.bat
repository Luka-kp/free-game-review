@echo off
rem Double-click to start Free Game Review and open it in Brave.
rem Keep this window open while you use the app; close it to stop the app.
title Free Game Review
cd /d "%~dp0"

rem Node.js may be installed without being on PATH, so add its usual folder.
where node >nul 2>nul || set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul || (
  echo Node.js was not found. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)

rem Use Brave if it's installed, otherwise the default browser.
set "BRAVE=%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe"
if not exist "%BRAVE%" set "BRAVE=%LocalAppData%\BraveSoftware\Brave-Browser\Application\brave.exe"

rem Already running in another window? Just open it.
netstat -ano | findstr /r /c:":5173 .*LISTENING" >nul && goto open

if not exist node_modules (
  echo First run: installing what the app needs. This takes a minute...
  call npm install || (pause & exit /b 1)
)

if exist "%BRAVE%" set "BROWSER=%BRAVE%"
echo Starting Free Game Review. Close this window to stop it.
call npm run dev -- --open --strictPort
pause
exit /b

:open
if exist "%BRAVE%" (start "" "%BRAVE%" http://localhost:5173) else (start "" http://localhost:5173)
