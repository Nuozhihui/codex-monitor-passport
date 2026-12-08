param([switch]$Remove)
$ErrorActionPreference='Stop'
$monitorRoot=Split-Path -Parent $PSScriptRoot
$startup=[Environment]::GetFolderPath('Startup')
$shortcutPath=Join-Path $startup 'Codex Monitor.lnk'
if($Remove){if(Test-Path -LiteralPath $shortcutPath){Remove-Item -LiteralPath $shortcutPath};Write-Host 'Autostart removed.';exit 0}
$shell=New-Object -ComObject WScript.Shell
$shortcut=$shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$shortcut.Arguments='-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -STA -File "'+(Join-Path $PSScriptRoot 'tray.ps1')+'"'
$shortcut.WorkingDirectory=$monitorRoot
$shortcut.WindowStyle=7
$shortcut.Save()
Write-Host 'Autostart enabled for this Windows user.'
