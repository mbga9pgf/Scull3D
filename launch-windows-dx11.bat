@echo off
title Scull3D - Concept2 PM3 3D Rowing (Windows 10 DX11 / GTX 1650)
echo ========================================================================
echo   Scull3D Regatta - Windows 10 DirectX 11 + NVIDIA GTX 1650 Launcher
echo   Optimized for AMD Ryzen 9 3900X + NVIDIA GTX 1650 (4GB VRAM)
echo ========================================================================
echo.

cd /d "%~dp0"

if not exist "node_modules" (
  echo Installing dependencies first...
  call npm install
)

echo Starting Scull3D local server on http://localhost:5173 ...
start "Scull3D Vite Server" cmd /c "npm run dev"
timeout /t 3 /nobreak >nul

set "FLAGS=--use-angle=d3d11 --enable-webgl --ignore-gpu-blocklist --enable-gpu-rasterization --enable-zero-copy --app=http://localhost:5173"

if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  echo Launching Chrome with DirectX 11 ANGLE hardware acceleration...
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" %FLAGS%
  goto :done
)
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  echo Launching Microsoft Edge with DirectX 11 ANGLE hardware acceleration...
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" %FLAGS%
  goto :done
)
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  echo Launching Microsoft Edge with DirectX 11 ANGLE hardware acceleration...
  start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" %FLAGS%
  goto :done
)

echo Opening default browser at http://localhost:5173 ...
start http://localhost:5173

:done
echo Scull3D is running! Plug in your Concept2 PM3 via USB and click Connect PM3.
