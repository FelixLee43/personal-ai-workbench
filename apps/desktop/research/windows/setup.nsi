Unicode True
RequestExecutionLevel user
Name "科研工作台"
Caption "科研工作台 · 安装试用版"
OutFile "ResearchWorkbench-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\ResearchWorkbench"
SetCompressor /SOLID lzma
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "WordFunc.nsh"
!define APPVERSION "0.9.0"
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PersonalResearchWorkbench"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\ResearchWorkbench.exe"
!define MUI_FINISHPAGE_RUN_TEXT "打开科研工作台"
!define MUI_WELCOMEPAGE_TEXT "仅为当前用户安装。启动时读取本机配置的科研资料，使用已安装的 WebView2 和 Codex，不更改科研文件或账户。$\r$\n$\r$\n关闭窗口会保留托盘后台。默认不随登录启动，可在托盘菜单启用。安装前请先退出旧版托盘。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
Var TestOnly

Function .onInit
  StrCpy $TestOnly "0"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/TEST" $R1
  ${IfNot} ${Errors}
    StrCpy $TestOnly "1"
  ${EndIf}
FunctionEnd

Section
  SetShellVarContext current
  ${If} $TestOnly == "1"
  ${AndIf} $INSTDIR == "$LOCALAPPDATA\Programs\ResearchWorkbench"
    SetErrorLevel 5
    Abort
  ${EndIf}
  ${If} $TestOnly == "0"
    ReadRegStr $2 HKCU "${APPKEY}" "InstallLocation"
    ReadRegStr $3 HKCU "${APPKEY}" "DisplayVersion"
    ${If} $2 != ""
    ${AndIf} $2 != $INSTDIR
      MessageBox MB_ICONSTOP "已有科研工作台安装在 $2。请从该位置升级，避免并存两个安装版本。" /SD IDOK
      SetErrorLevel 7
      Abort
    ${EndIf}
    ${If} $3 != ""
      ${VersionCompare} "$3" "${APPVERSION}" $4
      ${If} $4 == "1"
        MessageBox MB_ICONSTOP "本机已经安装较新版本 $3。" /SD IDOK
        SetErrorLevel 8
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
  IfFileExists "$INSTDIR\workbench-install.ini" previous
  IfFileExists "$INSTDIR\*.*" foreign install
  foreign:
    MessageBox MB_ICONSTOP "安装目录含有其他文件，请选择空目录。" /SD IDOK
    SetErrorLevel 5
    Abort
  previous:
    ReadINIStr $0 "$INSTDIR\workbench-install.ini" "install" "test"
    StrCmp $0 $TestOnly 0 foreign
    ExecWait '"$INSTDIR\ResearchWorkbench.exe" --status' $1
    ${If} $1 != 3
      MessageBox MB_ICONEXCLAMATION "请先从托盘退出科研工作台。" /SD IDOK
      SetErrorLevel 6
      Abort
    ${EndIf}
  install:
    SetOutPath "$INSTDIR"
    File "ResearchWorkbench.exe"
    File /oname=Workbench.ico "icon.ico"
    File "research.node"
    File "resident.mjs"
    File "WorkbenchHost.exe"
    File "Node-LICENSE.txt"
    File "ThirdParty.txt"
    File "使用说明.txt"
    WriteINIStr "$INSTDIR\workbench-install.ini" "install" "test" $TestOnly
    WriteINIStr "$INSTDIR\workbench-install.ini" "install" "version" "${APPVERSION}"
    WriteUninstaller "$INSTDIR\Uninstall.exe"
    ${If} $TestOnly == "0"
      CreateShortcut "$SMPROGRAMS\科研工作台.lnk" "$INSTDIR\ResearchWorkbench.exe" "" "$INSTDIR\Workbench.ico" 0
      CreateShortcut "$DESKTOP\科研工作台.lnk" "$INSTDIR\ResearchWorkbench.exe" "" "$INSTDIR\Workbench.ico" 0
      WriteRegStr HKCU "${APPKEY}" "DisplayName" "科研工作台"
      WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${APPVERSION}"
      WriteRegStr HKCU "${APPKEY}" "DisplayIcon" "$INSTDIR\ResearchWorkbench.exe"
      WriteRegStr HKCU "${APPKEY}" "InstallLocation" "$INSTDIR"
      WriteRegStr HKCU "${APPKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
      WriteRegDWORD HKCU "${APPKEY}" "NoModify" 1
      WriteRegDWORD HKCU "${APPKEY}" "NoRepair" 1
    ${EndIf}
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ReadINIStr $0 "$INSTDIR\workbench-install.ini" "install" "test"
  ${If} $0 == "0"
    ExecWait '"$INSTDIR\ResearchWorkbench.exe" --status' $1
    ${If} $1 != 3
      MessageBox MB_ICONEXCLAMATION "请先保存、关闭所有窗口并退出托盘。" /SD IDOK
      SetErrorLevel 6
      Abort
    ${EndIf}
    ReadRegStr $2 HKCU "${APPKEY}" "InstallLocation"
    ${If} $2 == $INSTDIR
      Delete "$SMPROGRAMS\科研工作台.lnk"
      Delete "$DESKTOP\科研工作台.lnk"
      DeleteRegKey HKCU "${APPKEY}"
      ReadRegStr $3 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ResearchWorkbench"
      ${If} $3 == '"$INSTDIR\ResearchWorkbench.exe" --background'
        DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ResearchWorkbench"
      ${EndIf}
    ${EndIf}
  ${ElseIf} $0 != "1"
    SetErrorLevel 5
    Abort
  ${EndIf}
  Delete "$INSTDIR\ResearchWorkbench.exe"
  Delete "$INSTDIR\Workbench.ico"
  Delete "$INSTDIR\Reader.exe"
  Delete "$INSTDIR\resident.mjs"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\WorkbenchHost.exe"
  Delete "$INSTDIR\research.node"
  Delete "$INSTDIR\Node-LICENSE.txt"
  Delete "$INSTDIR\ThirdParty.txt"
  Delete "$INSTDIR\使用说明.txt"
  Delete "$INSTDIR\workbench-install.ini"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
