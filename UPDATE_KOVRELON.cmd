@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
title Kovrelon Studio - Update

echo  Обновление Kovrelon Studio в %CD%
echo  Ваши чаты и настройки ^(папка data\^) сохраняются.
echo.

call "%~dp0STOP_KOVRELON.cmd" || goto :fail

rem ---- backup the database ---------------------------------------------------
if exist "data\nexus.db" (
  node scripts/backup-before-update.mjs || goto :fail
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
echo  1. Скачайте новый архив Kovrelon Studio.
echo  2. Распакуйте его поверх этой папки ^(папку data\ не трогайте^).
echo  3. Запустите INSTALL_KOVRELON.cmd
echo.
set /p "ANS=Новый архив уже распакован? Переустановить зависимости сейчас? (y/N): "
if /i not "!ANS!"=="y" goto :done
call "%~dp0INSTALL_KOVRELON.cmd" || goto :fail

:done
echo.
pause
exit /b 0
:fail
echo.
pause
exit /b 1
