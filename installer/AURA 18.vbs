' AURA 18 launcher (installed copy).
' Starts the server in the background if it is not running yet, waits until it answers,
' then opens the app in its own window. "/server-only" = start the server, open nothing.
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
serverJs = appDir & "\app\server\dist\index.js"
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

  waited = 0
  Do While Not IsUp()
    WScript.Sleep 500
    waited = waited + 1
    If waited > 40 Then
      MsgBox "AURA 18 non si è avviato entro 20 secondi." & vbCrLf & vbCrLf & _
             "Dettagli nel file:" & vbCrLf & logFile, vbExclamation, "AURA 18"
      WScript.Quit 1
    End If
  Loop
End If

If Not serverOnly Then OpenApp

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
