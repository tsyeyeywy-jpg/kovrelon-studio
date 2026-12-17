@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
if not defined NEXUS_PORT set "NEXUS_PORT=3210"
set "URL=http://127.0.0.1:%NEXUS_PORT%"

if not exist "data\nexus.pid" (
  echo  Nexus AI Studio не запущен ^(нет data\nexus.pid^).
  exit /b 0
)
set /p PID=<"data\nexus.pid"

rem 1) Graceful shutdown with the local token (finishes DB writes, stops streams).
if exist "data\shutdown.token" (
  set /p TOKEN=<"data\shutdown.token"
  powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post -TimeoutSec 5 -Headers @{ 'x-nexus-client'='1'; 'x-nexus-shutdown-token'='!TOKEN!' } '%URL%/api/system/shutdown' | Out-Null; exit 0 } catch { exit 1 }" >nul 2>&1
  if not errorlevel 1 (
    for /l %%i in (1,1,10) do (
      tasklist /FI "PID eq !PID!" 2>nul | find "!PID!" >nul || goto :stopped
      timeout /t 1 /nobreak >nul
    )
  )
)

rem 2) Fallback: terminate only if that PID really is node.exe.
tasklist /FI "PID eq !PID!" /FI "IMAGENAME eq node.exe" 2>nul | find "!PID!" >nul
if errorlevel 1 (
  echo  Процесс !PID! не найден — удаляю устаревший PID-файл.
  del /q "data\nexus.pid" "data\shutdown.token" 2>nul
  exit /b 0
)
taskkill /PID !PID! /F >nul
del /q "data\nexus.pid" "data\shutdown.token" 2>nul

:stopped
echo  [ok] Nexus AI Studio остановлен. Модели Ollama не выгружались.
exit /b 0
