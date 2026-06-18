$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js was not found. Please install Node.js 18+ first."
}

Write-Host "Starting VibeCoding Monitor: http://127.0.0.1:8731"
node server.js
