@echo off
rem Double-click me on Windows to build the Windows app and its installer.
rem The first time, this offers to install Microsoft's C++ tools and Rust (several GB).
setlocal
title Household Finance: build the Windows app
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
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
set "PATH=%PATH%;%ProgramFiles(x86)%\Microsoft Visual Studio\Installer"
set "VCTOOLS="
for /f "delims=" %%i in ('vswhere.exe -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2^>nul') do set "VCTOOLS=%%i"
where cargo >nul 2>nul
if errorlevel 1 goto :askTools
if defined VCTOOLS goto :build
:askTools
echo Building the app needs Microsoft C++ Build Tools and Rust. Both are free.
echo The download is several GB and can take a while. Windows will ask for permission.
set "ANSWER="
set /p "ANSWER=Install what is missing now? Type Y and press Enter: "
if /i not "%ANSWER%"=="Y" goto :end
if not defined VCTOOLS winget install --id Microsoft.VisualStudio.2022.BuildTools --exact --source winget --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
where cargo >nul 2>nul
if errorlevel 1 winget install --id Rustlang.Rustup --exact --source winget
where cargo >nul 2>nul
if errorlevel 1 (
  echo Restart the computer, then double-click this file again.
  goto :end
)
:build
node scripts\windows-checks.mjs --app
:end
echo.
pause
