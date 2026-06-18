function Resolve-AdbPath {
  param([string]$PreferredPath)

  if ($PreferredPath -and (Test-Path -LiteralPath $PreferredPath)) {
    return (Resolve-Path -LiteralPath $PreferredPath).Path
  }

  $command = Get-Command adb -ErrorAction SilentlyContinue
  if ($command) {
    return $command.Source
  }

  $candidates = @(
    (Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"),
    (Join-Path $env:ProgramFiles "Android\platform-tools\adb.exe"),
    (Join-Path $env:ProgramFiles "platform-tools\adb.exe"),
    (Join-Path $env:ProgramFiles "platform-tools\platform-tools\adb.exe")
  )

  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) {
      return $candidate
    }
  }

  throw "adb was not found. Install Android Platform Tools or add adb to PATH."
}

