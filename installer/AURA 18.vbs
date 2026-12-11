' AURA 18 launcher (installed copy).
' One AURA per computer: if the server is already running (or still starting) it is not
' started again, and if its window is already open it is brought to the front instead of
' opening another one. "/server-only" = start the server, open nothing.
' Kept as UTF-8 here; scripts/build-installer.mjs ships it as UTF-16 (what Windows Script Host reads).
Option Explicit

Dim sh, fso, Q, appDir, dataDir, recDir, basiDir, nodeExe, serverJs, logFile, url, serverOnly, i, waited
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
Q = Chr(34)

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
dataDir = sh.ExpandEnvironmentStrings("%APPDATA%") & "\AURA 18\data"
recDir = sh.SpecialFolders("MyDocuments") & "\AURA 18\Registrazioni"
basiDir = sh.SpecialFolders("MyDocuments") & "\AURA 18\Basi"
nodeExe = appDir & "\node\node.exe"
' The supervisor starts the server and restarts it within a second if it crashes
serverJs = appDir & "\app\server\dist\supervisor.js"
logFile = dataDir & "\server.log"
url = "http://localhost:3018"

serverOnly = False
For i = 0 To WScript.Arguments.Count - 1
  If LCase(WScript.Arguments(i)) = "/server-only" Then serverOnly = True
Next

EnsureFolder dataDir
EnsureFolder recDir
EnsureFolder basiDir

If Not IsUp() Then
  ' Not answering yet: start it only if no copy of THIS installation is already starting
  If Not ServerProcessRunning() Then
    Dim env
    Set env = sh.Environment("PROCESS")
    ' Data lives in the user folder: Program Files is read-only and updates must not touch it
    env("AURA18_DATA_DIR") = dataDir
    env("AURA18_RECORDINGS_DIR") = recDir
    env("AURA18_BACKING_DIR") = basiDir
    env("PORT") = "3018"
    env("NODE_ENV") = "production"
    sh.CurrentDirectory = appDir & "\app\server"
    ' Hidden window; everything the server prints goes to server.log
    sh.Run "cmd /c " & Q & Q & nodeExe & Q & " " & Q & serverJs & Q & " > " & Q & logFile & Q & " 2>&1" & Q, 0, False
  End If

  waited = 0
  Do While Not IsUp()
    WScript.Sleep 500
    waited = waited + 1
    If waited > 40 Then
      MsgBox Msg("NotStarted") & vbCrLf & vbCrLf & Msg("Details") & vbCrLf & logFile, vbExclamation, "AURA 18"
      WScript.Quit 1
    End If
  Loop
End If

If Not serverOnly Then
  ' Window already open: bring it to the front (title "AURA 18 · ..."; the trailing space
  ' keeps a File Explorer window on the "AURA 18" folder from matching)
  If Not sh.AppActivate("AURA 18 ") Then OpenApp
End If

' ---------------------------------------------------------------------------

Function IsUp()
  Dim http
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 1000, 1000, 1000, 1000
  http.Open "GET", url & "/api/health", False
  http.Send
  IsUp = (Err.Number = 0 And http.Status = 200)
  On Error GoTo 0
End Function

' The node.exe shipped with this installation is running (never other Node programs)
Function ServerProcessRunning()
  Dim wmi, procs, p
  ServerProcessRunning = False
  Set wmi = GetObject("winmgmts:\\.\root\cimv2")
  Set procs = wmi.ExecQuery("SELECT ExecutablePath FROM Win32_Process WHERE Name = 'node.exe'")
  For Each p In procs
    If Not IsNull(p.ExecutablePath) Then
      If LCase(p.ExecutablePath) = LCase(nodeExe) Then ServerProcessRunning = True
    End If
  Next
End Function

Sub OpenApp()
  Dim edge, candidates, c
  candidates = Array( _
    sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe", _
    sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe")
  edge = ""
  For Each c In candidates
    If fso.FileExists(c) Then edge = c
  Next
  If edge <> "" Then
    ' Its own window, without the browser bar
    sh.Run Q & edge & Q & " --app=" & url & " --window-size=1440,900", 1, False
  Else
    sh.Run url, 1, False
  End If
End Sub

Sub EnsureFolder(p)
  If Not fso.FolderExists(p) Then
    EnsureFolder fso.GetParentFolderName(p)
    fso.CreateFolder p
  End If
End Sub

' Messages in the language of Windows (Italian, Spanish, otherwise English)
Function Msg(key)
  Dim lang
  lang = GetLocale() And &H3FF
  Select Case key
    Case "NotStarted"
      If lang = &H10 Then
        Msg = "AURA 18 non si è avviato entro 20 secondi."
      ElseIf lang = &H0A Then
        Msg = "AURA 18 no se ha iniciado en 20 segundos."
      Else
        Msg = "AURA 18 did not start within 20 seconds."
      End If
    Case "Details"
      If lang = &H10 Then
        Msg = "Dettagli nel file:"
      ElseIf lang = &H0A Then
        Msg = "Detalles en el archivo:"
      Else
        Msg = "Details in the file:"
      End If
  End Select
End Function