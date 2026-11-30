@echo off
title AURA 18 - XR18 Live Suite (Modalita App)
cd /d "%~dp0"
echo Avvio di AURA 18 in finestra App dedicata (senza barra browser)...
start "" /B npm start
timeout /t 2 /nobreak >nul
where msedge >nul 2>&1
if %errorlevel%==0 (
  start "" msedge --app=http://localhost:3018 --window-size=1440,900
) else (
  start "" http://localhost:3018
)
