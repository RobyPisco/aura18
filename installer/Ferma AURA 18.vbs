' Stops the AURA 18 server of THIS installation (only the node.exe shipped with it,
' never other Node programs). "/quiet" = no message (used by the uninstaller and updates).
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
Set procs = wmi.ExecQuery("SELECT * FROM Win32_Process WHERE Name = 'node.exe'")
For Each p In procs
  If Not IsNull(p.ExecutablePath) Then
    If LCase(p.ExecutablePath) = nodeExe Then
      p.Terminate
      stopped = stopped + 1
    End If
  End If
Next

If Not quiet Then
  If stopped > 0 Then
    MsgBox "AURA 18 è stato fermato.", vbInformation, "AURA 18"
  Else
    MsgBox "AURA 18 non era in esecuzione.", vbInformation, "AURA 18"
  End If
End If
