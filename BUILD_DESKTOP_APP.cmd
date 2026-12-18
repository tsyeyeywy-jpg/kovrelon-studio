@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
rem Builds the Windows desktop app on this PC:
rem   desktop\release\KovrelonStudio-Setup.exe     (installer, NSIS)
rem   desktop\release\KovrelonStudio-Portable.exe  (no installation)
rem Needs Node.js 22+ and internet access to npm and GitHub (Electron and NSIS downloads).
rem The result is NOT code-signed: Windows SmartScreen will warn on first start.

where node >nul 2>&1 || (echo  Node.js не найден. Установите Node.js 22 LTS: https://nodejs.org & pause & exit /b 1)
rem INSTALL_KOVRELON.cmd installs only runtime packages (--omit=dev). Building also needs
rem the compilers (typescript, vite), so check for them too, not only for fastify.
set NEED_CI=
if not exist "node_modules\fastify" set NEED_CI=1
if not exist "node_modules\typescript" set NEED_CI=1
if not exist "node_modules\vite" set NEED_CI=1
if defined NEED_CI (
  echo  Установка зависимостей проекта, включая инструменты сборки...
  call npm ci || (echo  npm ci завершился с ошибкой & pause & exit /b 1)
)
cd desktop
if not exist "node_modules\electron-builder" (
  echo  Установка Electron и electron-builder...
  call npm ci || (echo  npm ci в desktop завершился с ошибкой & pause & exit /b 1)
)
echo  Сборка сервера, интерфейса и приложения...
call npm run dist:win || (echo  Сборка не удалась, подробности выше & pause & exit /b 1)
echo.
echo  Готово:
dir /b release\*.exe
echo  Папка: %CD%\release
pause
