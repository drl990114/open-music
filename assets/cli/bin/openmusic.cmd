@echo off
setlocal DisableDelayedExpansion
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0..\..\OpenMusic.exe" "%~dp0..\app.asar\out\main\cli.js" %*
exit /b %errorlevel%
