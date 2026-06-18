$ErrorActionPreference = "Continue"

$root = Split-Path -Parent $PSScriptRoot
$runDir = Join-Path $root ".run"
$pidFiles = @(
  Join-Path $runDir "server.pid"
  Join-Path $runDir "usb-keep.pid"
)

foreach ($pidFile in $pidFiles) {
  if (Test-Path $pidFile) {
    $pidValue = Get-Content $pidFile -ErrorAction SilentlyContinue
    if ($pidValue) {
      Stop-Process -Id ([int]$pidValue) -ErrorAction SilentlyContinue
      Write-Host "Stopped process $pidValue"
    }
    Remove-Item $pidFile -ErrorAction SilentlyContinue
  }
}

Write-Host "VibeCoding Monitor helper processes stopped."
