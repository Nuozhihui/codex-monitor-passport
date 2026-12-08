param([switch]$StaticOnly,[switch]$FirmwareOnly,[string]$PcRoot=(Join-Path $PSScriptRoot '../../desktop'))
$ErrorActionPreference='Stop'
$repo=Split-Path $PSScriptRoot -Parent
Set-Location $repo
if(-not $FirmwareOnly){
    & python tools/check-monitor.py
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
    & cmd.exe /c tools\test-monitor.cmd
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
    & node "$PcRoot/node_modules/tsx/dist/cli.mjs" tests/pc-wire-integration.mts $PcRoot
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
    & node tests/setup-page.test.mjs
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
    & node tests/decode-qr.mjs
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
    & python tools/render-monitor-previews.py
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
}
if(-not $StaticOnly){
    & "$PSScriptRoot/build-monitor.ps1" -Package
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
}
Write-Output 'PASS: requested validation gate; hardware acceptance remains separate'
