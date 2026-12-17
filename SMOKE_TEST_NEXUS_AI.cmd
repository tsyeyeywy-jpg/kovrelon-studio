@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
set "NEXUS_HOME=%CD%"
set "NODE=node"
if exist "runtime\node\node.exe" set "NODE=runtime\node\node.exe"
title Nexus AI Studio - Smoke test
echo  Реальная проверка Ollama на этом ПК (ничего не имитируется).
echo  Можно выбрать модели: set NEXUS_TEST_MODEL=qwen3:8b  set NEXUS_TEST_VISION_MODEL=gemma3:12b
echo.
"%NODE%" server\dist\tools\smoke.js
echo.
echo  Отчёт сохранён в data\smoke-report.md
pause
