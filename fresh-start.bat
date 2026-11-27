@echo off
setlocal
cd /d "%~dp0"

set "PNPM_CMD="
for /f "delims=" %%P in ('where pnpm.cmd 2^>nul') do if not defined PNPM_CMD set "PNPM_CMD=%%P"
if not defined PNPM_CMD set "PNPM_CMD=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd"
if not exist "%PNPM_CMD%" goto pnpm_missing

echo Cleaning generated Harness artifacts...
call "%PNPM_CMD%" run clean
if errorlevel 1 goto build_failed

echo Building Harness artifacts from the current checkout...
call "%PNPM_CMD%" run build:artifacts
if errorlevel 1 goto build_failed

echo Starting Harness...
call "%~dp0Start-Harness.bat"
exit /b %errorlevel%

:pnpm_missing
echo pnpm.cmd was not found in PATH or the Codex runtime fallback location.
echo Install pnpm or add it to PATH, then run this file again.
pause
exit /b 1

:build_failed
echo The clean build failed. Harness was not started.
pause
exit /b 1
