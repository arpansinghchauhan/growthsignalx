<#
  Runs Claude Code unattended, one Jira ticket per fresh session, following docs/AUTOPILOT.md.
  Works in Windows PowerShell 5.1. Needs node (the repo already requires it).

  Usage (repo root):  .\scripts\autopilot.ps1            (standing grant: runs until revoked or STOP)
                      .\scripts\autopilot.ps1 -MaxTickets 1   (supervised first run: stop after one ticket; also bounds a legacy grant)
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
  [int]$MaxRetries = 6,             # RETRY outcomes in a row (15 minutes apart); standing grants back off for an hour instead of stopping
  [int]$IdleCheckMinutes = 30,      # standing grant: how often to look for new work when none is eligible (no model run is spent)
  [int]$MinFreeMemoryMB = 3072,     # wait (never stop) before each run until this much physical memory is free; 0 = off
  [int]$MaxIdleChecks = 0,          # tests only: stop after this many idle checks in a row (0 = never)
  [int]$MaxCrashes = 3,             # runs in a row with no result line
  [string]$Model,                   # e.g. sonnet; overrides config
  [string]$Effort,                  # low|medium|high|xhigh|max; overrides config
  [string]$ConfigPath,
  [string]$WorkDir,                 # git working copy (default: this repo); tests use a temp repo
  [string]$ClaudeExe = 'claude',    # tests point this at a mock
  [string]$StateDir = (Join-Path $env:USERPROFILE '.gsx-autopilot'),
  [switch]$ClearStop,
  [double]$MaxRunSeconds = 0,       # hard cap for one claude run (0 = the remaining runtime of the authorization)
  [double]$SleepScale = 1.0         # tests only: multiplies every wait
)
$ErrorActionPreference = 'Continue'
$repo = Split-Path $PSScriptRoot -Parent
Set-Location $repo
if ($WorkDir) { Set-Location $WorkDir }
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$utf8 = [Text.UTF8Encoding]::new($false)

New-Item -ItemType Directory -Force $StateDir | Out-Null
$stopFile  = Join-Path $StateDir 'STOP'
$lockFile  = Join-Path $StateDir 'LOCK'
$stateFile = Join-Path $StateDir 'state.json'
$recoveryFile = Join-Path $StateDir 'recovery.json'
$usageTool = Join-Path $PSScriptRoot 'autopilot\usage.mjs'
$telemetry = Join-Path $StateDir 'telemetry'
$classify  = Join-Path $PSScriptRoot 'autopilot\classify.mjs'
$gate      = Join-Path $PSScriptRoot 'autopilot\gate.mjs'
$reconcile = Join-Path $PSScriptRoot 'autopilot\reconcile.mjs'
$env:GSX_STATE_DIR = $StateDir

function Write-State($obj) { [IO.File]::WriteAllText($stateFile, ($obj | ConvertTo-Json -Depth 5), $utf8) }
function Stop-Requested { Test-Path $stopFile }

# ---- Recovery protection: unfinished work is never lost -----------------------------------------
function Get-StashSnapshot { @(git stash list --format='%H|%gs' 2>$null) | Where-Object { $_ } | ForEach-Object { $p = "$_" -split '\|', 2; [pscustomobject]@{ Hash = $p[0]; Msg = $p[1] } } }
function Get-BranchSnapshot { @(git for-each-ref refs/heads --format='%(refname:short)|%(objectname)' 2>$null) | Where-Object { $_ -like 'GSX-*' } | ForEach-Object { $p = "$_" -split '\|', 2; [pscustomobject]@{ Name = $p[0]; Sha = $p[1] } } }
# Re-create any stash or unfinished GSX branch a run removed. Every restoration is verified by git's exit code
# and by reading the ref back; a failed one is reported as failed. $keep = branch names verified merged (skipped).
function Restore-Lost($stashes, $branches, $keep) {
  $res = [pscustomobject]@{ Restored = $false; Failed = $false }
  $nowStash = @(Get-StashSnapshot | ForEach-Object { $_.Hash })
  foreach ($x in $stashes) {
    if ($nowStash -contains $x.Hash) { continue }
    git stash store -m ("restored by autopilot runner: " + $x.Msg) $x.Hash 2>&1 | Out-Null
    $back = @(Get-StashSnapshot | ForEach-Object { $_.Hash })
    if ($LASTEXITCODE -ne 0 -or $back -notcontains $x.Hash) { Write-Host "FAILED to restore stash $($x.Hash.Substring(0,7)) ($($x.Msg))."; $res.Failed = $true }
    else { Write-Host "Restored stash $($x.Hash.Substring(0,7)) ($($x.Msg)) that a run dropped."; $res.Restored = $true }
  }
  $nowBranch = @(Get-BranchSnapshot | ForEach-Object { $_.Name })
  foreach ($b in $branches) {
    if ($nowBranch -contains $b.Name) { continue }
    if ($keep -contains $b.Name) { continue }
    git branch $b.Name $b.Sha 2>&1 | Out-Null
    $ok = ($LASTEXITCODE -eq 0)
    $now = (git rev-parse "refs/heads/$($b.Name)" 2>$null)
    if (-not $ok -or "$now".Trim() -ne $b.Sha) { Write-Host "FAILED to restore branch $($b.Name)."; $res.Failed = $true }
    else { Write-Host "Restored unfinished branch $($b.Name) that a run deleted."; $res.Restored = $true }
  }
  return $res
}
# A deleted branch is excused ONLY when its ticket is verified merged (Jira, GitHub, green CI and the ledger, via reconcile)
# AND every commit the snapshot held is contained in the verified merged head: the snapshot head equals it or is an
# ancestor of it (a run may legitimately add commits before it merges). Anything unverified stays a restoration alarm.
function Get-VerifiedMergedBranches($branches, $recByTicket) {
  $keep = @()
  $nowBranch = @(Get-BranchSnapshot | ForEach-Object { $_.Name })
  foreach ($b in $branches) {
    if ($nowBranch -contains $b.Name) { continue }
    if ($b.Name -notmatch '^(GSX-\d+)-') { continue }
    $t = $Matches[1]
    if (-not $recByTicket.ContainsKey($t)) { $recByTicket[$t] = Test-Reconcile $t 'merged' }
    $rec = $recByTicket[$t]
    if (-not ($rec -and $rec.ok -and $rec.mergedHead)) { continue }
    $mh = "$($rec.mergedHead)"
    if ($mh -notmatch '^[0-9a-f]{40}$' -or $b.Sha -notmatch '^[0-9a-f]{40}$') { continue }
    if ($b.Sha -eq $mh) { $keep += $b.Name; continue }
    git cat-file -e "$mh^{commit}" 2>$null
    if ($LASTEXITCODE -ne 0) { git fetch -q origin $mh 2>$null | Out-Null }
    git merge-base --is-ancestor $b.Sha $mh 2>$null
    if ($LASTEXITCODE -eq 0) { $keep += $b.Name }
  }
  return $keep
}
function Save-Recovery($stashes, $branches, $status) {
  [IO.File]::WriteAllText($recoveryFile, (@{ status = $status; at = (Get-Date).ToString('s'); stashes = @($stashes); branches = @($branches) } | ConvertTo-Json -Depth 4), $utf8)
}

# Deterministic, read-only reconciliation (Jira REST + gate ledger + GitHub). No model turn, no model-reported status.
function Test-Reconcile([string]$ticket, [string]$claim) {
  try { return (& node $reconcile --ticket $ticket --claim $claim --state-dir $StateDir --append --out-dir $telemetry | ConvertFrom-Json) } catch { return [pscustomobject]@{ ok = $false; reasons = @('reconcile failed: evidence unavailable') } }
}
# Live authority from Jira (not the local file) - checked before every claim, resume and completion.
function Test-Grant {
  try { $g = (& node $gate auth-check --live --state-dir $StateDir) | ConvertFrom-Json; return $g } catch { return [pscustomobject]@{ ok = $false; reason = 'authority could not be verified' } }
}
# Cumulative usage per authorization survives runner restarts.
function Usage-Command([string]$command, [string[]]$extra = @()) {
  try { return (& node $usageTool $command $StateDir @extra) | ConvertFrom-Json }
  catch { return [pscustomobject]@{ ok = $false; reason = 'usage state unavailable' } }
}
# One claude run with a hard wall-clock cap; the whole process tree is killed on timeout.
function Get-Descendants([int]$parent) { $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue); $ids = @($parent); $seen = @(); while ($ids.Count) { $next = @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { [int]$_.ProcessId }); $next = @($next | Where-Object { $seen -notcontains $_ }); $seen += $next; $ids = $next }; return $seen }
function Invoke-Claude($cliArgs, $stdin, [double]$timeoutSec) {
  $wd = (Get-Location).Path
  $job = Start-Job -ScriptBlock { param($e, $a, $i, $w) Set-Location $w; $o = ($i | & $e @a 2>&1 | ForEach-Object { "$_" }) -join "`n"; [pscustomobject]@{ Out = $o; Exit = $LASTEXITCODE } } -ArgumentList $ClaudeExe, $cliArgs, $stdin, $wd
  if (Wait-Job $job -Timeout ([Math]::Max(1, $timeoutSec))) { $r = Receive-Job $job; Remove-Job $job -Force; return [pscustomobject]@{ Out = $r.Out; Exit = $r.Exit; TimedOut = $false } }
  foreach ($id in (Get-Descendants $PID)) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
  Stop-Job $job -ErrorAction SilentlyContinue; Remove-Job $job -Force -ErrorAction SilentlyContinue
  return [pscustomobject]@{ Out = ''; Exit = 124; TimedOut = $true }
}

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
# A live runner keeps its LOCK open for as long as it lives and the OS releases the handle when it dies, so "can the file be
# opened exclusively" says whether a runner is alive. A PID check cannot: after a reboot or a crash another process may have
# reused the PID, and the next start would then see a "running" runner that does not exist and exit 4 (never retried).
function Test-LockHeld([string]$path) {
  for ($i = 0; $i -lt 3; $i++) {
    try { $probe = [IO.File]::Open($path, 'Open', 'ReadWrite', 'None'); $probe.Dispose(); return $false }
    catch [System.IO.FileNotFoundException] { return $false }
    catch { Start-Sleep -Milliseconds 300 }   # held, or a scanner has it for a moment: look again before believing it
  }
  return $true
}
if (Test-Path $lockFile) {
  $holder = $null; try { $holder = Get-Content $lockFile -Raw | ConvertFrom-Json } catch {}
  if (Test-LockHeld $lockFile) { Write-Host "Another autopilot is running (pid $($holder.pid), since $($holder.started)). Exiting."; exit 4 }
  Write-Host 'Removing a stale LOCK from a run that did not exit cleanly.'
  Remove-Item $lockFile -Force
}
try { $lock = [IO.File]::Open($lockFile, 'CreateNew', 'Write', 'Read') } catch { Write-Host 'Could not take the LOCK (another instance started at the same moment). Exiting.'; exit 4 }
$bytes = $utf8.GetBytes((@{ pid = $PID; started = (Get-Date).ToString('s') } | ConvertTo-Json)); $lock.Write($bytes, 0, $bytes.Length); $lock.Flush()

$terminal = 'unknown'; $done = 0; $standing = $false; $idleChecks = 0
try {
  # ---- Settings: config file, then parameters ---------------------------------------------------
  if (-not $ConfigPath) { $ConfigPath = Join-Path $PSScriptRoot 'autopilot.config.json' }
  $cfg = [pscustomobject]@{ model = $null; effort = $null; fallbackModel = $null; disableSlashCommands = $false; maxBudgetUsd = 0; permissionMode = 'auto' }
  if (Test-Path $ConfigPath) { $c = Get-Content $ConfigPath -Raw | ConvertFrom-Json; foreach ($p in $c.PSObject.Properties) { if ($p.Name -notlike '_*') { $cfg | Add-Member -NotePropertyName $p.Name -NotePropertyValue $p.Value -Force } } }
  if ($Model)  { $cfg.model = $Model }
  if ($Effort) { $cfg.effort = $Effort }

  # ---- Explicit, bounded, expiring authorization (written by the owner, never by autopilot) -------
  $auth = Test-Grant
  $authId = if ($auth) { $auth.id } else { $null }
  if (-not $auth -or -not $auth.ok) {
    $terminal = 'not-authorized'; $MaxTickets = 0
    Write-Host ("No valid, live authorization in {0}: {1}. See docs/AUTOPILOT.md section 0a." -f (Join-Path $StateDir 'AUTHORIZATION.json'), $(if ($auth) { $auth.reason } else { 'unreadable' }))
  } elseif ($auth.scope -eq 'standing') {
    # Standing grant: no ticket or lifetime ceiling and no expiry; every run and every UTC day is capped instead.
    $standing = $true
    # An explicit -MaxTickets is a runner-level bound for a supervised first run; by default there is none.
    if (-not $PSBoundParameters.ContainsKey('MaxTickets')) { $MaxTickets = [int]::MaxValue }
    $maxRunMin = [double]$auth.limits.maxRunMinutes
    # The per-run limit is a hung-process watchdog. There is no daily cap and no dollar cap (owner directive, AECO-23 comment
    # 10138): runtime and estimated cost are telemetry. limits.maxDailyMinutes in an older grant is ignored.
  } else {
    if ($auth.maxTickets -lt $MaxTickets) { $MaxTickets = [int]$auth.maxTickets }
    # The grant's ceilings are enforced, never merely printed; runtime and cost carry across restarts (usage.json).
    if ($MaxRuntimeMinutes -le 0 -or $auth.limits.maxRuntimeMinutes -lt $MaxRuntimeMinutes) { $MaxRuntimeMinutes = [int]$auth.limits.maxRuntimeMinutes }
    $budgetCap = [double]$auth.limits.maxBudgetUsd
  }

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

  if ($terminal -eq 'unknown' -and -not $can['--output-format']) { $terminal = 'unsupported-limit'; Write-Host 'The installed CLI cannot return structured usage. Stopping.' }
  if ($terminal -eq 'unknown' -and -not $standing -and -not $can['--max-budget-usd']) { $terminal = 'unsupported-limit'; Write-Host 'The installed CLI cannot enforce the budget of a bounded grant. Stopping.' }
  # Subscription only: any API key or cloud-provider route would bill per token, so refuse to run with one configured.
  $paid = @('ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_USE_BEDROCK','CLAUDE_CODE_USE_VERTEX','CLAUDE_CODE_USE_FOUNDRY') | Where-Object { [Environment]::GetEnvironmentVariable($_) }
  if ($terminal -eq 'unknown' -and $paid) { $terminal = 'paid-api-configured'; Write-Host ("A paid API route is configured ({0}). Autopilot uses the subscription only. Remove it and start again." -f ($paid -join ', ')) }
  # Keep test workers small: leftover Jest/Vitest worker pools were the cause of repeated low-memory kills.
  if (-not $env:GSX_TEST_WORKERS) { $env:GSX_TEST_WORKERS = '2' }
  $prompt = Get-Content (Join-Path $repo 'docs\AUTOPILOT.md') -Raw
  if ($terminal -eq 'unknown') { $prompt += "`n`n## Authorization for this batch`n" + ((& node $gate summary --state-dir $StateDir) -join "`n") }
  $resumePrompt = 'You were interrupted by a usage limit. Continue exactly where you stopped: check git status, the open PR and the Jira issue first, do not redo finished steps, and end with the single AUTOPILOT result line.'
  $started = Get-Date
  # Batch progress comes from the ledger so a restart cannot reset the ticket count.
  if ($terminal -eq 'unknown') { try { $st = (& node $gate status --state-dir $StateDir) | ConvertFrom-Json; if ($LASTEXITCODE -ne 0) { throw 'batch ledger unreadable' }; $done = @($st.completed).Count + @($st.needsOwner).Count } catch { $terminal = 'not-authorized' } }
  # A crash during a run leaves recovery.json in-run: verify nothing was lost before doing anything else.
  if ($terminal -eq 'unknown' -and (Test-Path $recoveryFile)) {
    $rc = $null; try { $rc = Get-Content $recoveryFile -Raw | ConvertFrom-Json } catch {}
    if ($rc -and $rc.status -eq 'in-run') {
      $recMerged = @{}
      $keepVerified = @(Get-VerifiedMergedBranches @($rc.branches) $recMerged)
      # A branch is excused only after its merge is recorded in the ledger by a live-authorized, successful 'complete'.
      # (Reconcile has already required the Jira merge marker and In Review, so no second sync is run.) If recording fails,
      # the branch is NOT excused: it is restored, the evidence stays intact and the batch stops for the owner.
      $keepStart = @(); $completeFailed = @()
      foreach ($k in $keepVerified) {
        $kt = ($k -split '-')[0..1] -join '-'
        $okc = $false
        $gr = Test-Grant
        if ($gr.ok -and $gr.grantDigest -eq $auth.grantDigest) { try { $cj = (& node $gate complete $kt --state-dir $StateDir) | ConvertFrom-Json; $okc = ($LASTEXITCODE -eq 0 -and $cj.ok) } catch { $okc = $false } }
        if ($okc) { $keepStart += $k; Write-Host "Branch $k was deleted after a verified merge, now recorded as complete; not an alarm." }
        else { $completeFailed += $kt; Write-Host "Could not record the verified merge of $kt in the ledger; restoring its branch and stopping for the owner." }
      }
      $rr = Restore-Lost @($rc.stashes) @($rc.branches) $keepStart
      if ($completeFailed.Count -gt 0 -and -not $rr.Failed) { $rr = [pscustomobject]@{ Restored = $true; Failed = $false } }
      if ($rr.Failed) { $terminal = 'recovery-failed'; Write-Host 'Recovery of work from an interrupted run failed. Stopping for the owner.' }
      elseif ($rr.Restored) { $terminal = 'recovery-restored'; Write-Host 'Work lost by an interrupted run was restored. Stopping for the owner.' }
    }
  }
  # Standing grants settle a run that was cut off (crash, kill, reboot) from its measured elapsed time; no dollar figure is invented.
  # Safe here: this process holds the single-instance lock, so nothing else is running.
  if ($terminal -eq 'unknown' -and $standing) {
    $si = $null; try { $si = (& node $usageTool 'settle-interrupted' $StateDir) | ConvertFrom-Json } catch {}
    if (-not $si -or -not $si.ok) { $terminal = 'usage-unknown'; Write-Host 'Could not settle the accounting of an interrupted run. Stopping for the owner.' }
    elseif ($si.settled) { Write-Host ("Settled an interrupted run from measured time ({0:N1} min); its dollar estimate is unknown and informational." -f [double]$si.minutes) }
  }
  $waits = 0; $retries = 0; $crashes = 0; $resumes = 0; $resumeId = $null
  # Standing mode: look for work with a deterministic, model-free gate call before every fresh run.
  function Test-WorkAvailable { try { $w = (& node $gate work-available --state-dir $StateDir) | ConvertFrom-Json; if ($LASTEXITCODE -ne 0 -or -not $w.ok) { return $null }; return $w } catch { return $null } }

  # ---- Persisted checkpoint: continue an interrupted batch after a runner restart ---------------
  if (Test-Path $stateFile) {
    $prev = $null; try { $prev = Get-Content $stateFile -Raw | ConvertFrom-Json } catch {}
    if ($prev -and $prev.authId -and $prev.authId -eq $authId -and ($prev.status -in 'waiting-limit', 'running') -and $prev.sessionId -and $can['--resume']) {
      Write-Host "Checkpoint found: session $($prev.sessionId) was interrupted ($($prev.status)). Resuming it."
      $resumeId = $prev.sessionId; $waits = [int]$prev.waits; $resumes = [int]$prev.resumes
      if ($prev.resumeAt) { $left = ([datetime]$prev.resumeAt - (Get-Date)).TotalSeconds; if ($left -gt 0 -and -not (Wait-Interruptible ($left / $SleepScale))) { $terminal = 'stopped' } }
    }
  }

  while ($done -lt $MaxTickets -and $terminal -eq 'unknown') {
    if (Stop-Requested) { $terminal = 'stopped'; Write-Host 'STOP file found. Stopping.'; break }
    # Authority, runtime and cost are re-checked before every claim or resume, from Jira and usage.json.
    $g0 = Test-Grant
    if (-not $g0.ok -or $g0.grantDigest -ne $auth.grantDigest) { $terminal = 'authority-lost'; Write-Host "Authority is no longer valid: $($g0.reason). Stopping; work stays on its branch."; break }
    $use = Usage-Command 'get'
    if (-not $use.ok) { $terminal = 'usage-unknown'; Write-Host "Usage evidence unavailable: $($use.reason). Stopping."; break }
    if ($standing) {
      if (-not $resumeId) {
        $work = Test-WorkAvailable
        if ($null -eq $work) {
          $retries++
          $naptime = if ($retries -gt $MaxRetries) { 3600 } else { 900 }
          Write-Host "Could not read the backlog (Jira or GitHub unavailable). Trying again in $([int]($naptime / 60)) minutes."
          Write-State @{ authId = $authId; status = 'waiting-retry'; retries = $retries; ticketsDone = $done }
          if (-not (Wait-Interruptible $naptime)) { $terminal = 'stopped'; break }
          continue
        }
        $retries = 0
        if ([int]$work.count -eq 0) {
          $idleChecks++
          if ($MaxIdleChecks -gt 0 -and $idleChecks -ge $MaxIdleChecks) { $terminal = 'idle'; Write-Host 'No eligible work (idle check limit).'; break }
          Write-Host "No eligible work. Checking the backlog again in $IdleCheckMinutes minutes."
          Write-State @{ authId = $authId; status = 'idle-waiting'; lastCheck = (Get-Date).ToString('s'); nextCheck = (Get-Date).AddMinutes($IdleCheckMinutes).ToString('s'); ticketsDone = $done }
          if (-not (Wait-Interruptible ($IdleCheckMinutes * 60))) { $terminal = 'stopped'; break }
          continue
        }
        $idleChecks = 0
      }
    } else {
      if ([double]$use.minutes -ge $MaxRuntimeMinutes) { $terminal = 'runtime-limit'; Write-Host "Runtime limit of $MaxRuntimeMinutes minutes (cumulative across restarts) reached. Stopping."; break }
      if ([double]$use.usd -ge $budgetCap) { $terminal = 'budget-limit'; Write-Host "Cost ceiling of USD $budgetCap reached. Stopping."; break }
    }

    if ($MinFreeMemoryMB -gt 0) {
      $freeMB = { [int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024) }
      if ((& $freeMB) -lt $MinFreeMemoryMB) {
        Write-Host ("Free memory {0} MB is below {1} MB. Waiting before the next run (nothing is lost)." -f (& $freeMB), $MinFreeMemoryMB)
        Write-State @{ authId = $authId; status = 'waiting-memory'; sessionId = $resumeId; ticketsDone = $done }
        while ((& $freeMB) -lt $MinFreeMemoryMB) {
          $idleChecks++
          if ($MaxIdleChecks -gt 0 -and $idleChecks -ge $MaxIdleChecks) { $terminal = 'memory-wait'; break }
          if (-not (Wait-Interruptible 60)) { $terminal = 'stopped'; break }
        }
        if ($terminal -ne 'unknown') { break }
      }
    }
    $runId = 'run-{0}-{1}' -f (Get-Date -Format 'yyyyMMdd-HHmmss'), ([guid]::NewGuid().ToString('N'))
    $log = Join-Path $StateDir "$runId.json"
    $cliArgs = @() + $baseArgs
    if (-not $standing) {
      $remainingBudget = [Math]::Floor(($budgetCap - [double]$use.usd) * 10000) / 10000
      if ($cfg.maxBudgetUsd -gt 0) { $remainingBudget = [Math]::Min($remainingBudget, [double]$cfg.maxBudgetUsd) }
      if ($remainingBudget -le 0) { $terminal = 'budget-limit'; break }
      $cliArgs += @('--max-budget-usd', $remainingBudget.ToString('0.0000', [Globalization.CultureInfo]::InvariantCulture))
    }
    if ($resumeId -and $can['--resume']) { $sessionId = $resumeId; $cliArgs += @('--resume', $resumeId); $stdin = $resumePrompt; $mode = 'resume' }
    else { $sessionId = [guid]::NewGuid().ToString(); if ($can['--session-id']) { $cliArgs += @('--session-id', $sessionId) }; $stdin = $prompt; $mode = 'fresh' }
    Write-Host ("`n=== {0} ({1}) {2}/{3} tickets done; log {4}" -f $runId, $mode, $done, $MaxTickets, $log)
    Write-State @{ authId = $authId; status = 'running'; runId = $runId; sessionId = $sessionId; mode = $mode; startedAt = (Get-Date).ToString('s'); ticketsDone = $done; waits = $waits; resumes = $resumes }

    $stashBefore = @(Get-StashSnapshot); $branchBefore = @(Get-BranchSnapshot)
    Save-Recovery $stashBefore $branchBefore 'in-run'   # persisted BEFORE the process starts
    $capSec = if ($standing) { $maxRunMin * 60 } else { ([double]$MaxRuntimeMinutes - [double]$use.minutes) * 60 }
    if ($MaxRunSeconds -gt 0) { $capSec = [Math]::Min($capSec, $MaxRunSeconds) }
    $reservation = Usage-Command 'reserve' @($runId)
    if (-not $reservation.ok) { $terminal = 'usage-unknown'; Write-Host 'Could not reserve run accounting. Stopping.'; break }
    $t0 = Get-Date
    $cr = Invoke-Claude $cliArgs $stdin $capSec
    $out = $cr.Out; $exit = $cr.Exit
    [IO.File]::WriteAllText($log, $out, $utf8)
    $elapsed = ((Get-Date) - $t0).TotalMinutes.ToString('R', [Globalization.CultureInfo]::InvariantCulture)
    $accounted = Usage-Command 'settle' @($runId, $elapsed, $log)
    if ($cr.TimedOut -or -not $accounted.ok) {
      $terminal = $(if ($cr.TimedOut) { 'run-timeout' } else { 'usage-unknown' })
      Write-Host 'Run accounting is incomplete or timed out. Stopping; owner reconciliation required.'
      $rrT = Restore-Lost $stashBefore $branchBefore @()
      if ($rrT.Failed) { $terminal = 'recovery-failed' }
      else { Save-Recovery (Get-StashSnapshot) (Get-BranchSnapshot) 'checked' }
      break
    }

    $json = & node $classify $log --exit $exit --run $runId --append --out-dir $telemetry --wait $LimitWaitMinutes
    try { $r = $json | ConvertFrom-Json } catch { $r = [pscustomobject]@{ outcome = 'CRASH'; detail = 'classifier failed'; sleepSeconds = 0; sessionId = $null } }
    if ($r.sessionId) { $sessionId = $r.sessionId }
    Write-Host ("Outcome: {0} {1}" -f $r.outcome, $r.detail)
    # A CONTINUE is verified first; only a branch whose exact head is verified merged may disappear.
    $rec = $null; $keep = @()
    if ($r.outcome -eq 'CONTINUE') {
      $rec = Test-Reconcile $r.ticket $r.claim
      if ($rec.ok -and $r.claim -eq 'merged' -and $rec.mergedHead) { $keep = @(Get-VerifiedMergedBranches @($branchBefore | Where-Object { $_.Name -like "$($r.ticket)-*" }) @{ $r.ticket = $rec }) }
    }
    $rr = Restore-Lost $stashBefore $branchBefore $keep
    if (-not $rr.Failed) { Save-Recovery (Get-StashSnapshot) (Get-BranchSnapshot) 'checked' }
    if ($rr.Failed) { $terminal = 'recovery-failed'; Write-Host 'Stopping the batch: a run removed unfinished work and it could NOT be restored. The owner must look.'; break }
    if ($rr.Restored) { $terminal = 'recovery-restored'; Write-Host 'Stopping the batch: a run removed unfinished work. It was restored; the owner should look.'; break }
    if (-not $standing -and [double]$accounted.usd -gt $budgetCap) { $terminal = 'budget-limit'; break }
    $resumeId = $null

    switch ($r.outcome) {
      'CONTINUE' {
        # A completion claim counts only after Jira and GitHub agree and the gate ledger accepts it.
        $g = $null
        $completionGrant = Test-Grant
        if ($rec.ok -and $completionGrant.ok -and $completionGrant.grantDigest -eq $auth.grantDigest) { $g = (& node $gate $(switch ($r.claim) { 'merged' { 'complete' } 'awaiting-review' { 'awaiting-review' } default { 'needs-owner' } }) $r.ticket --state-dir $StateDir) | ConvertFrom-Json }
        if ($rec.ok -and $g -and $g.ok) { $done++; $waits = 0; $retries = 0; $crashes = 0; $resumes = 0; Write-State @{ authId = $authId; status = 'idle'; lastRun = $runId; lastOutcome = 'CONTINUE'; ticketsDone = $done } }
        else { $terminal = 'unreconciled'; Write-Host ("Claim '{0} {1}' does not match reality: {2}. Stopping; see {3}" -f $r.ticket, $r.claim, ($(if (-not $rec.ok) { $rec.reasons } elseif ($g) { $g.reason } else { 'authority lost before completion' }) -join '; '), $log) }
      }
      { $_ -in 'CONFLICT', 'UNVERIFIED' } { $terminal = 'unreconciled'; Write-Host "Completion marker not trustworthy ($($r.outcome)): $($r.detail). Stopping; see $log" }
      'IDLE'     {
        if (-not $standing) { $terminal = 'idle'; Write-Host 'Nothing left that autopilot may do.' }
        else {
          # The backlog check said there was work but the run found none it may do (blocked, needs-owner): do not spin.
          $idleChecks++
          if ($MaxIdleChecks -gt 0 -and $idleChecks -ge $MaxIdleChecks) { $terminal = 'idle'; break }
          Write-State @{ authId = $authId; status = 'idle-waiting'; lastRun = $runId; lastCheck = (Get-Date).ToString('s'); nextCheck = (Get-Date).AddMinutes($IdleCheckMinutes).ToString('s'); ticketsDone = $done }
          if (-not (Wait-Interruptible ($IdleCheckMinutes * 60))) { $terminal = 'stopped'; break }
        }
      }
      'STOP'     { $terminal = 'stopped-by-autopilot'; Write-Host "Autopilot stopped itself: $($r.detail). See $log" }
      'RETRY'    {
        $retries++
        if ($retries -gt $MaxRetries -and -not $standing) { $terminal = 'retries-exhausted'; break }
        $naptime = if ($retries -gt $MaxRetries) { 3600 } else { 900 }
        Write-Host "Temporary problem. Retrying in $([int]($naptime / 60)) minutes."
        Write-State @{ authId = $authId; status = 'waiting-retry'; runId = $runId; retries = $retries }
        if (-not (Wait-Interruptible $naptime)) { $terminal = 'stopped'; break }
      }
      'LIMIT'    {
        $waits++
        if ($waits -gt $MaxLimitWaits -and -not $standing) { $terminal = 'limit-exhausted'; Write-Host 'Usage limit persists. Stopping; all work is preserved on its branch, stash or session.'; break }
        $resumable = ($resumes -lt $MaxResumes) -and $can['--resume'] -and $sessionId
        Write-Host ("Usage limit. Waiting {0} min (wait {1}); next run will {2}." -f [int]($r.sleepSeconds / 60), $waits, $(if ($resumable) { "resume session $sessionId" } else { 'start fresh' }))
        Write-State @{ authId = $authId; status = 'waiting-limit'; runId = $runId; sessionId = $sessionId; resumeAt = (Get-Date).AddSeconds($r.sleepSeconds).ToString('s'); waits = $waits; resumes = $resumes }
        $crashes = 0
        if (-not (Wait-Interruptible $r.sleepSeconds)) { $terminal = 'stopped'; break }
        if ($resumable) { $resumeId = $sessionId; $resumes++ }
      }
      default    {
        $crashes++
        if ($crashes -gt $MaxCrashes) { $terminal = 'crashed'; Write-Host "Runs ended without a result line $MaxCrashes times in a row. Stopping. See $log"; break }
        Write-Host "Run ended without a result line ($crashes/$MaxCrashes). Retrying in 5 minutes. See $log"
        Write-State @{ authId = $authId; status = 'waiting-crash'; runId = $runId; crashes = $crashes }
        if (-not (Wait-Interruptible 300)) { $terminal = 'stopped'; break }
      }
    }
    if ($terminal -ne 'unknown') { break }
  }
  if ($terminal -eq 'unknown') { $terminal = if ($done -ge $MaxTickets) { 'batch-complete' } else { 'ended' } }
}
finally {
  # One authoritative terminal record per batch.
  Write-State @{ authId = $authId; status = 'finished'; terminal = $terminal; ticketsDone = $done; finishedAt = (Get-Date).ToString('s') }
  Add-Content -Path (Join-Path $StateDir 'batches.jsonl') -Value (@{ at = (Get-Date).ToString('s'); authId = $authId; terminal = $terminal; ticketsDone = $done } | ConvertTo-Json -Compress)
  if ($lock) { $lock.Dispose() }
  Remove-Item $lockFile -Force -ErrorAction SilentlyContinue
}
if ($terminal -eq 'not-authorized') { exit 5 }
Write-Host "`nFinished: $terminal, $done ticket(s) completed this batch. Review them in Jira with: labels = auto-merged"
