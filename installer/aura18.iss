; AURA 18 installer (Inno Setup 6). Built by scripts/build-installer.mjs, which passes:
;   /DAppVersion=x.y.z  /DStageDir=<release\stage>  /DOutDir=<release>
; Data (PIN, devices, mixes, profiles) lives in %APPDATA%\AURA 18 and is never removed.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{6F1B6C2E-5A7D-4E58-9B7A-A18A18A18A18}
AppName=AURA 18
AppVersion={#AppVersion}
AppVerName=AURA 18 {#AppVersion}
AppPublisher=AURA 18
DefaultDirName={autopf}\AURA 18
DefaultGroupName=AURA 18
DisableProgramGroupPage=yes
OutputDir={#OutDir}
OutputBaseFilename=AURA18-Setup-{#AppVersion}
SetupIconFile={#StageDir}\aura18.ico
UninstallDisplayIcon={app}\aura18.ico
UninstallDisplayName=AURA 18
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Admin: needed for the firewall rule that lets the band's phones connect.
; "/CURRENTUSER" on the command line installs for the current user only (tests, no firewall).
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=commandline
CloseApplications=no

[Languages]
Name: "it"; MessagesFile: "compiler:Languages\Italian.isl"

[Tasks]
Name: "desktopicon"; Description: "Crea un'icona sul Desktop"; GroupDescription: "Icone:"
Name: "autostart"; Description: "Avvia AURA 18 all'accensione del PC"; GroupDescription: "Avvio:"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\AURA 18"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\AURA 18.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\aura18.ico"; Comment: "Avvia AURA 18 e apri l'app"
Name: "{group}\Ferma AURA 18"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Ferma AURA 18.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\aura18.ico"; Comment: "Ferma il server di AURA 18"
Name: "{group}\Cartella dei dati di AURA 18"; Filename: "{userappdata}\AURA 18"
Name: "{group}\Disinstalla AURA 18"; Filename: "{uninstallexe}"
Name: "{autodesktop}\AURA 18"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\AURA 18.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\aura18.ico"; Tasks: desktopicon
Name: "{autostartup}\AURA 18"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\AURA 18.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\aura18.ico"; Tasks: autostart

[Run]
; Phones on the stage Wi-Fi must reach the server (TCP 3018) and the mixer must answer (UDP):
; one rule for the node.exe shipped with AURA 18. "public" too: stage routers are often
; detected as public networks. Access is still protected by the band PIN.
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""AURA 18"""; Flags: runhidden; Check: IsAdminInstallMode
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""AURA 18"" dir=in action=allow program=""{app}\node\node.exe"" enable=yes profile=private,public,domain"; Flags: runhidden; Check: IsAdminInstallMode; StatusMsg: "Regola del firewall per i telefoni della band..."
Filename: "{sys}\wscript.exe"; Parameters: """{app}\AURA 18.vbs"""; Description: "Avvia AURA 18 adesso"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\Ferma AURA 18.vbs"" /quiet"; Flags: runhidden waituntilterminated; RunOnceId: "StopAura18"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""AURA 18"""; Flags: runhidden; RunOnceId: "Aura18Firewall"

[Code]
// Updating: stop the running server of a previous installation so its files can be replaced
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  if FileExists(ExpandConstant('{app}\Ferma AURA 18.vbs')) then
    Exec(ExpandConstant('{sys}\wscript.exe'), '"' + ExpandConstant('{app}\Ferma AURA 18.vbs') + '" /quiet',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssDone then
    Log('Dati di AURA 18: ' + ExpandConstant('{userappdata}\AURA 18'));
end;
