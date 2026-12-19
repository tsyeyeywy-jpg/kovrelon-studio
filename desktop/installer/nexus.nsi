; Kovrelon Studio — Windows installer (NSIS 3, Modern UI 2).
; Built by scripts/installer.mjs from release/win-unpacked. Per-user install,
; no administrator rights. NOT code-signed: SmartScreen warns on first start.
Unicode true
ManifestDPIAware true
!ifdef STUDIO_FAST
SetCompressor /SOLID zlib
!else
SetCompressor /SOLID lzma
!endif
RequestExecutionLevel user

!ifndef VERSION
  !error "VERSION is not defined"
!endif
!ifndef SRCDIR
  !error "SRCDIR is not defined"
!endif
!ifndef OUTFILE
  !error "OUTFILE is not defined"
!endif

!define APPNAME "Kovrelon Studio"
!define APPEXE "Kovrelon Studio.exe"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\KovrelonStudio"

Name "${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APPNAME}"
InstallDirRegKey HKCU "Software\KovrelonStudio" "InstallDir"
BrandingText "${APPNAME} ${VERSION}"
VIProductVersion "${VERNUM}.0"
VIAddVersionKey /LANG=1033 "ProductName" "${APPNAME}"
VIAddVersionKey /LANG=1033 "FileDescription" "${APPNAME} Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "MIT License"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APPEXE}"
!define MUI_FINISHPAGE_RUN_TEXT "$(RunApp)"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${LICENSEFILE}"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_COMPONENTS
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "English"

LangString RunApp ${LANG_RUSSIAN} "Запустить Kovrelon Studio"
LangString RunApp ${LANG_ENGLISH} "Run Kovrelon Studio"
LangString SecApp ${LANG_RUSSIAN} "Kovrelon Studio (обязательно)"
LangString SecApp ${LANG_ENGLISH} "Kovrelon Studio (required)"
LangString SecDesk ${LANG_RUSSIAN} "Ярлык на рабочем столе"
LangString SecDesk ${LANG_ENGLISH} "Desktop shortcut"
LangString SecUnData ${LANG_RUSSIAN} "Удалить мои чаты, проекты Kovrelon и настройки"
LangString SecUnData ${LANG_ENGLISH} "Delete my chats, Kovrelon projects and settings"
LangString Running ${LANG_RUSSIAN} "Kovrelon Studio запущен. Закройте приложение (в том числе из области уведомлений) и нажмите «Повтор»."
LangString Running ${LANG_ENGLISH} "Kovrelon Studio is running. Close it (including the tray icon) and press Retry."

!macro CheckRunning
  retry:
  ClearErrors
  ; The main exe is locked while the app runs: try to open it for writing.
  ${If} ${FileExists} "$INSTDIR\${APPEXE}"
    FileOpen $0 "$INSTDIR\${APPEXE}" a
    ${If} ${Errors}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(Running)" IDRETRY retry
      Abort
    ${EndIf}
    FileClose $0
  ${EndIf}
!macroend

Function .onInit
  !insertmacro MUI_LANGDLL_DISPLAY
FunctionEnd

Section "$(SecApp)" SEC_APP
  SectionIn RO
  !insertmacro CheckRunning
  SetOutPath "$INSTDIR"
  ${IfNot} ${FileExists} "$INSTDIR\${APPEXE}"
    ; A wildcard can match "." and ".." even in an empty directory.
    FindFirst $0 $1 "$INSTDIR\*"
    ${DoWhile} $1 != ""
      ${If} $1 != "."
      ${AndIf} $1 != ".."
        FindClose $0
        MessageBox MB_ICONSTOP|MB_OK "Выберите пустую папку для установки Kovrelon Studio."
        Abort
      ${EndIf}
      FindNext $0 $1
    ${Loop}
    FindClose $0
  ${EndIf}
  File /r "${SRCDIR}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\${APPEXE}" 0
  CreateShortcut "$SMPROGRAMS\${APPNAME}\Uninstall ${APPNAME}.lnk" "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "Software\KovrelonStudio" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "Kovrelon Studio"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${APPEXE}"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" "$0"
SectionEnd

Section "$(SecDesk)" SEC_DESK
  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\${APPEXE}" 0
SectionEnd

Section "un.${APPNAME}" UNSEC_APP
  SectionIn RO
  !insertmacro CheckRunning
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  !include "${UNINSTALL_LIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "Software\KovrelonStudio"
SectionEnd

; Off by default: chats, projects index, memory and settings are kept.
; Project folders chosen by the user are never touched.
Section /o "un.$(SecUnData)" UNSEC_DATA
  RMDir /r "$APPDATA\${APPNAME}"
SectionEnd
