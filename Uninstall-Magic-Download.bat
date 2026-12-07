@echo off
rem Magic Download - uninstaller bootstrap (ASCII only)
setlocal
chcp 65001 >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1"
exit /b 0
