<#
  Runs Claude Code unattended, one Jira ticket per fresh session, following docs/AUTOPILOT.md.
  Usage (from the repo root, in PowerShell):   .\scripts\autopilot.ps1 -MaxTickets 5
  Stop it any time: Ctrl+C, or create the file  %USERPROFILE%\.gsx-autopilot\STOP
  Logs: %USERPROFILE%\.gsx-autopilot\run-<time>.log  (kept outside the repo)
#>
param(
  [int]$MaxTickets = 5,          # tickets to merge before stopping
  [int]$LimitWaitMinutes = 30,   # wait after a usage-limit message, then retry
  [int]$MaxLimitWaits = 12       # give up after this many waits in a row
)
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path $PSScriptRoot -Parent)
$logDir = Join-Path $env:USERPROFILE '.gsx-autopilot'
New-Item -ItemType Directory -Force $logDir | Out-Null
$stopFile = Join-Path $logDir 'STOP'
if (Test-Path $stopFile) { Remove-Item $stopFile }

$done = 0; $waits = 0
while ($done -lt $MaxTickets) {
  if (Test-Path $stopFile) { Write-Host 'STOP file found. Stopping.'; break }
  $log = Join-Path $logDir ("run-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
  Write-Host "`n=== Run $($done + 1) of $MaxTickets, log: $log"

  Get-Content 'docs/AUTOPILOT.md' -Raw |
    claude -p 'Follow the autopilot instructions provided on stdin. They are docs/AUTOPILOT.md in this repository.' --permission-mode auto *>&1 |
    Tee-Object -FilePath $log

  $text = Get-Content $log -Raw
  # Result line first: a finished run may mention "rate limit" in its report (e.g. login work).
  if ($text -match 'AUTOPILOT: CONTINUE') { $waits = 0; $done++; continue }
  if ($text -match 'AUTOPILOT: IDLE')     { Write-Host 'Nothing left that autopilot may do.'; break }
  if ($text -match 'AUTOPILOT: STOP')     { Write-Host "Autopilot stopped itself. See $log"; break }
  # No result line: treat as a Claude usage limit only if the output says so.
  if ($text -match "(?i)(usage limit|you've hit your limit|limit reached|limit will reset|resets at)") {
    $waits++
    if ($waits -gt $MaxLimitWaits) { Write-Host 'Usage limit persists. Stopping.'; break }
    Write-Host "Usage limit. Waiting $LimitWaitMinutes minutes ($waits/$MaxLimitWaits)."
    Start-Sleep -Seconds ($LimitWaitMinutes * 60); continue
  }
  Write-Host "No result line found. Stopping to be safe. See $log"; break
}
Write-Host "`nFinished: $done ticket(s) merged. Review them in Jira with: labels = auto-merged"
