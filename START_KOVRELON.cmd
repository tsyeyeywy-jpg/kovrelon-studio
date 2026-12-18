@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
set "NEXUS_HOME=%CD%"
if not defined NEXUS_PORT set "NEXUS_PORT=3210"
set "URL=http://127.0.0.1:%NEXUS_PORT%"

if not exist "server\dist\index.js" (
  echo  Kovrelon не установлен. Сначала запустите INSTALL_KOVRELON.cmd
  pause
  exit /b 1
)
if not exist "node_modules\fastify" (
  echo  Зависимости не установлены. Сначала запустите INSTALL_KOVRELON.cmd
  pause
  exit /b 1
)

call :health
if !HEALTH!==1 (
  echo  Kovrelon Studio уже запущен: %URL%
  start "" "%URL%"
  exit /b 0
)

powershell -NoProfile -Command "try { Invoke-RestMethod -TimeoutSec 2 http://127.0.0.1:11434/api/version | Out-Null } catch { Write-Host '  [!] Ollama не отвечает. Kovrelon запустится, но для ответов моделей запустите Ollama.' }"

if not exist "data\logs" mkdir "data\logs"
echo  Запуск Kovrelon Studio на %URL% ...
start "Kovrelon Studio (не закрывайте это окно)" /min cmd /c "node server\dist\index.js >> data\logs\console.log 2>&1"

for /l %%i in (1,1,30) do (
  call :health
  if !HEALTH!==1 goto :ready
  timeout /t 1 /nobreak >nul
)
echo  [x] Сервер не ответил за 30 секунд. Смотрите data\logs\console.log
powershell -NoProfile -Command "Get-Content -Tail 30 data\logs\console.log -ErrorAction SilentlyContinue"
pause
exit /b 1

:ready
echo  [ok] Готово. Открываю браузер...
start "" "%URL%"
exit /b 0

:health
set HEALTH=0
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -TimeoutSec 2 '%URL%/api/health'; if ($r.app -eq 'kovrelon-studio' -and $r.version -eq (Get-Content -Raw package.json | ConvertFrom-Json).version) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 set HEALTH=1
exit /b 0
