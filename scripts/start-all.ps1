$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$runDir = Join-Path $root ".run"
$serverPidFile = Join-Path $runDir "server.pid"
$usbPidFile = Join-Path $runDir "usb-keep.pid"
$port = 8731
. (Join-Path $PSScriptRoot "resolve-adb.ps1")
$adb = Resolve-AdbPath

New-Item -ItemType Directory -Force -Path $runDir | Out-Null

function Test-PortOpen {
  param([int]$Port)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    $ok = $async.AsyncWaitHandle.WaitOne(400)
    if ($ok) {
      $client.EndConnect($async)
    }
    $client.Close()
    return $ok
  } catch {
    return $false
  }
}

function Test-PidAlive {
  param([string]$PidFile)
  if (-not (Test-Path $PidFile)) {
    return $false
  }

  $pidValue = Get-Content $PidFile -ErrorAction SilentlyContinue
  if (-not $pidValue) {
    return $false
  }

  return [bool](Get-Process -Id ([int]$pidValue) -ErrorAction SilentlyContinue)
}

Set-Location $root

if (-not (Test-Path $adb)) {
  throw "adb was not found at: $adb"
}

Get-Process adb -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -and $_.Path -ne $adb } |
  Stop-Process -Force -ErrorAction SilentlyContinue

if (Test-PortOpen -Port $port) {
  Write-Host "Monitor server is already running: http://127.0.0.1:$port"
} else {
  $server = Start-Process -FilePath "powershell" `
    -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$root\scripts\start-monitor.ps1`"" `
    -WorkingDirectory $root `
    -WindowStyle Minimized `
    -PassThru
  Set-Content -Path $serverPidFile -Value $server.Id
  Write-Host "Started monitor server: http://127.0.0.1:$port"
}

if (Test-PidAlive -PidFile $usbPidFile) {
  Write-Host "USB keep-alive is already running."
} else {
  $usb = Start-Process -FilePath "powershell" `
    -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$root\scripts\keep-android-usb.ps1`"" `
    -WorkingDirectory $root `
    -WindowStyle Minimized `
    -PassThru
  Set-Content -Path $usbPidFile -Value $usb.Id
  Write-Host "Started USB keep-alive."
}

Start-Sleep -Seconds 2
& $adb start-server | Out-Null
& $adb wait-for-device
& $adb reverse "tcp:$port" "tcp:$port" | Out-Null
& $adb shell am start -a android.intent.action.VIEW -d "http://127.0.0.1:$port" | Out-Null
Write-Host "Phone page opened: http://127.0.0.1:$port"
