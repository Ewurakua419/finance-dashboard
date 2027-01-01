@echo off
rem Double-click me on Windows. Runs every automatic check in Edge and Chrome,
rem then opens a page that walks through the few checks that need a person.
setlocal
title Household Finance checks
cd /d "%~dp0"
if not exist "%~dp0package.json" (
  echo Please unzip the whole folder first: right-click the zip file, choose Extract All,
  echo then open the new folder and double-click this file again.
  goto :end
)
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if not errorlevel 1 goto :haveNode
echo This needs Node.js, a free tool from nodejs.org. It is only for the checks, not for using the app.
set "ANSWER="
set /p "ANSWER=Install it now? Type Y and press Enter: "
if /i not "%ANSWER%"=="Y" goto :end
winget install --id OpenJS.NodeJS.LTS --exact --source winget
set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js could not be installed. Get the LTS version from https://nodejs.org, install it,
  echo then double-click this file again.
  goto :end
)
:haveNode
node scripts\windows-checks.mjs %*
:end
echo.
pause
