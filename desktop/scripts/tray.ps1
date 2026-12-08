param([switch]$Attach,[switch]$SelfTest,[int]$Port=3210,[string]$DataDir='')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$monitorRoot=Split-Path -Parent $PSScriptRoot
if(!$DataDir){$DataDir=if($env:MONITOR_DATA_DIR){$env:MONITOR_DATA_DIR}else{Join-Path $monitorRoot 'data'}}
$DataDir=[IO.Path]::GetFullPath($DataDir)
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$hashProvider=[Security.Cryptography.SHA256]::Create()
$trayIdentity=([BitConverter]::ToString($hashProvider.ComputeHash([Text.Encoding]::UTF8.GetBytes($DataDir.ToLowerInvariant()+':'+$Port)))).Replace('-','').Substring(0,24)
$hashProvider.Dispose()
$mutexName='Local\CodexMonitor.Tray.'+$trayIdentity
if($SelfTest){$mutexName+='.SelfTest.'+$PID}
$createdNew=$false
$mutex=New-Object System.Threading.Mutex($true,$mutexName,[ref]$createdNew)
if(!$createdNew){$mutex.Dispose();return}
$icon=$null;$menu=$null;$timer=$null;$runningIcon=$null;$stoppedIcon=$null
$trayStateFile=Join-Path $DataDir $(if($SelfTest){'tray-selftest-'+$PID+'.json'}else{'tray.json'})
$runtimeFile=Join-Path $DataDir 'runtime.json'
$baseUrl='http://127.0.0.1:'+$Port
$script:isRunning=$false
$script:runtime=$null
$script:checkBusy=$false
$script:actionBusy=$false
$script:lastHealth=$null
$script:exitRequested=$false

Add-Type -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
public static class CodexMonitorTrayIcon {
  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr hIcon);
  public static Icon Create(bool running) {
    using (var bitmap = new Bitmap(32,32)) {
      using (var g = Graphics.FromImage(bitmap)) {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Color.Transparent);
        using (var bg = new SolidBrush(Color.FromArgb(24,35,45))) g.FillEllipse(bg,1,1,29,29);
        using (var pen = new Pen(Color.FromArgb(220,237,244),2.5f)) {
          g.DrawLines(pen,new PointF[]{new PointF(12,9),new PointF(6,15),new PointF(12,21)});
          g.DrawLines(pen,new PointF[]{new PointF(19,9),new PointF(25,15),new PointF(19,21)});
        }
        using (var border = new SolidBrush(Color.FromArgb(12,18,24))) g.FillEllipse(border,19,20,13,13);
        using (var dot = new SolidBrush(running ? Color.FromArgb(93,235,163) : Color.FromArgb(241,114,114))) g.FillEllipse(dot,21,22,9,9);
      }
      var handle = bitmap.GetHicon();
      try { using(var icon = Icon.FromHandle(handle)) return (Icon)icon.Clone(); }
      finally { DestroyIcon(handle); }
    }
  }
}
"@ -ReferencedAssemblies System.Drawing

function Save-TrayState {
  $state=@{pid=$PID;port=$Port;url=$baseUrl;running=$script:isRunning;iconVisible=$icon.Visible;tooltip=$icon.Text;items=@($menu.Items | Where-Object {$_ -is [System.Windows.Forms.ToolStripMenuItem]} | ForEach-Object {@{name=$_.Name;text=$_.Text;enabled=$_.Enabled}});checkedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();servicePid=if($script:runtime){$script:runtime.pid}else{$null};menu=@($statusItem.Text,$openItem.Text,$startItem.Text,$stopItem.Text,$logsItem.Text,$exitItem.Text)}
  $tempFile=$trayStateFile+'.'+$PID+'.tmp'
  [IO.File]::WriteAllText($tempFile,($state|ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $tempFile -Destination $trayStateFile -Force
}
function Update-ServiceState {
  if($script:checkBusy -or $script:exitRequested){return}
  $script:checkBusy=$true
  try {
    $script:isRunning=$false
    $script:runtime=$null
    try {
      if(Test-Path -LiteralPath $runtimeFile){$script:runtime=Get-Content -LiteralPath $runtimeFile -Raw -Encoding UTF8|ConvertFrom-Json}
      $keyFile=Join-Path $DataDir '.access-key'
      if(Test-Path -LiteralPath $keyFile){
        $key=[IO.File]::ReadAllText($keyFile).Trim()
        $health=Invoke-RestMethod -Uri ($baseUrl+'/api/v1/system/status') -Headers @{Authorization=('Bearer '+$key)} -TimeoutSec 1
        if($health.ok -and $health.data.name -eq 'Codex Monitor' -and [IO.Path]::GetFullPath($health.data.dataDir).TrimEnd('\') -eq $DataDir.TrimEnd('\')){
          $script:isRunning=$true
          $script:lastHealth=$health.data
        }
      }
    }catch{}
    if($script:isRunning){
      $icon.Icon=$runningIcon
      $icon.Text=('Codex Monitor - 运行中 | 端口 '+$Port)
      $statusItem.Text='● 服务运行中  ·  PID '+$script:runtime.pid
      $openItem.Enabled=$true;$startItem.Enabled=$false;$stopItem.Enabled=$true
    }else{
      $icon.Icon=$stoppedIcon
      $icon.Text=('Codex Monitor - 服务未运行 | 端口 '+$Port)
      $statusItem.Text='● 服务已停止或暂时不可达'
      $openItem.Enabled=$false;$startItem.Enabled=$true;$stopItem.Enabled=$false
    }
    Save-TrayState
  }finally{$script:checkBusy=$false}
}
function Start-MonitorService {
  if($script:actionBusy){return};$script:actionBusy=$true
  try {& (Join-Path $PSScriptRoot 'start.ps1') -NoWindow -NoTray -Port $Port -DataDir $DataDir;Update-ServiceState}
  catch {[System.Windows.Forms.MessageBox]::Show($_.Exception.Message,'Codex Monitor 启动失败','OK','Error')|Out-Null}
  finally {$script:actionBusy=$false}
}
function Stop-MonitorService {
  & (Join-Path $PSScriptRoot 'stop.ps1') -DataDir $DataDir
  Update-ServiceState
}
try {
  $runningIcon=[CodexMonitorTrayIcon]::Create($true)
  $stoppedIcon=[CodexMonitorTrayIcon]::Create($false)
  $icon=New-Object System.Windows.Forms.NotifyIcon
  $icon.Icon=$stoppedIcon
  $icon.Text='Codex Monitor - 正在检测本地服务'
  $menu=New-Object System.Windows.Forms.ContextMenuStrip
  $statusItem=$menu.Items.Add('正在检测服务…')
  $statusItem.Name='status';$statusItem.Enabled=$false
  [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  $openItem=$menu.Items.Add('打开监控界面')
  $openItem.Name='openDashboard'
  $openItem.Add_Click({& (Join-Path $PSScriptRoot 'open-client.ps1') -Url $baseUrl})
  $detailsItem=$menu.Items.Add('查看运行状态')
  $detailsItem.Name='showStatus'
  $detailsItem.Add_Click({
    Update-ServiceState
    $statusText=if($script:isRunning){'运行中'}else{'未运行或暂时不可达'}
    $details="服务状态：$statusText`n访问地址：$baseUrl`n服务 PID：$($script:runtime.pid)`n托盘 PID：$PID`n数据目录：$DataDir"
    if($script:lastHealth){$details+="`n运行时间：$($script:lastHealth.uptimeSeconds) 秒`n事件序号：$($script:lastHealth.sequence)"}
    [System.Windows.Forms.MessageBox]::Show($details,'Codex Monitor 运行状态','OK','Information')|Out-Null
  })
  $logsItem=$menu.Items.Add('打开日志文件夹')
  $logsItem.Name='openLogs'
  $logsItem.Add_Click({Start-Process -FilePath 'explorer.exe' -ArgumentList ('"'+$DataDir+'"')})
  [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  $startItem=$menu.Items.Add('启动监控服务')
  $startItem.Name='startService'
  $startItem.Add_Click({Start-MonitorService})
  $stopItem=$menu.Items.Add('停止监控服务（保留托盘）')
  $stopItem.Name='stopService'
  $stopItem.Add_Click({Stop-MonitorService})
  [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  $exitItem=$menu.Items.Add('退出客户端（停止服务并退出托盘）')
  $exitItem.Name='exitClient'
  $exitItem.Add_Click({
    $script:exitRequested=$true
    try {& (Join-Path $PSScriptRoot 'stop.ps1') -DataDir $DataDir}
    finally {$icon.Visible=$false;[System.Windows.Forms.Application]::Exit()}
  })
  $menu.Add_Opening({Update-ServiceState})
  $icon.ContextMenuStrip=$menu
  $icon.Add_DoubleClick({Update-ServiceState;if($script:isRunning){& (Join-Path $PSScriptRoot 'open-client.ps1') -Url $baseUrl}else{Start-MonitorService}})
  $icon.Visible=$true
  Update-ServiceState
  if(!$Attach -and !$SelfTest -and !$script:isRunning){Start-MonitorService}
  $timer=New-Object System.Windows.Forms.Timer
  $timer.Interval=2000
  $timer.Add_Tick({Update-ServiceState})
  $timer.Start()
  if($SelfTest){
    if(!$icon.Visible -or $menu.Items.Count -ne 10){throw 'Tray icon or menu initialization failed.'}
    if($script:isRunning -and (!$openItem.Enabled -or $startItem.Enabled -or !$stopItem.Enabled)){throw 'Running-state menu actions are incorrect.'}
    Write-Output ('Tray initialized: '+$menu.Items.Count+' menu entries; running='+$script:isRunning)
    $testTimer=New-Object System.Windows.Forms.Timer
    $testTimer.Interval=300
    $testTimer.Add_Tick({$testTimer.Stop();[System.Windows.Forms.Application]::Exit()})
    $testTimer.Start()
  }
  [System.Windows.Forms.Application]::Run()
}catch {
  [IO.File]::AppendAllText((Join-Path $DataDir 'tray-error.log'),([DateTimeOffset]::Now.ToString('o')+' '+$_.Exception.Message+[Environment]::NewLine))
  if($SelfTest){throw}
}finally {
  if($timer){$timer.Stop();$timer.Dispose()}
  if($icon){$icon.Visible=$false;$icon.Dispose()}
  if($menu){$menu.Dispose()}
  if($runningIcon){$runningIcon.Dispose()};if($stoppedIcon){$stoppedIcon.Dispose()}
  if(Test-Path -LiteralPath $trayStateFile){
    try{$saved=Get-Content -LiteralPath $trayStateFile -Raw -Encoding UTF8|ConvertFrom-Json;if($saved.pid -eq $PID){Remove-Item -LiteralPath $trayStateFile}}catch{}
  }
  $mutex.ReleaseMutex();$mutex.Dispose()
}
