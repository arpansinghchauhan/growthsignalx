<#
  Runs Claude Code unattended, one Jira ticket per fresh session, following docs/AUTOPILOT.md.
  Works in Windows PowerShell 5.1. Needs node (the repo already requires it).

  Usage (repo root):  .\scripts\autopilot.ps1 -MaxTickets 3
  Stop gracefully:    create  %USERPROFILE%\.gsx-autopilot\STOP   (checked before every run and during every wait)
  A STOP file left from an earlier stop is NOT cleared silently: pass -ClearStop to start anyway.

  State and logs (outside the repo):
    STOP, LOCK, state.json (checkpoint), run-<time>.json (raw output), telemetry\runs.jsonl (one line per run)
  Settings: scripts\autopilot.config.json; parameters override it.
#>
param(
  [int]$MaxTickets = 5,             # bounded batch; raise it deliberately
  [int]$MaxRuntimeMinutes = 480,    # stop starting new runs after this long (0 = no limit)
  [int]$MaxResumes = 2,             # resume the same session after a usage limit this many times, then start fresh
  [int]$LimitWaitMinutes = 30,      # wait when a limit message gives no reset time
  [int]$MaxLimitWaits = 12,         # give up after this many limit waits in a row
  [int]$MaxRetries = 6,             # RETRY outcomes in a row (15 minutes apart)
  [int]$MaxCrashes = 3,             # runs in a row with no result line
  [string]$Model,                   # e.g. sonnet; overrides config
  [string]$Effort,                  # low|medium|high|xhigh|max; overrides config
  [string]$ConfigPath,
  [string]$ClaudeExe = 'claude',    # tests point this at a mock
  [string]$StateDir = (Join-Path $env:USERPROFILE '.gsx-autopilot'),
  [switch]$ClearStop,
  [double]$SleepScale = 1.0         # tests only: multiplies every wait
)
$ErrorActionPreference = 'Continue'
$repo = Split-Path $PSScriptRoot -Parent
Set-Location $repo
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$utf8 = [Text.UTF8Encoding]::new($false)

New-Item -ItemType Directory -Force $StateDir | Out-Null
$stopFile  = Join-Path $StateDir 'STOP'
$lockFile  = Join-Path $StateDir 'LOCK'
$stateFile = Join-Path $StateDir 'state.json'
$telemetry = Join-Path $StateDir 'telemetry'
$classify  = Join-Path $PSScriptRoot 'autopilot\classify.mjs'

function Write-State($obj) { [IO.File]::WriteAllText($stateFile, ($obj | ConvertTo-Json -Depth 5), $utf8) }
function Stop-Requested { Test-Path $stopFile }

# Sleep in short slices so STOP is honoured during waits. Returns $false when STOP was requested.
function Wait-Interruptible([double]$Seconds) {
  $end = (Get-Date).AddSeconds($Seconds * $SleepScale)
  while ((Get-Date) -lt $end) {
    if (Stop-Requested) { return $false }
    Start-Sleep -Milliseconds ([Math]::Min(15000 * $SleepScale, [Math]::Max(50, ($end - (Get-Date)).TotalMilliseconds)))
  }
  return -not (Stop-Requested)
}

# ---- STOP and single-instance protection --------------------------------------------------------
if (Test-Path $stopFile) {
  if ($ClearStop) { Remove-Item $stopFile } else { Write-Host "STOP file exists ($stopFile). Not starting. Remove it or pass -ClearStop."; exit 3 }
}
if (Test-Path $lockFile) {
  $holder = $null; try { $holder = Get-Content $lockFile -Raw | ConvertFrom-Json } catch {}
  if ($holder -and (Get-Process -Id $holder.pid -ErrorAction SilentlyContinue)) { Write-Host "Another autopilot is running (pid $($holder.pid), since $($holder.started)). Exiting."; exit 4 }
  Write-Host 'Removing a stale LOCK from a run that did not exit cleanly.'
  Remove-Item $lockFile -Force
}
try { $lock = [IO.File]::Open($lockFile, 'CreateNew', 'Write', 'Read') } catch { Write-Host 'Could not take the LOCK (another instance started at the same moment). Exiting.'; exit 4 }
$bytes = $utf8.GetBytes((@{ pid = $PID; started = (Get-Date).ToString('s') } | ConvertTo-Json)); $lock.Write($bytes, 0, $bytes.Length); $lock.Flush()

$terminal = 'unknown'; $done = 0
try {
  # ---- Settings: config file, then parameters ---------------------------------------------------
  if (-not $ConfigPath) { $ConfigPath = Join-Path $PSScriptRoot 'autopilot.config.json' }
  $cfg = [pscustomobject]@{ model = $null; effort = $null; fallbackModel = $null; disableSlashCommands = $false; maxBudgetUsd = 0; permissionMode = 'auto' }
  if (Test-Path $ConfigPath) { $c = Get-Content $ConfigPath -Raw | ConvertFrom-Json; foreach ($p in $c.PSObject.Properties) { if ($p.Name -notlike '_*') { $cfg | Add-Member -NotePropertyName $p.Name -NotePropertyValue $p.Value -Force } } }
  if ($Model)  { $cfg.model = $Model }
  if ($Effort) { $cfg.effort = $Effort }

  # ---- Validate the installed CLI before using any flag -----------------------------------------
  $help = (& $ClaudeExe --help 2>&1 | ForEach-Object { "$_" }) -join "`n"
  function Has-Flag([string]$f) { $help -match [regex]::Escape($f) }
  $can = @{}
  foreach ($f in '--output-format','--session-id','--resume','--model','--effort','--fallback-model','--disable-slash-commands','--max-budget-usd','--permission-mode') { $can[$f] = Has-Flag $f }
  $baseArgs = @('-p', 'Follow the autopilot instructions provided on stdin. They are docs/AUTOPILOT.md in this repository.')
  if ($can['--permission-mode'] -and $cfg.permissionMode) { $baseArgs += @('--permission-mode', $cfg.permissionMode) } elseif (-not $can['--permission-mode']) { Write-Host 'Warning: CLI has no --permission-mode.' }
  if ($can['--output-format']) { $baseArgs += @('--output-format', 'json') } else { Write-Host 'Warning: CLI has no --output-format; telemetry will be limited to text.' }
  if ($cfg.model)  { if ($can['--model'])  { $baseArgs += @('--model', $cfg.model) }   else { Write-Host 'Warning: --model unsupported, ignored.' } }
  if ($cfg.effort) { if ($can['--effort']) { $baseArgs += @('--effort', $cfg.effort) } else { Write-Host 'Warning: --effort unsupported, ignored.' } }
  if ($cfg.fallbackModel -and $can['--fallback-model']) { $baseArgs += @('--fallback-model', $cfg.fallbackModel) }
  if ($cfg.disableSlashCommands -and $can['--disable-slash-commands']) { $baseArgs += '--disable-slash-commands' }
  if ($cfg.maxBudgetUsd -gt 0 -and $can['--max-budget-usd']) { $baseArgs += @('--max-budget-usd', [string]$cfg.maxBudgetUsd) }

  $prompt = Get-Content (Join-Path $repo 'docs\AUTOPILOT.md') -Raw
  $resumePrompt = 'You were interrupted by a usage limit. Continue exactly where you stopped: check git status, the open PR and the Jira issue first, do not redo finished steps, and end with the single AUTOPILOT result line.'
  $started = Get-Date
  $waits = 0; $retries = 0; $crashes = 0; $resumes = 0; $resumeId = $null; $seq = 0

  while ($done -lt $MaxTickets) {
    if (Stop-Requested) { $terminal = 'stopped'; Write-Host 'STOP file found. Stopping.'; break }
    if ($MaxRuntimeMinutes -gt 0 -and ((Get-Date) - $started).TotalMinutes -ge $MaxRuntimeMinutes) { $terminal = 'runtime-limit'; Write-Host "Runtime limit of $MaxRuntimeMinutes minutes reached. Stopping."; break }

    $seq++
    $runId = 'run-{0}-{1}' -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $seq
    $log = Join-Path $StateDir "$runId.json"
    $cliArgs = @() + $baseArgs
    if ($resumeId -and $can['--resume']) { $sessionId = $resumeId; $cliArgs += @('--resume', $resumeId); $stdin = $resumePrompt; $mode = 'resume' }
    else { $sessionId = [guid]::NewGuid().ToString(); if ($can['--session-id']) { $cliArgs += @('--session-id', $sessionId) }; $stdin = $prompt; $mode = 'fresh' }
    Write-Host ("`n=== {0} ({1}) {2}/{3} tickets done; log {4}" -f $runId, $mode, $done, $MaxTickets, $log)
    Write-State @{ status = 'running'; runId = $runId; sessionId = $sessionId; mode = $mode; startedAt = (Get-Date).ToString('s'); ticketsDone = $done; waits = $waits; resumes = $resumes }

    $out = ($stdin | & $ClaudeExe @cliArgs 2>&1 | ForEach-Object { "$_" }) -join "`n"
    $exit = $LASTEXITCODE
    [IO.File]::WriteAllText($log, $out, $utf8)

    $json = & node $classify $log --exit $exit --run $runId --append --out-dir $telemetry --wait $LimitWaitMinutes
    try { $r = $json | ConvertFrom-Json } catch { $r = [pscustomobject]@{ outcome = 'CRASH'; detail = 'classifier failed'; sleepSeconds = 0; sessionId = $null } }
    if ($r.sessionId) { $sessionId = $r.sessionId }
    Write-Host ("Outcome: {0} {1}" -f $r.outcome, $r.detail)
    $resumeId = $null

    switch ($r.outcome) {
      'CONTINUE' { $done++; $waits = 0; $retries = 0; $crashes = 0; $resumes = 0; Write-State @{ status = 'idle'; lastRun = $runId; lastOutcome = 'CONTINUE'; ticketsDone = $done } }
      'IDLE'     { $terminal = 'idle'; Write-Host 'Nothing left that autopilot may do.' }
      'STOP'     { $terminal = 'stopped-by-autopilot'; Write-Host "Autopilot stopped itself: $($r.detail). See $log" }
      'RETRY'    {
        $retries++
        if ($retries -gt $MaxRetries) { $terminal = 'retries-exhausted'; break }
        Write-Host 'Temporary problem. Retrying in 15 minutes.'
        Write-State @{ status = 'waiting-retry'; runId = $runId; retries = $retries }
        if (-not (Wait-Interruptible 900)) { $terminal = 'stopped'; break }
      }
      'LIMIT'    {
        $waits++
        if ($waits -gt $MaxLimitWaits) { $terminal = 'limit-exhausted'; Write-Host 'Usage limit persists. Stopping; all work is preserved on its branch, stash or session.'; break }
        $resumable = ($resumes -lt $MaxResumes) -and $can['--resume'] -and $sessionId
        Write-Host ("Usage limit. Waiting {0} min ({1}/{2}); next run will {3}." -f [int]($r.sleepSeconds / 60), $waits, $MaxLimitWaits, $(if ($resumable) { "resume session $sessionId" } else { 'start fresh' }))
        Write-State @{ status = 'waiting-limit'; runId = $runId; sessionId = $sessionId; resumeAt = (Get-Date).AddSeconds($r.sleepSeconds).ToString('s'); waits = $waits; resumes = $resumes }
        $crashes = 0
        if (-not (Wait-Interruptible $r.sleepSeconds)) { $terminal = 'stopped'; break }
        if ($resumable) { $resumeId = $sessionId; $resumes++ }
      }
      default    {
        $crashes++
        if ($crashes -gt $MaxCrashes) { $terminal = 'crashed'; Write-Host "Runs ended without a result line $MaxCrashes times in a row. Stopping. See $log"; break }
        Write-Host "Run ended without a result line ($crashes/$MaxCrashes). Retrying in 5 minutes. See $log"
        Write-State @{ status = 'waiting-crash'; runId = $runId; crashes = $crashes }
        if (-not (Wait-Interruptible 300)) { $terminal = 'stopped'; break }
      }
    }
    if ($terminal -ne 'unknown') { break }
  }
  if ($terminal -eq 'unknown') { $terminal = if ($done -ge $MaxTickets) { 'batch-complete' } else { 'ended' } }
}
finally {
  # One authoritative terminal record per batch.
  Write-State @{ status = 'finished'; terminal = $terminal; ticketsDone = $done; finishedAt = (Get-Date).ToString('s') }
  if ($lock) { $lock.Dispose() }
  Remove-Item $lockFile -Force -ErrorAction SilentlyContinue
}
Write-Host "`nFinished: $terminal, $done ticket(s) completed this batch. Review them in Jira with: labels = auto-merged"
