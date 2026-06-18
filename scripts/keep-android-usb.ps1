param(
  [string]$Adb,
  [int]$Port = 8731,
  [int]$IntervalSeconds = 5
)

$ErrorActionPreference = "Continue"

. (Join-Path $PSScriptRoot "resolve-adb.ps1")
$Adb = Resolve-AdbPath -PreferredPath $Adb

if (-not (Test-Path $Adb)) {
  throw "adb was not found at: $Adb"
}

Write-Host "Keeping Android USB mapping alive on port $Port."
Write-Host "Press Ctrl+C to stop."

while ($true) {
  try {
    $devices = & $Adb devices
    if ($devices -match "`tdevice") {
      $list = & $Adb reverse --list
      $stamp = Get-Date -Format "HH:mm:ss"
      if ($list -match "tcp:$Port tcp:$Port") {
        Write-Host "[$stamp] USB mapping OK: http://127.0.0.1:$Port"
      } else {
        & $Adb reverse "tcp:$Port" "tcp:$Port" | Out-Null
        Write-Host "[$stamp] USB mapping restored: http://127.0.0.1:$Port"
      }
    } else {
      $stamp = Get-Date -Format "HH:mm:ss"
      Write-Host "[$stamp] No authorized Android device found."
    }
  } catch {
    $stamp = Get-Date -Format "HH:mm:ss"
    Write-Host "[$stamp] $($_.Exception.Message)"
  }

  Start-Sleep -Seconds $IntervalSeconds
}
