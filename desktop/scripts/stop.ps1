param([string]$DataDir='')
$ErrorActionPreference='Stop'
$monitorRoot=Split-Path -Parent $PSScriptRoot
if(!$DataDir){$DataDir=if($env:MONITOR_DATA_DIR){$env:MONITOR_DATA_DIR}else{Join-Path $monitorRoot 'data'}}
$runtimeFile=Join-Path $DataDir 'runtime.json'
if(!(Test-Path -LiteralPath $runtimeFile)){Write-Host 'Monitor is not running.';return}
$runtime=Get-Content -LiteralPath $runtimeFile -Raw | ConvertFrom-Json
$monitorProcess=Get-CimInstance Win32_Process -Filter "ProcessId=$($runtime.pid)" -ErrorAction SilentlyContinue
if($monitorProcess -and $monitorProcess.Name -eq 'node.exe' -and $monitorProcess.CommandLine.Contains($monitorRoot)){
  Stop-Process -Id $runtime.pid
  Remove-Item -LiteralPath $runtimeFile -ErrorAction SilentlyContinue
  Write-Host 'Codex Monitor stopped. Codex is still running.'
}else{Write-Host 'No matching monitor process. Nothing was stopped.'}
