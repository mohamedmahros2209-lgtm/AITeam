@echo off
chcp 65001 >nul
echo ===================================================
echo   AITeam Desktop Installer (Windows)
echo ===================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js v22+ is required. Please install Node.js LTS from https://nodejs.org
  pause
  exit /b 1
)

if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo [INFO] Created .env from .env.example.
)

echo [1/3] Installing dependencies...
call npm install --legacy-peer-deps
if %errorlevel% neq 0 (
  echo [ERROR] Failed to install dependencies.
  pause
  exit /b 1
)

echo [2/3] Running unit verification tests...
call npm test

echo [3/3] Building frontend bundle...
call npm run build

echo.
echo ===================================================
echo   AITeam installed successfully!
echo   Double-click start-aiteam.bat to launch.
echo ===================================================
pause
