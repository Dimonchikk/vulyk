; Встановлювач «Вулика». Збирається командою installer\build.ps1
[Setup]
AppId={{6E0B0B53-2C0D-4B7C-9B2E-5F1B7A4C8D21}
AppName=Вулик
AppVersion={#Version}
AppVerName=Вулик {#Version}
AppPublisher=Dimonchikk
AppPublisherURL=https://github.com/Dimonchikk/vulyk
VersionInfoVersion={#Version}
DefaultDirName={localappdata}\Programs\Vulyk
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\build
OutputBaseFilename=Vulyk-setup
SetupIconFile=vulyk.ico
UninstallDisplayIcon={app}\Vulyk.exe
WizardStyle=modern
WizardImageFile=wizard.bmp
WizardSmallImageFile=wizard-small.bmp
Compression=lzma2/ultra64
SolidCompression=yes
CloseApplications=no

[Languages]
Name: "uk"; MessagesFile: "compiler:Languages\Ukrainian.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[InstallDelete]
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\node"

[Files]
Source: "..\build\Vulyk\*"; DestDir: "{app}"; Excludes: "*.map,*.d.ts,*.d.mts,*.d.cts"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userprograms}\Вулик"; Filename: "{app}\Vulyk.exe"
Name: "{userdesktop}\Вулик"; Filename: "{app}\Vulyk.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Vulyk.exe"; Description: "{cm:LaunchProgram,Вулик}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\Vulyk.exe"; Parameters: "--updated"; Flags: nowait; Check: Updating

[Code]
// Кнопка «Оновити» запускає встановлювач із /VULYK=1: тоді програму треба відкрити знову.
function Updating: Boolean;
begin
  Result := ExpandConstant('{param:VULYK|0}') = '1';
end;

procedure Quit;
var Code: Integer;
begin
  if FileExists(ExpandConstant('{app}\Vulyk.exe')) then
    Exec(ExpandConstant('{app}\Vulyk.exe'), '--quit', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Quit;
  Result := '';
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var Data: String;
begin
  if Step = usUninstall then Quit;
  Data := ExpandConstant('{localappdata}\Vulyk');
  if (Step = usPostUninstall) and DirExists(Data) and not UninstallSilent then
    if MsgBox('Видалити також ваші завдання, результати й налаштування «Вулика»? Відновити їх не вийде.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      DelTree(Data, True, True, True);
end;
