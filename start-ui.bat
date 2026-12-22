@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Please install Node.js 20+ from https://nodejs.org/ and try again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies for first-time setup...
  call npm.cmd install
  if errorlevel 1 (
    echo Setup failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

if not exist "dist\cli.js" (
  echo Building application...
  call npm.cmd run build
  if errorlevel 1 (
    echo Build failed.
    pause
    exit /b 1
  )
)

:menu
cls
echo ========================================================
echo   Meta Profile Data Extractor (Instagram and Facebook)
echo ========================================================
echo.
echo   [1] Open Visual Web Window (Recommended - choose Instagram or Facebook inside browser)
echo   [2] Quick Extract: Instagram Account
echo   [3] Quick Extract: Facebook Public Page
echo   [4] Exit
echo.
set /p choice="Choose an option (1-4) [default 1]: "
if "%choice%"=="" set choice=1

if "%choice%"=="1" goto webui
if "%choice%"=="2" goto ig
if "%choice%"=="3" goto fb
if "%choice%"=="4" goto :eof
goto menu

:webui
echo.
echo Starting Visual Web Window...
node dist\cli.js --ui --open
pause
goto :eof

:ig
echo.
set /p ig_user="Enter Instagram username, @handle, or URL (e.g. nasa): "
if "%ig_user%"=="" goto menu
node dist\cli.js "%ig_user%" --platform instagram --max-posts 24 --max-enrich 24
echo.
echo Saved results inside the "output" folder.
pause
goto menu

:fb
echo.
set /p fb_page="Enter Facebook Page handle, ID, or URL (e.g. NASA or https://www.facebook.com/visitlondon): "
if "%fb_page%"=="" goto menu
node dist\cli.js "%fb_page%" --platform facebook --max-posts 10
echo.
echo Saved results inside the "output" folder.
pause
goto menu
