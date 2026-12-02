Option Explicit
Dim fs, shell, command, argument, index, logPath
If WScript.Arguments.Count < 3 Or WScript.Arguments.Count > 4 Then WScript.Quit 2
Set fs = CreateObject("Scripting.FileSystemObject")
command = ""
For index = 0 To 2
  argument = WScript.Arguments(index)
  If InStr(argument, Chr(34)) > 0 Or InStr(argument, "%") > 0 Or InStr(argument, vbCr) > 0 Or InStr(argument, vbLf) > 0 Then WScript.Quit 2
  If Not fs.FileExists(argument) Then WScript.Quit 3
  If index = 2 Then command = command & " --config"
  command = command & " " & Chr(34) & argument & Chr(34)
Next
If WScript.Arguments.Count = 4 Then
  If WScript.Arguments(3) <> "--check" Then WScript.Quit 2
  WScript.Quit 0
End If
Set shell = CreateObject("WScript.Shell")
logPath = fs.BuildPath(fs.GetParentFolderName(WScript.Arguments(2)), "launcher.log")
If fs.FileExists(logPath) Then
  If fs.GetFile(logPath).Size > 2097152 Then
    If fs.FileExists(logPath & ".previous") Then fs.DeleteFile logPath & ".previous"
    fs.MoveFile logPath, logPath & ".previous"
  End If
End If
command = Chr(34) & shell.ExpandEnvironmentStrings("%ComSpec%") & Chr(34) & " /d /s /v:off /c " & Chr(34) & Trim(command) & " >> " & Chr(34) & logPath & Chr(34) & " 2>&1" & Chr(34)
WScript.Quit shell.Run(Trim(command), 0, True)
