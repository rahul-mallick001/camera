@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ============================================
echo   StereoScope Control - One-Click Installer
echo ============================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [1/4] Node.js not found. Attempting install via winget...
    where winget >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] Neither Node.js nor winget is installed.
        echo Please install Node.js LTS from https://nodejs.org/ and re-run install.bat.
        pause
        exit /b 1
    )
    winget install --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements --silent
    if errorlevel 1 (
        echo [ERROR] Failed to install Node.js. Please install it manually and re-run.
        pause
        exit /b 1
    )
    set "PATH=%ProgramFiles%\nodejs;%PATH%"
) else (
    echo [1/4] Node.js detected.
)

echo [2/4] Installing npm dependencies...
call npm install
if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
)

echo [3/4] Checking FFmpeg for H.264 MP4 export...
set "FF_LINK=%LOCALAPPDATA%\Microsoft\WinGet\Links\ffmpeg.exe"
where ffmpeg >nul 2>&1
if errorlevel 1 (
    if not exist "%FF_LINK%" (
        where winget >nul 2>&1
        if not errorlevel 1 (
            echo Installing Gyan.FFmpeg.Essentials via winget...
            winget install --id Gyan.FFmpeg.Essentials --accept-source-agreements --accept-package-agreements --silent
        ) else (
            echo [WARN] FFmpeg not found; WebM recording will still work.
        )
    ) else (
        echo FFmpeg detected at %FF_LINK%.
    )
) else (
    echo FFmpeg detected.
)

echo [4/4] Building production bundle...
if not exist ".tmp" mkdir ".tmp"
set "TEMP=%~dp0.tmp"
set "TMP=%~dp0.tmp"
call npm run build
if errorlevel 1 (
    echo [ERROR] Production build failed.
    pause
    exit /b 1
)

echo.
echo ============================================
echo   Installation complete!
echo   Double-click launch.bat to start the app.
echo ============================================
pause
