; Magic Download — Standard Windows GUI Installer (Inno Setup 6)
#ifndef AppVersion
  #define AppVersion "1.54"
#endif
#ifndef AppSourceDir
  #define AppSourceDir "..\app"
#endif
#ifndef OutputDir
  #define OutputDir "E:\ai作品"
#endif
#ifndef OutputBaseFilename
  #define OutputBaseFilename "Magic-Download-Windows-v" + AppVersion + "-Setup"
#endif
#ifndef UseChineseIsl
  #define UseChineseIsl 0
#endif

[Setup]
AppId={{9A7E4C2F-8D31-4B6A-B92E-4F1D7C2A1540}
AppName=Magic Download
AppVerName=Magic Download v{#AppVersion}
AppVersion={#AppVersion}
AppPublisher=Magic Download
AppPublisherURL=https://github.com/xfkw/Magic-Download
AppSupportURL=https://github.com/xfkw/Magic-Download/issues
AppUpdatesURL=https://github.com/xfkw/Magic-Download/releases
DefaultDirName={localappdata}\Magic Download
DefaultGroupName=Magic Download
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
AllowNoIcons=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile={#AppSourceDir}\app.ico
UninstallDisplayIcon={app}\Magic Download.exe
UninstallDisplayName=Magic Download 魔法下载器
VersionInfoVersion={#AppVersion}.0.0
VersionInfoProductName=Magic Download
VersionInfoProductVersion={#AppVersion}
VersionInfoDescription=Magic Download Setup
WizardStyle=modern
Compression=lzma2/fast
SolidCompression=yes
CloseApplications=force
RestartApplications=no
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBaseFilename}

[Languages]
#if UseChineseIsl == "1"
Name: "chinesesimplified"; MessagesFile: "ChineseSimplified.isl"
#else
Name: "english"; MessagesFile: "compiler:Default.isl"
#endif

[CustomMessages]
LaunchApp=立即启动 Magic Download
DesktopIconDesc=创建桌面快捷方式
UninstallShortcutName=卸载 Magic Download

[Tasks]
Name: "desktopicon"; Description: "{cm:DesktopIconDesc}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#AppSourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Magic Download\Magic Download"; Filename: "{app}\Magic Download.exe"
Name: "{autoprograms}\Magic Download\{cm:UninstallShortcutName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Magic Download"; Filename: "{app}\Magic Download.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Magic Download.exe"; Description: "{cm:LaunchApp}"; Flags: nowait postinstall skipifsilent

[Code]
procedure StopRunningApp();
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{cmd}'), '/C taskkill /F /IM "Magic Download.exe" /T >NUL 2>&1', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec(ExpandConstant('{cmd}'), '/C taskkill /F /IM "叮咚下载器.exe" /T >NUL 2>&1', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(500);
end;

procedure ClearStaleGpuCaches();
var
  AppDataRoot: String;
begin
  AppDataRoot := ExpandConstant('{userappdata}\Magic Download');
  if DirExists(AppDataRoot) then
  begin
    DelTree(AppDataRoot + '\GPUCache', True, True, True);
    DelTree(AppDataRoot + '\DawnGraphiteCache', True, True, True);
    DelTree(AppDataRoot + '\DawnWebGPUCache', True, True, True);
    DelTree(AppDataRoot + '\Code Cache', True, True, True);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopRunningApp();
  ClearStaleGpuCaches();
  Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
  begin
    StopRunningApp();
  end;
end;
