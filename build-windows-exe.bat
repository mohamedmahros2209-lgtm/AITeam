@echo off
chcp 65001 >nul
echo ===================================================
echo   AITeam Windows .exe Installer Builder
echo ===================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js v22+ is required on the build machine to compile the .exe installer.
  pause
  exit /b 1
)

echo [1/4] Installing core dependencies...
call npm install --legacy-peer-deps
if %errorlevel% neq 0 (
  echo [ERROR] Failed to install core dependencies.
  pause
  exit /b 1
)

echo [2/4] Ensuring Electron ^& electron-builder toolchain...
set SKIP_ELECTRON_INSTALL=1
if not exist "node_modules\electron\package.json" set SKIP_ELECTRON_INSTALL=0
if not exist "node_modules\.bin\electron-builder.cmd" set SKIP_ELECTRON_INSTALL=0
if not exist "node_modules\electron-updater" set SKIP_ELECTRON_INSTALL=0

if "%SKIP_ELECTRON_INSTALL%"=="1" (
  echo Found existing Electron npm packages.
) else (
  call npm install --no-save --legacy-peer-deps electron electron-builder electron-updater
  if %errorlevel% neq 0 (
    echo [ERROR] Failed to install Electron packaging tools.
    pause
    exit /b 1
  )
)

if exist "node_modules\electron\dist\electron.exe" goto electron_ready

echo Preparing Electron binary in node_modules\electron\dist...
if exist "node_modules\electron\install.js" (
  call node "node_modules\electron\install.js"
)
if exist "node_modules\electron\dist\electron.exe" goto electron_ready

for /f "delims=" %%v in ('node -p "require('./node_modules/electron/package.json').version"') do set ELECTRON_VER=%%v
if "%ELECTRON_VER%"=="" goto electron_ready

set ELECTRON_ZIP=%TEMP%\aiteam-electron-%ELECTRON_VER%-win32-x64.zip
where curl >nul 2>nul
if %errorlevel% equ 0 (
  echo Downloading Electron v%ELECTRON_VER% with resume support...
  curl.exe -fL -C - --retry 5 --retry-delay 3 -o "%ELECTRON_ZIP%" "https://github.com/electron/electron/releases/download/v%ELECTRON_VER%/electron-v%ELECTRON_VER%-win32-x64.zip"
  if errorlevel 1 (
    del /q "%ELECTRON_ZIP%" 2>nul
    curl.exe -fL --retry 5 --retry-delay 3 -o "%ELECTRON_ZIP%" "https://github.com/electron/electron/releases/download/v%ELECTRON_VER%/electron-v%ELECTRON_VER%-win32-x64.zip"
  )
  if not errorlevel 1 if exist "%ELECTRON_ZIP%" (
    echo Extracting Electron v%ELECTRON_VER% into node_modules\electron\dist...
    if not exist "node_modules\electron\dist" mkdir "node_modules\electron\dist"
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '%ELECTRON_ZIP%' -DestinationPath 'node_modules\electron\dist' -Force"
  )
)

:electron_ready

echo [3/4] Building frontend and standalone server bundle...
call npm run build:desktop
if %errorlevel% neq 0 (
  echo [ERROR] Failed to build application bundle.
  pause
  exit /b 1
)

echo [4/4] Packaging Windows .exe installer (NSIS)...
if exist "node_modules\electron\dist\electron.exe" (
  call npx electron-builder --config electron-builder.json --win nsis -c.electronDist=node_modules/electron/dist
) else (
  call npx electron-builder --config electron-builder.json --win nsis
)
if %errorlevel% neq 0 (
  echo [ERROR] Failed to build Windows .exe installer.
  echo If NSIS download timed out due to a slow connection, please re-run this script.
  pause
  exit /b 1
)

echo.
echo ===================================================
echo   SUCCESS! Your Windows installer is ready inside:
echo   release\AITeam-Setup-1.0.0.exe
echo ===================================================
pause
