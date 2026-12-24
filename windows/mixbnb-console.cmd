@echo off
chcp 65001 >nul
title mixbnb
cd /d "%~dp0"
echo.
echo   mixbnb: a BNB Chain wallet over the Nym mixnet. Not audited. Test networks only.
echo   Keep this window open while you use the wallet. Close it to stop the wallet.
echo.
"%~dp0runtime\node.exe" "%~dp0app\launcher.mjs" %*
echo.
echo   The wallet has stopped.
pause
