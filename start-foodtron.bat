@echo off
title Foodtron — Verified Free Food Map
echo.
echo   Starting Foodtron on http://localhost:3000 ...
echo   Keep this window open while using the website.
echo.
cd /d "%~dp0"
start "" "http://localhost:3000"
node server.js
pause
