@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
title Kovrelon Studio - Install
cd /d "%~dp0"

echo.
echo  ==============================================
echo    Kovrelon Studio - установка
echo    Папка: %CD%
echo  ==============================================
echo.
echo  Администратор не требуется. Настройки Ollama и Windows не меняются.
echo.

rem ---- 1. Node.js 22.13+ -------------------------------------------------
where node >nul 2>&1
if errorlevel 1 goto :no_node
for /f "tokens=1,2 delims=v." %%a in ('node -v') do (set "NODE_MAJOR=%%a" & set "NODE_MINOR=%%b")
set /a NODE_OK=0
if !NODE_MAJOR! GTR 22 set /a NODE_OK=1
if !NODE_MAJOR! EQU 22 if !NODE_MINOR! GEQ 13 set /a NODE_OK=1
if !NODE_OK! EQU 0 (
  echo  [!] Найден Node.js v!NODE_MAJOR!.!NODE_MINOR!, нужен 22.13 или новее.
  goto :no_node
)
echo  [ok] Node.js v!NODE_MAJOR!.!NODE_MINOR!
goto :node_ok

:no_node
echo  [!] Node.js 22.13+ не найден.
echo      Установите LTS-версию с https://nodejs.org или командой:
echo        winget install OpenJS.NodeJS.LTS
where winget >nul 2>&1
if errorlevel 1 goto :fail
set /p "ANS=     Запустить winget сейчас? (y/N): "
if /i not "!ANS!"=="y" goto :fail
winget install --id OpenJS.NodeJS.LTS -e --source winget
echo.
echo  Закройте это окно и запустите INSTALL_KOVRELON.cmd снова, чтобы обновился PATH.
pause
exit /b 0

:node_ok
rem ---- 2. Dependencies ----------------------------------------------------
if not exist "data" mkdir "data"
if not exist "data\logs" mkdir "data\logs"

if exist "server\dist\index.js" if exist "web\dist\index.html" if /i not "%~1"=="--dev" (
  echo  [..] Установка зависимостей сервера ^(готовая сборка, без dev-пакетов^)...
  call npm ci --omit=dev --no-audit --no-fund
  if errorlevel 1 goto :npm_fail
  goto :deps_ok
)
echo  [..] Полная установка и сборка из исходников...
call npm ci --no-audit --no-fund
if errorlevel 1 goto :npm_fail
call npm run build
if errorlevel 1 (
  echo  [x] Сборка завершилась с ошибкой. Подробности выше.
  goto :fail
)
:deps_ok
echo  [ok] Зависимости установлены

rem ---- 3. Ollama discovery (read-only) -------------------------------------
set "OLLAMA_EXE="
for /f "delims=" %%p in ('where ollama 2^>nul') do if not defined OLLAMA_EXE set "OLLAMA_EXE=%%p"
if not defined OLLAMA_EXE if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" set "OLLAMA_EXE=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
if not defined OLLAMA_EXE if exist "D:\Ollama\ollama.exe" set "OLLAMA_EXE=D:\Ollama\ollama.exe"
if defined OLLAMA_EXE (echo  [ok] Ollama: !OLLAMA_EXE!) else (echo  [!] Ollama не найдена. Скачайте: https://ollama.com/download)
if defined OLLAMA_MODELS (echo  [ok] OLLAMA_MODELS = %OLLAMA_MODELS%) else (echo  [i] OLLAMA_MODELS не задана — Ollama хранит модели в папке по умолчанию)

powershell -NoProfile -Command "try { $v = Invoke-RestMethod -TimeoutSec 3 http://127.0.0.1:11434/api/version; Write-Host ('  [ok] Сервер Ollama отвечает, версия ' + $v.version) } catch { Write-Host '  [!] Сервер Ollama сейчас не отвечает на 127.0.0.1:11434 (запустите Ollama перед работой)' }"

where ffmpeg >nul 2>&1 && (echo  [ok] FFmpeg найден) || (echo  [i] FFmpeg не найден — понадобится для видео/аудио в Alpha 0.2: winget install Gyan.FFmpeg)

echo.
echo  Готово. Запуск: START_KOVRELON.cmd  ^(откроется http://127.0.0.1:3210^)
echo.
pause
exit /b 0

:npm_fail
echo  [x] npm завершился с ошибкой. Проверьте подключение к интернету ^(нужно только для скачивания пакетов^).
:fail
echo.
pause
exit /b 1
