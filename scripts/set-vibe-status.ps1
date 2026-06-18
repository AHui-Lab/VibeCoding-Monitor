param(
  [ValidateSet("auto", "idle", "running", "completed", "needs_approval", "blocked")]
  [string]$Status = "auto",
  [string]$Title = "",
  [string]$Detail = "",
  [string]$Tool = "Codex",
  [int]$Port = 8731
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$defaultTitles = @{
  auto = "Auto"
  idle = "Idle"
  running = "Running"
  completed = "Completed"
  needs_approval = "Needs approval"
  blocked = "Blocked"
}

if ([string]::IsNullOrWhiteSpace($Title)) {
  $Title = $defaultTitles[$Status]
}

if ([string]::IsNullOrWhiteSpace($Detail)) {
  $Detail = "VibeCoding status changed to $Title."
}

$body = @{
  vibe = @{
    tool = $Tool
    status = $Status
    title = $Title
    detail = $Detail
  }
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$Port/api/status" -Body $body -ContentType "application/json; charset=utf-8" | Out-Null
Write-Host "VibeCoding status set to $Status"
