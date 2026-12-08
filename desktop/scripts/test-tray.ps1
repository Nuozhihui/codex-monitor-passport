$ErrorActionPreference='Stop'
$monitorRoot=Split-Path -Parent $PSScriptRoot
$dataDir=Join-Path $monitorRoot 'data'
$stateFile=Join-Path $dataDir 'tray.json'
function Wait-Tray([bool]$Running){
  for($attempt=0;$attempt -lt 60;$attempt++){
    if(Test-Path -LiteralPath $stateFile){
      try{$state=Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8|ConvertFrom-Json;$process=Get-Process -Id $state.pid -ErrorAction SilentlyContinue;if($process -and $state.running -eq $Running -and $state.iconVisible -and @($state.items|Where-Object name -eq 'startService').Count -eq 1){return $state}}catch{}
    }
    Start-Sleep -Milliseconds 250
  }
  throw "Tray did not reach expected running=$Running state."
}
& (Join-Path $PSScriptRoot 'start.ps1') -NoWindow
$first=Wait-Tray $true
& (Join-Path $PSScriptRoot 'start.ps1') -NoWindow
& (Join-Path $PSScriptRoot 'start.ps1') -NoWindow
Start-Sleep -Seconds 2
$repeated=Wait-Tray $true
if($first.pid -ne $repeated.pid){throw 'Repeated start replaced the tray instance.'}
$trayPath=Join-Path $PSScriptRoot 'tray.ps1'
$processes=@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'"|Where-Object{$_.CommandLine -and $_.CommandLine.Contains($trayPath) -and $_.CommandLine -notlike '*-SelfTest*'})
if($processes.Count -ne 1){throw "Expected one tray process, got $($processes.Count)."}
try{
  & (Join-Path $PSScriptRoot 'stop.ps1')
  $stopped=Wait-Tray $false
  $startAction=$stopped.items|Where-Object name -eq 'startService'
  if(!$startAction.enabled){throw 'Start action must be enabled when the service is stopped.'}
}finally{& (Join-Path $PSScriptRoot 'start.ps1') -NoWindow}
$restarted=Wait-Tray $true
if($restarted.pid -ne $first.pid){throw 'The tray did not survive a service restart.'}
$report=@{timestamp=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();singleInstance=$true;normal=$first;stopped=$stopped;restarted=$restarted}
$report|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $dataDir 'tray-validation.json') -Encoding UTF8
Write-Output ('Tray lifecycle passed; single tray PID '+$restarted.pid+', service PID '+$restarted.servicePid)
