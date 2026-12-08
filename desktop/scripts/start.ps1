param([switch]$NoWindow,[int]$Port=3210,[string]$DataDir='',[switch]$NoTray)
$ErrorActionPreference='Stop'
$monitorRoot=Split-Path -Parent $PSScriptRoot
if(!$DataDir){$DataDir=if($env:MONITOR_DATA_DIR){$env:MONITOR_DATA_DIR}else{Join-Path $monitorRoot 'data'}}
$DataDir=[IO.Path]::GetFullPath($DataDir)
$runtimeFile=Join-Path $DataDir 'runtime.json'
if (Test-Path -LiteralPath $runtimeFile) {
  try {
    $runtime=Get-Content -LiteralPath $runtimeFile -Raw | ConvertFrom-Json
    $status=Invoke-RestMethod -Uri "$($runtime.url)/api/v1/bootstrap" -Headers @{'x-monitor-client'='1'} -TimeoutSec 2
    if ($status.ok) { if(!$NoTray){& (Join-Path $PSScriptRoot 'ensure-tray.ps1') -Port $runtime.port -DataDir $DataDir};if (!$NoWindow) { & (Join-Path $PSScriptRoot 'open-client.ps1') -Url $runtime.url }; return }
  } catch {}
}
# A portable copy may share the default port with an already running source
# checkout. Reuse its panel instead of spawning a second, conflicting service.
try {
  $existingUrl="http://127.0.0.1:$Port"
  $existingBoot=Invoke-RestMethod -Uri "$existingUrl/api/v1/bootstrap" -Headers @{'x-monitor-client'='1'} -TimeoutSec 1
  if($existingBoot.ok){
    $existingStatus=Invoke-RestMethod -Uri "$existingUrl/api/v1/system/status" -Headers @{Authorization=('Bearer '+$existingBoot.data.accessKey)} -TimeoutSec 1
    if($existingStatus.ok -and $existingStatus.data.name -eq 'Codex Monitor'){
      if(!$NoWindow){& (Join-Path $PSScriptRoot 'open-client.ps1') -Url $existingUrl}
      Write-Host "An existing Codex Monitor is running at $existingUrl; reusing its client."
      return
    }
  }
}catch{}
$nodeCandidates=@((Join-Path $monitorRoot 'runtime\node.exe'))
$nodeCommand=Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) { $nodeCandidates+=$nodeCommand.Source }
foreach($runtimePackage in @(Get-AppxPackage 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue | Sort-Object Version -Descending)) { $nodeCandidates+=(Join-Path $runtimePackage.InstallLocation 'dependencies\node\bin\node.exe') }
$monitorNode=$nodeCandidates | Where-Object {Test-Path -LiteralPath $_} | Select-Object -First 1
if (!$monitorNode) { throw 'Node.js 24 is required. Install Node.js or keep the Codex bundled runtime.' }
$env:MONITOR_ROOT=$monitorRoot
$env:MONITOR_PORT=[string]$Port
$env:MONITOR_DATA_DIR=$DataDir
if($NoTray){$env:MONITOR_NO_TRAY='1'}
$service=Join-Path $monitorRoot 'service\main.mjs'
if(Test-Path -LiteralPath $service) { $arguments=@('"'+$service+'"') }
else {
  if (!(Test-Path -LiteralPath (Join-Path $monitorRoot 'dist\index.html'))) { throw 'Run scripts\setup.ps1 first to install dependencies and build the client.' }
  $arguments=@('"'+(Join-Path $monitorRoot 'node_modules\tsx\dist\cli.mjs')+'"','"'+(Join-Path $monitorRoot 'backend\src\main.ts')+'"')
}
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$monitorProcess=Start-Process -FilePath $monitorNode -ArgumentList $arguments -WorkingDirectory $monitorRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $DataDir 'service.log') -RedirectStandardError (Join-Path $DataDir 'service-error.log') -PassThru
$ready=$false
for($attempt=0;$attempt -lt 60;$attempt++) {
  Start-Sleep -Milliseconds 500
  if($monitorProcess.HasExited) { throw "Monitor exited. See $monitorRoot\data\service-error.log" }
  try {$response=Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/v1/bootstrap" -Headers @{'x-monitor-client'='1'} -TimeoutSec 1;if($response.ok){$ready=$true;break}} catch {}
}
if(!$ready) {throw 'Monitor is starting slowly. Check data\service.log and retry.'}
if(!$NoTray){& (Join-Path $PSScriptRoot 'ensure-tray.ps1') -Port $Port -DataDir $DataDir}
if(!$NoWindow) { & (Join-Path $PSScriptRoot 'open-client.ps1') -Url "http://127.0.0.1:$Port" }
Write-Host "Codex Monitor: http://127.0.0.1:$Port"
