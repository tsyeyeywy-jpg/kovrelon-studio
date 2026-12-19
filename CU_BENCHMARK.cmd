@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
rem Computer Use 5.2: REAL benchmark on this PC (native helper + your Google Chrome, no model).
rem Opens one tab in Chrome, never closes anything. Result: REAL_BENCHMARK.md
where node >nul 2>&1 || (echo  Node.js не найден & pause & exit /b 1)
if not exist "server\dist\tools\cuBench.js" (
  echo  Сначала соберите проект: npm run build
  pause & exit /b 1
)
node server\dist\tools\cuBench.js
echo.
echo  Отчёт: %CD%\REAL_BENCHMARK.md
pause
