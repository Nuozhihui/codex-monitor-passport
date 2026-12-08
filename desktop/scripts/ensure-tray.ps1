param([int]$Port=3210,[string]$DataDir='')
$ErrorActionPreference='Stop'
$monitorRoot=Split-Path -Parent $PSScriptRoot
if($env:MONITOR_NO_TRAY -eq '1'){return}
if(!$DataDir){$DataDir=if($env:MONITOR_DATA_DIR){$env:MONITOR_DATA_DIR}else{Join-Path $monitorRoot 'data'}}
$trayScript=Join-Path $PSScriptRoot 'tray.ps1'
$trayArguments='-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -STA -File "'+$trayScript+'" -Attach -Port '+$Port+' -DataDir "'+$DataDir+'"'
Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList $trayArguments -WorkingDirectory $monitorRoot -WindowStyle Hidden | Out-Null
