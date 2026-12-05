@echo off
cd /d "%~dp0"
echo Running Antigravity Chinese Localization + Context Badge Patcher...
node install.cjs --restart
if errorlevel 1 (
  echo.
  echo [ERROR] Patch failed. Make sure Node.js ^>= 16 and Git are installed.
  pause
)
