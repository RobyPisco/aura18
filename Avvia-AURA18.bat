@echo off
title AURA 18 - XR18 Live Suite
cd /d "%~dp0"
echo Avvio di AURA 18 su http://localhost:3018 ...
start "" http://localhost:3018
npm start
pause
