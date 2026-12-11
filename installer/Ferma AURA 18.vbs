' Stops the AURA 18 server of THIS installation (only the node.exe shipped with it,
' never other Node programs). Kept as UTF-8 here; the installer build ships it as UTF-16 (what Windows Script Host reads). "/quiet" = no message (used by the uninstaller and updates).
Option Explicit

Dim fso, appDir, nodeExe, wmi, procs, p, stopped, quiet, i
Set fso = CreateObject("Scripting.FileSystemObject")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = LCase(appDir & "\node\node.exe")

quiet = False
For i = 0 To WScript.Arguments.Count - 1
  If LCase(WScript.Arguments(i)) = "/quiet" Then quiet = True
Next

stopped = 0
Set wmi = GetObject("winmgmts:\\.\root\cimv2")
' The supervisor first (it would restart the server), then the server
StopNode True
StopNode False

If Not quiet Then
  If stopped > 0 Then
    MsgBox Pick("AURA 18 è stato fermato.", "AURA 18 se ha detenido.", "AURA 18 has been stopped."), vbInformation, "AURA 18"
  Else
    MsgBox Pick("AURA 18 non era in esecuzione.", "AURA 18 no se estaba ejecutando.", "AURA 18 was not running."), vbInformation, "AURA 18"
  End If
End If

' Text in the language of Windows (Italian, Spanish, otherwise English)
Function Pick(it, es, en)
  Dim lang
  lang = GetLocale() And &H3FF
  If lang = &H10 Then
    Pick = it
  ElseIf lang = &H0A Then
    Pick = es
  Else
    Pick = en
  End If
End Function

Sub StopNode(supervisorOnly)
  Dim isSup
  Set procs = wmi.ExecQuery("SELECT * FROM Win32_Process WHERE Name = 'node.exe'")
  For Each p In procs
    If Not IsNull(p.ExecutablePath) Then
      If LCase(p.ExecutablePath) = nodeExe Then
        isSup = False
        If Not IsNull(p.CommandLine) Then isSup = (InStr(1, p.CommandLine, "supervisor.js", vbTextCompare) > 0)
        If isSup = supervisorOnly Then
          p.Terminate
          If Not isSup Then stopped = stopped + 1
        End If
      End If
    End If
  Next
End Sub
