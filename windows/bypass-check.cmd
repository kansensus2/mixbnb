@echo off
chcp 65001 >nul
title mixbnb bypass check
cd /d "%~dp0"
"%~dp0runtime\node.exe" "%~dp0app\src\cli.js" check
echo.
pause
