@echo off
chcp 65001 >nul
echo Starting AITeam Platform on http://localhost:3000 ...
start "" http://localhost:3000
call npm run start
pause
