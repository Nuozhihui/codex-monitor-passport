param([string]$Url='http://127.0.0.1:3210')
$edgePath=Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'
if(Test-Path -LiteralPath $edgePath) { Start-Process -FilePath $edgePath -ArgumentList "--app=$Url" -WindowStyle Normal }
else { Start-Process $Url -WindowStyle Normal }
