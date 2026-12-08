#define MyAppName "Video-DNL"
#ifndef MyAppVersion
  #define MyAppVersion "0.2.4"
#endif
#ifndef OutputDir
  #define OutputDir "..\..\dist"
#endif

[Setup]
AppId={{C66D1B44-009D-4D05-84A9-225BCF775E7A}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppName}
DefaultDirName={code:GetDefaultDir}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
AllowNoIcons=yes
UsePreviousAppDir=no
OutputDir={#OutputDir}
OutputBaseFilename=Video-DNL-Setup-{#MyAppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\..\extension\icons\video-dnl.ico
UninstallDisplayIcon={app}\extension\icons\video-dnl.ico
UninstallDisplayName={#MyAppName}
LicenseFile=..\..\LICENSE
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
LanguageDetectionMethod=none
ShowLanguageDialog=no

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Files]
Source: "..\payload\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "stop-helper.ps1"; DestDir: "{tmp}"; Flags: dontcopy

[Icons]
Name: "{group}\Открыть страницу расширений"; Filename: "{app}\open-browser.cmd"; Parameters: "chrome"
Name: "{group}\Папка расширения"; Filename: "{app}\extension"
Name: "{group}\Удалить Video-DNL"; Filename: "{uninstallexe}"

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\register-host.ps1"" -InstallDir ""{app}"""; StatusMsg: "Регистрация помощника Video-DNL..."; Flags: runhidden waituntilterminated
Filename: "{app}\open-browser.cmd"; Parameters: "chrome"; Description: "Открыть chrome://extensions в Google Chrome"; Flags: postinstall nowait skipifsilent
Filename: "{app}\open-browser.cmd"; Parameters: "yandex"; Description: "Открыть chrome://extensions в Яндекс Браузере"; Flags: postinstall nowait skipifsilent
Filename: "{app}\extension"; Description: "Открыть папку расширения"; Flags: postinstall shellexec nowait skipifsilent

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\register-host.ps1"" -Uninstall -InstallDir ""{app}"""; Flags: runhidden; RunOnceId: "RemoveVideoDNLHost"

[UninstallDelete]
Type: files; Name: "{app}\native-manifest.json"
Type: filesandordirs; Name: "{app}\helper\python\__pycache__"

[Code]
function GetDefaultDir(Param: String): String;
var
  PreviousDir: String;
begin
  if RegQueryStringValue(
       HKCU,
       'Software\Microsoft\Windows\CurrentVersion\Uninstall\{C66D1B44-009D-4D05-84A9-225BCF775E7A}_is1',
       'InstallLocation',
       PreviousDir) then
  begin
    if (PreviousDir <> '') and FileExists(AddBackslash(PreviousDir) + 'helper\run-helper.cmd') then
    begin
      Result := PreviousDir;
      exit;
    end;
  end;

  if DirExists('C:\') then
    Result := 'C:\Apps\Video-DNL'
  else
    Result := 'D:\Apps\Video-DNL';
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  ScriptPath: String;
begin
  Result := '';
  ExtractTemporaryFile('stop-helper.ps1');
  ScriptPath := ExpandConstant('{tmp}\stop-helper.ps1');
  Exec(
    'powershell.exe',
    '-NoProfile -ExecutionPolicy Bypass -File "' + ScriptPath + '" -InstallDir "' + ExpandConstant('{app}') + '"',
    '',
    SW_HIDE,
    ewWaitUntilTerminated,
    ResultCode
  );
end;



