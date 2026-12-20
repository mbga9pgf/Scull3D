; Scull3D — Windows 10/11 (x64) NSIS Installer Script
; Optimized for Concept2 PM3/PM4/PM5 USB + DirectX 11 (Ryzen 9 3900X + NVIDIA GTX 1650)

Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "Scull3D"
!define APP_VERSION "1.2.0"
!define APP_PUBLISHER "Scull3D Rowing"
!define APP_EXE "Scull3D.exe"
!define UNINSTALL_REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Scull3D"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "../release/Scull3D-Setup-${APP_VERSION}-win64.exe"
InstallDir "$LOCALAPPDATA\Programs\Scull3D"
InstallDirRegKey HKCU "${UNINSTALL_REG_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor zlib

; Custom Funky Scull3D Icons
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch ${APP_NAME} now"

; Installer Pages
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

; Uninstaller Pages
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

; ============================================================================
; Core Application Files (Required)
; ============================================================================
Section "!${APP_NAME} Core Application (Required)" SecCore
  SectionIn RO
  SetOutPath "$INSTDIR"

  ; Gracefully close any running Scull3D process before replacing files (prevents locked-file error on upgrades)
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}"'
  Sleep 500

  ; Package entire Electron win-unpacked x64 runtime + Scull3D dist bundle
  File /r "../release/win-unpacked\*.*"
  ; Copy standalone multi-res icon for Windows Desktop & Start Menu shortcuts
  File "icon.ico"

  ; Start Menu Shortcuts
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\icon.ico" 0

  ; Write Uninstaller & Windows 10 Add/Remove Programs Registration
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayName" "${APP_NAME} — Concept2 PM3/PM4/PM5 3D Rowing"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "EstimatedSize" "$0"
SectionEnd

; ============================================================================
; Windows Desktop Shortcut (Checked & Installed by Default!)
; ============================================================================
Section "Desktop Shortcut" SecDesktop
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
SectionEnd

; Component Descriptions
!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} "Installs Scull3D (DirectX 11 hardware-accelerated desktop app with Concept2 PM3/PM4/PM5 USB HID, Heart Rate Monitor, 20 training programmes, and local + Google Drive backup)."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "Creates a Scull3D shortcut with the custom logo on your Windows Desktop (recommended)."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; ============================================================================
; Uninstaller (Preserves %APPDATA%\Scull3D user workouts & crash logs!)
; ============================================================================
Section "Uninstall"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APP_NAME}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTALL_REG_KEY}"
SectionEnd
