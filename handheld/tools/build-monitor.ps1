param([string]$IdfRoot=$env:IDF_PATH,[switch]$Package)
$ErrorActionPreference='Stop'
$repo=Split-Path $PSScriptRoot -Parent
if(!$IdfRoot -or !(Test-Path (Join-Path $IdfRoot 'tools/idf.py'))){throw 'Activate ESP-IDF 5.5.3 first (IDF_PATH is required).'}
$idf=Join-Path $IdfRoot 'tools/idf.py'
$idfVersion=(& python $idf --version | Out-String).Trim()
if($LASTEXITCODE -ne 0 -or $idfVersion -notmatch 'v5\.5\.3\b'){throw "Expected ESP-IDF 5.5.3; found $idfVersion"}
Set-Location $repo
$validationConfig=Join-Path $repo 'build-validated/sdkconfig'
if(Test-Path -LiteralPath $validationConfig){Remove-Item -LiteralPath $validationConfig}
& python $idf -B build-validated -D SDKCONFIG=build-validated/sdkconfig build
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
if($Package){
    & python $idf -B build-validated merge-bin -o FoloToy-AI-Passport-full.bin
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
    & python tools/verify_firmware.py build-validated
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
    & python tools/archive_firmware.py create build-validated --archive-root build-validated/firmware
    if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
}
