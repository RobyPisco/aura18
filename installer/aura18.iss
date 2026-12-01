; AURA 18 installer (Inno Setup 6). Built by scripts/build-installer.mjs, which passes:
;   /DAppVersion=x.y.z  /DStageDir=<release\stage>  /DOutDir=<release>
; Data (PIN, devices, mixes, profiles) lives in %APPDATA%\AURA 18 and is never removed.
; Saved as UTF-8 WITH BOM: Inno Setup needs it to read the accented letters correctly.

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
; The language of Windows is proposed; the user can change it
ShowLanguageDialog=auto

[Languages]
Name: "it"; MessagesFile: "compiler:Languages\Italian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[CustomMessages]
it.TaskDesktop=Crea un'icona sul Desktop
en.TaskDesktop=Create a Desktop icon
es.TaskDesktop=Crear un icono en el Escritorio
it.GroupIcons=Icone:
en.GroupIcons=Icons:
es.GroupIcons=Iconos:
it.TaskAutostart=Avvia AURA 18 all'accensione del PC
en.TaskAutostart=Start AURA 18 when the PC starts
es.TaskAutostart=Iniciar AURA 18 al encender el PC
it.GroupStart=Avvio:
en.GroupStart=Startup:
es.GroupStart=Inicio:
it.CommentStart=Avvia AURA 18 e apri l'app
en.CommentStart=Start AURA 18 and open the app
es.CommentStart=Inicia AURA 18 y abre la app
it.IconStop=Ferma AURA 18
en.IconStop=Stop AURA 18
es.IconStop=Detener AURA 18
it.CommentStop=Ferma il server di AURA 18
en.CommentStop=Stop the AURA 18 server
es.CommentStop=Detiene el servidor de AURA 18
it.IconData=Cartella dei dati di AURA 18
en.IconData=AURA 18 data folder
es.IconData=Carpeta de datos de AURA 18
it.IconUninstall=Disinstalla AURA 18
en.IconUninstall=Uninstall AURA 18
es.IconUninstall=Desinstalar AURA 18
it.Firewall=Regola del firewall per i telefoni della band...
en.Firewall=Firewall rule for the band's phones...
es.Firewall=Regla del firewall para los teléfonos de la banda...
it.RunNow=Avvia AURA 18 adesso
en.RunNow=Start AURA 18 now
es.RunNow=Iniciar AURA 18 ahora
it.DriverTitle=Driver audio Behringer
en.DriverTitle=Behringer audio driver
es.DriverTitle=Driver de audio de Behringer
it.DriverSubtitle=Serve per le basi e per registrare dal mixer
en.DriverSubtitle=Needed for backing tracks and for recording from the mixer
es.DriverSubtitle=Necesario para las pistas y para grabar desde el mezclador
it.DriverText=Su questo computer non è installato il driver "BEHRINGER X-AIR USB Audio Driver".%n%nSenza il driver AURA 18 controlla comunque il mixer in rete, ma non può suonare le basi né registrare dalla porta USB dell'XR18.%n%nScaricalo dalla pagina ufficiale dell'XR18 (sezione Downloads, "X-AIR USB Audio Driver"), installalo e collega il mixer al PC con il cavo USB.%n%nPuoi farlo anche dopo: l'installazione di AURA 18 può continuare.
en.DriverText=The "BEHRINGER X-AIR USB Audio Driver" is not installed on this computer.%n%nWithout it AURA 18 still controls the mixer over the network, but it cannot play backing tracks or record from the XR18's USB port.%n%nDownload it from the official XR18 page (Downloads section, "X-AIR USB Audio Driver"), install it and connect the mixer to the PC with the USB cable.%n%nYou can do it later too: the AURA 18 setup can go on.
es.DriverText=En este ordenador no está instalado el driver "BEHRINGER X-AIR USB Audio Driver".%n%nSin él AURA 18 controla igualmente el mezclador por la red, pero no puede reproducir las pistas ni grabar desde el puerto USB del XR18.%n%nDescárgalo de la página oficial del XR18 (sección Downloads, "X-AIR USB Audio Driver"), instálalo y conecta el mezclador al PC con el cable USB.%n%nTambién puedes hacerlo después: la instalación de AURA 18 puede continuar.
it.DriverButton=Apri la pagina del driver
en.DriverButton=Open the driver page
es.DriverButton=Abrir la página del driver

[Tasks]
Name: "desktopicon"; Description: "{cm:TaskDesktop}"; GroupDescription: "{cm:GroupIcons}"
Name: "autostart"; Description: "{cm:TaskAutostart}"; GroupDescription: "{cm:GroupStart}"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\AURA 18"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\AURA 18.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\aura18.ico"; Comment: "{cm:CommentStart}"
Name: "{group}\{cm:IconStop}"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Ferma AURA 18.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\aura18.ico"; Comment: "{cm:CommentStop}"
Name: "{group}\{cm:IconData}"; Filename: "{userappdata}\AURA 18"
Name: "{group}\{cm:IconUninstall}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\AURA 18"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\AURA 18.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\aura18.ico"; Tasks: desktopicon
Name: "{autostartup}\AURA 18"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\AURA 18.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\aura18.ico"; Tasks: autostart

[Run]
; Phones on the stage Wi-Fi must reach the server (TCP 3018) and the mixer must answer (UDP):
; one rule for the node.exe shipped with AURA 18. "public" too: stage routers are often
; detected as public networks. Access is still protected by the band PIN.
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""AURA 18"""; Flags: runhidden; Check: IsAdminInstallMode
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""AURA 18"" dir=in action=allow program=""{app}\node\node.exe"" enable=yes profile=private,public,domain"; Flags: runhidden; Check: IsAdminInstallMode; StatusMsg: "{cm:Firewall}"
Filename: "{sys}\wscript.exe"; Parameters: """{app}\AURA 18.vbs"""; Description: "{cm:RunNow}"; Flags: postinstall nowait skipifsilent

[UninstallRun]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\Ferma AURA 18.vbs"" /quiet"; Flags: runhidden waituntilterminated; RunOnceId: "StopAura18"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""AURA 18"""; Flags: runhidden; RunOnceId: "Aura18Firewall"

[Code]
const
  DriverUrl = 'https://www.behringer.com/products/0605-AAD';
  UninstallKey = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall';

var
  DriverPage: TOutputMsgWizardPage;

// The Behringer driver registers itself as "BEHRINGER X-AIR USB Audio Driver vX.Y"
function HasXAirDriverIn(RootKey: Integer): Boolean;
var
  Names: TArrayOfString;
  I: Integer;
  Name: String;
begin
  Result := False;
  if RegGetSubkeyNames(RootKey, UninstallKey, Names) then
    for I := 0 to GetArrayLength(Names) - 1 do
      if RegQueryStringValue(RootKey, UninstallKey + '\' + Names[I], 'DisplayName', Name) then
        if (Pos('X-AIR', Uppercase(Name)) > 0) and (Pos('DRIVER', Uppercase(Name)) > 0) then
        begin
          Result := True;
          Exit;
        end;
end;

function XAirDriverInstalled(): Boolean;
begin
  Result := HasXAirDriverIn(HKLM32) or HasXAirDriverIn(HKCU);
  if (not Result) and IsWin64 then
    Result := HasXAirDriverIn(HKLM64);
end;

procedure OpenDriverPage(Sender: TObject);
var
  ErrorCode: Integer;
begin
  ShellExecAsOriginalUser('open', DriverUrl, '', '', SW_SHOWNORMAL, ewNoWait, ErrorCode);
end;

// A page shown only when the driver is missing: AURA 18 still installs either way
procedure InitializeWizard();
var
  Button: TNewButton;
begin
  DriverPage := CreateOutputMsgPage(wpWelcome, CustomMessage('DriverTitle'), CustomMessage('DriverSubtitle'), CustomMessage('DriverText'));
  Button := TNewButton.Create(DriverPage);
  Button.Parent := DriverPage.Surface;
  Button.Caption := CustomMessage('DriverButton');
  Button.Width := ScaleX(240);
  Button.Height := ScaleY(28);
  Button.Left := 0;
  Button.Top := DriverPage.Surface.Height - Button.Height - ScaleY(4);
  Button.OnClick := @OpenDriverPage;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = DriverPage.ID) and XAirDriverInstalled();
end;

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