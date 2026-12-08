$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$candidates = @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PrivatePageCount,KernelModeTime,UserModeTime,ReadTransferCount,WriteTransferCount,@{n='startedAt';e={ if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } }},ExecutablePath)
$network = @()
try { $network = @(Get-NetAdapterStatistics | Select-Object Name,ReceivedBytes,SentBytes) } catch {}
$disk = $null
try { $disk = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'" | Select-Object DiskReadBytesPersec,DiskWriteBytesPersec } catch {}
$gpu = @()
$gpuState = 'unsupported'
try { $gpu = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Where-Object { $_.UtilizationPercentage -gt 0 } | Select-Object Name,UtilizationPercentage); $gpuState = 'available' } catch {}
@{ processes=$candidates; network=$network; disk=$disk; gpu=$gpu; gpuState=$gpuState } | ConvertTo-Json -Depth 5 -Compress
