<#
  Runs Claude Code unattended, one Jira ticket per fresh session, following docs/AUTOPILOT.md.
  Usage (from the repo root, in PowerShell):   .\scripts\autopilot.ps1 -MaxTickets 5
  Stop it any time: Ctrl+C, or create the file  %USERPROFILE%\.gsx-autopilot\STOP
  Logs: %USERPROFILE%\.gsx-autopilot\run-<time>.log  (kept outside the repo)
#>
param(
  [int]$MaxTickets = 500,        # safety cap on runs; autopilot normally ends with IDLE when the backlog is done
  [int]$LimitWaitMinutes = 30,   # wait when a limit message gives no reset time
  [int]$MaxLimitWaits = 60       # give up after this many limit waits in a row (each waits until the stated reset)
)
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path $PSScriptRoot -Parent)
$logDir = Join-Path $env:USERPROFILE '.gsx-autopilot'
New-Item -ItemType Directory -Force $logDir | Out-Null
$stopFile = Join-Path $logDir 'STOP'
if (Test-Path $stopFile) { Remove-Item $stopFile }

$done = 0; $waits = 0; $retries = 0; $crashes = 0
while ($done -lt $MaxTickets) {
  if (Test-Path $stopFile) { Write-Host 'STOP file found. Stopping.'; break }
  $log = Join-Path $logDir ("run-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
  Write-Host "`n=== Run $($done + 1) of $MaxTickets, log: $log"

  Get-Content 'docs/AUTOPILOT.md' -Raw |
    claude -p 'Follow the autopilot instructions provided on stdin. They are docs/AUTOPILOT.md in this repository.' --permission-mode auto *>&1 |
    Tee-Object -FilePath $log

  $text = Get-Content $log -Raw
  # Result line first: a finished run may mention "rate limit" in its report (e.g. login work).
  if ($text -match 'AUTOPILOT: CONTINUE') { $waits = 0; $retries = 0; $crashes = 0; $done++; continue }
  if ($text -match 'AUTOPILOT: RETRY')    { $retries++; if ($retries -gt 12) { Write-Host 'Still failing after 12 retries. Stopping.'; break }; Write-Host 'Temporary problem. Retrying in 15 minutes.'; Start-Sleep -Seconds 900; continue }
  if ($text -match 'AUTOPILOT: IDLE')     { Write-Host 'Nothing left that autopilot may do.'; break }
  if ($text -match 'AUTOPILOT: STOP')     { Write-Host "Autopilot stopped itself. See $log"; break }
  # No result line: is it a Claude usage limit? Match any wording that mentions a limit or credits.
  if ($text -match "(?i)(hit your .{0,30}limit|usage limit|limit reached|limit will reset|out of (usage )?credits|resets? (at )?\d{1,2}(:\d{2})?\s*(am|pm))") {
    $waits++
    if ($waits -gt $MaxLimitWaits) { Write-Host 'Usage limit persists. Stopping.'; break }
    $sleepSeconds = $LimitWaitMinutes * 60
    # If the message names the reset time ("resets 10:40am"), sleep until 5 minutes after it.
    $reset = $null
    # Weekly limits name a date: "resets Dec 18, 10am".
    if ($text -match '(?i)resets?\s+(on\s+)?([A-Z][a-z]{2,8})\s+(\d{1,2}),?\s+(at\s+)?(\d{1,2})(:(\d{2}))?\s*(am|pm)') {
      $stamp = "{0} {1} {2} {3}:{4} {5}" -f $Matches[2], $Matches[3], (Get-Date).Year, $Matches[5], $(if ($Matches[7]) { $Matches[7] } else { '00' }), $Matches[8]
      try {
        $reset = [datetime]::Parse($stamp, [Globalization.CultureInfo]::InvariantCulture).AddMinutes(5)
        if ($reset -lt (Get-Date).AddDays(-1)) { $reset = $reset.AddYears(1) }
        $wait = ($reset - (Get-Date)).TotalSeconds
        if ($wait -gt 60 -and $wait -lt 8 * 24 * 3600) { $sleepSeconds = [int]$wait }
      } catch { $reset = $null }
    }
    if (-not $reset -and $text -match '(?i)resets?\s+(at\s+)?(\d{1,2})(:(\d{2}))?\s*(am|pm)') {
      $h = [int]$Matches[2] % 12; if ($Matches[5] -ieq 'pm') { $h += 12 }
      $m = if ($Matches[4]) { [int]$Matches[4] } else { 0 }
      $reset = (Get-Date).Date.AddHours($h).AddMinutes($m + 5)
      if ($reset -le (Get-Date)) { $reset = $reset.AddDays(1) }
      $wait = ($reset - (Get-Date)).TotalSeconds
      if ($wait -gt 60 -and $wait -lt 8 * 24 * 3600) { $sleepSeconds = [int]$wait }
    }
    Write-Host ("Usage limit. Waiting until {0:HH:mm} ({1}/{2})." -f (Get-Date).AddSeconds($sleepSeconds), $waits, $MaxLimitWaits)
    $crashes = 0
    Start-Sleep -Seconds $sleepSeconds; continue
  }
  # No result line and no limit message: the run crashed or was cut off. Retry a few times.
  $crashes++
  if ($crashes -gt 3) { Write-Host "Three runs in a row ended without a result line. Stopping. See $log"; break }
  Write-Host "Run ended without a result line ($crashes/3). Retrying in 5 minutes. See $log"
  Start-Sleep -Seconds 300
}
Write-Host "`nFinished: $done ticket(s) merged. Review them in Jira with: labels = auto-merged"
