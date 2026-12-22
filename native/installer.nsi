Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
Name "Power Search 1.0"
OutFile "..\release\native-v1.0.0\PowerSearch-Setup-1.0.0.exe"
InstallDir "$LOCALAPPDATA\Programs\PowerSearch"
InstallDirRegKey HKCU "Software\AVI\PowerSearch" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "AVI'S HOME"
Icon "..\src\assets\icon.ico"
UninstallIcon "..\src\assets\icon.ico"
!define MUI_ABORTWARNING
!define MUI_ICON "..\src\assets\icon.ico"
!define MUI_UNICON "..\src\assets\icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\PowerSearch.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "..\LICENSE.txt"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Function .onInit
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${If} $0 < 394254
    MessageBox MB_OK|MB_ICONINFORMATION "Power Search needs Microsoft .NET Framework 4.6.1 or later. Install it from Microsoft's website, then run this setup again. Windows 7 requires Service Pack 1."
    Abort
  ${EndIf}
  StrCpy $1 0
  wait_for_app:
    FindWindow $0 "" "Power Search"
    ${If} $0 != 0
      IntOp $1 $1 + 1
      ${If} $1 < 30
        Sleep 1000
        Goto wait_for_app
      ${EndIf}
      MessageBox MB_OK|MB_ICONINFORMATION "Quit Power Search from its tray icon, then run setup again. Your settings will be preserved."
      Abort
    ${EndIf}
FunctionEnd
Section "Power Search"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File /r "..\release\native-v1.0.0\app\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Power Search"
  CreateShortcut "$SMPROGRAMS\Power Search\Power Search.lnk" "$INSTDIR\PowerSearch.exe"
  CreateShortcut "$DESKTOP\Power Search.lnk" "$INSTDIR\PowerSearch.exe"
  WriteRegStr HKCU "Software\AVI\PowerSearch" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PowerSearchNative" "DisplayName" "Power Search"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PowerSearchNative" "DisplayVersion" "1.0.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PowerSearchNative" "Publisher" "AVI'S HOME"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PowerSearchNative" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PowerSearchNative" "DisplayIcon" "$INSTDIR\PowerSearch.exe"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PowerSearchNative" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PowerSearchNative" "NoRepair" 1
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  FindWindow $0 "" "Power Search"
  ${If} $0 != 0
    MessageBox MB_OK "Quit Power Search from the tray before uninstalling."
    Abort
  ${EndIf}
  Delete "$DESKTOP\Power Search.lnk"
  Delete "$SMPROGRAMS\Power Search\Power Search.lnk"
  RMDir "$SMPROGRAMS\Power Search"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "PowerSearch"
  DeleteRegKey HKCU "Software\AVI\PowerSearch"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PowerSearchNative"
  ; Only packaged files are removed; do not recursively remove user-selected directories.
  Delete "$INSTDIR\*.dll"
  Delete "$INSTDIR\PowerSearch.exe"
  Delete "$INSTDIR\PowerSearch.exe.config"
  Delete "$INSTDIR\PowerSearch.pdb"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\NATIVE-NOTICES.txt"
  Delete "$INSTDIR\PRIVACY.md"
  Delete "$INSTDIR\licenses\*"
  RMDir "$INSTDIR\licenses"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
