@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "DSH_HOME=%~dp0.dsh"
if not exist "%DSH_HOME%" mkdir "%DSH_HOME%"
set "PATH=%~dp0tools;%PATH%"

where pnpm.cmd >nul 2>nul
if errorlevel 1 (
    set "PNPM_FALLBACK=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback"
    if exist "!PNPM_FALLBACK!\pnpm.cmd" (
        set "PATH=!PNPM_FALLBACK!;%PATH%"
    ) else (
        echo pnpm was not found. Install pnpm or add it to PATH, then relaunch the harness.
        pause
        exit /b 1
    )
)

netstat -ano -p tcp | findstr /R /C:"127\.0\.0\.1:3081 .*LISTENING" >nul
if not errorlevel 1 (
    echo Port 3081 is already in use.
    pause
    exit /b 1
)

if not exist "%~dp0firecrawl.env" (
    echo Firecrawl key file missing: %~dp0firecrawl.env
    pause
    exit /b 1
)
set "FIRECRAWL_API_KEY="
set /p FIRECRAWL_API_KEY=<"%~dp0firecrawl.env"
for /f "usebackq tokens=1,* delims==" %%A in ("%~dp0firecrawl.env") do (
    if /I "%%A"=="FIRECRAWL_API_KEY" set "FIRECRAWL_API_KEY=%%B"
    if /I "%%A"=="FIRECRAWL_KEY" set "FIRECRAWL_API_KEY=%%B"
)
if not defined LM_STUDIO_API_KEY set "LM_STUDIO_API_KEY=lm-studio"
if not defined FIRECRAWL_API_KEY (
    echo firecrawl.env does not contain a Firecrawl key.
    pause
    exit /b 1
)
echo %FIRECRAWL_API_KEY% | findstr /R /C:"^fc-" >nul
if errorlevel 1 (
    echo firecrawl.env must contain a Firecrawl API key.
    pause
    exit /b 1
)

if not defined NGROK_API_KEY (
    if exist "%~dp0ngrok.env" (
        for /f "usebackq tokens=1,* delims==" %%A in ("%~dp0ngrok.env") do (
            if /I "%%A"=="NGROK_API_KEY" set "NGROK_API_KEY=%%B"
        )
    )
)

pnpm dsh web --port 3081
set "exitCode=%ERRORLEVEL%"
if not "%exitCode%"=="0" pause
exit /b %exitCode%
