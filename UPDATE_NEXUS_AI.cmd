@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
title Nexus AI Studio - Update

echo  Обновление Nexus AI Studio в %CD%
echo  Ваши чаты и настройки ^(папка data\^) сохраняются.
echo.

call "%~dp0STOP_NEXUS_AI.cmd" >nul

rem ---- backup the database ---------------------------------------------------
if exist "data\nexus.db" (
  if not exist "data\backups" mkdir "data\backups"
  for /f %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "TS=%%t"
  copy /y "data\nexus.db" "data\backups\nexus-!TS!.db" >nul && echo  [ok] Резервная копия: data\backups\nexus-!TS!.db
)

if exist ".git" (
  where git >nul 2>&1
  if errorlevel 1 (
    echo  [x] Это git-копия, но git не найден.
    goto :fail
  )
  git status --porcelain | findstr /r "." >nul && (
    echo  [!] Есть локальные изменения в исходниках. Обновление прервано, чтобы их не перезаписать.
    git status --short
    goto :fail
  )
  echo  [..] git pull --ff-only
  git pull --ff-only || goto :fail
  call npm ci --no-audit --no-fund || goto :fail
  call npm run build || goto :fail
  echo  [ok] Обновлено до последней версии.
  goto :done
)

echo  Это архивная ^(портативная^) установка.
echo  1. Скачайте новый архив Nexus AI Studio.
echo  2. Распакуйте его поверх этой папки ^(папку data\ не трогайте^).
echo  3. Запустите INSTALL_NEXUS_AI.cmd
echo.
set /p "ANS=Новый архив уже распакован? Переустановить зависимости сейчас? (y/N): "
if /i not "!ANS!"=="y" goto :done
call "%~dp0INSTALL_NEXUS_AI.cmd"

:done
echo.
pause
exit /b 0
:fail
echo.
pause
exit /b 1
