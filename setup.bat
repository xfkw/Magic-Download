@echo off
rem ============================================================
rem  Magic Download - installer bootstrap
rem  ASCII-only on purpose: the Chinese UI text lives in
rem  install.ps1, which PowerShell reads as UTF-8.
rem ============================================================
setlocal
chcp 65001 >nul 2>&1

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
if errorlevel 1 (
  echo.
  echo  [ERROR] Installation failed.
  pause
)
exit /b 0
