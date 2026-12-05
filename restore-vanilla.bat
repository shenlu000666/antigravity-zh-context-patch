@echo off
cd /d "%~dp0"
echo Restoring vanilla Antigravity app.asar...
node install.cjs --restore --restart
if errorlevel 1 (
  echo.
  echo [ERROR] Restore failed.
  pause
)
