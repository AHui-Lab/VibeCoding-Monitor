$ErrorActionPreference = "Stop"
$port = 8731
. (Join-Path $PSScriptRoot "resolve-adb.ps1")
$adb = Resolve-AdbPath

if (-not (Test-Path $adb)) {
  throw "adb was not found at: $adb"
}

Get-Process adb -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -and $_.Path -ne $adb } |
  Stop-Process -Force -ErrorAction SilentlyContinue

& $adb start-server | Out-Null
& $adb wait-for-device
& $adb devices
& $adb reverse "tcp:$port" "tcp:$port"
& $adb shell am start -a android.intent.action.VIEW -d "http://127.0.0.1:$port" | Out-Host
Write-Host "Android USB mapping is ready: http://127.0.0.1:$port"
