@echo off
setlocal
cd /d "%~dp0"

if not exist "node_modules" (
    echo First-time setup detected. Running install.bat...
    call "%~dp0install.bat"
    if errorlevel 1 exit /b 1
)

echo Starting StereoScope Control...

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1"
if not errorlevel 1 (
    echo Server already running at http://localhost:3000
    start "" "http://localhost:3000"
    exit /b 0
)

start "StereoScope Control Server" cmd /c "cd /d ""%~dp0"" && npm run dev"

echo Waiting for server on http://localhost:3000 ...
powershell -NoProfile -Command "for ($i = 0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }; exit 1"

start "" "http://localhost:3000"
exit /b 0
