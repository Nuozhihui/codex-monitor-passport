$ErrorActionPreference='Stop'
$monitorRoot=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $monitorRoot
$pnpmCommand=Get-Command pnpm -ErrorAction SilentlyContinue
if($pnpmCommand){$monitorPnpm=$pnpmCommand.Source}else{
  $runtimePackage=Get-AppxPackage 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | Select-Object -First 1
  $monitorPnpm=Join-Path $runtimePackage.InstallLocation 'dependencies\bin\fallback\pnpm.cmd'
}
if(!(Test-Path -LiteralPath $monitorPnpm)){throw 'Install Node.js 24 and pnpm first.'}
& $monitorPnpm install --frozen-lockfile
if($LASTEXITCODE -ne 0){throw 'Dependency installation failed.'}
& $monitorPnpm run build
if($LASTEXITCODE -ne 0){throw 'Build failed.'}
& $monitorPnpm test
if($LASTEXITCODE -ne 0){throw 'Tests failed.'}
Write-Host 'Ready. Double-click the client launcher.'
