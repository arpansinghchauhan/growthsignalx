<#
  Runs Autopilot as a persistent Windows Scheduled Task and gives simple control commands.
  Windows PowerShell 5.1. No extra infrastructure: one scheduled task, one log directory.

    .\scripts\autopilot-service.ps1 install -StateDir <dir> [-JiraBaseUrl <gateway url>]   register the task (logon trigger)
    .\scripts\autopilot-service.ps1 status  [-Detail]       task, runner, STOP, state, usage; -Detail adds sanitised task evidence
    .\scripts\autopilot-service.ps1 start                   remove STOP (explicit owner action) and start the task
    .\scripts\autopilot-service.ps1 stop    [-Now]          write STOP and wait for a safe stop; -Now also ends the task at once
    .\scripts\autopilot-service.ps1 restart
    .\scripts\autopilot-service.ps1 ensure                recover from an UNCLEAN death only (what the watchdog task runs every 5 minutes)
    .\scripts\autopilot-service.ps1 install-watchdog      register / remove only the watchdog task (the runner task is not touched)
    .\scripts\autopilot-service.ps1 uninstall-watchdog
    .\scripts\autopilot-service.ps1 uninstall               remove the task (state directory and history are never touched)
    .\scripts\autopilot-service.ps1 run                     what the task executes (not for interactive use)

  Safety properties (docs/AUTOPILOT.md section 6):
    - one instance: the task ignores a second start, and the runner's LOCK refuses a duplicate;
    - the task retries ONLY a crash. STOP, revocation (not-authorized), a duplicate instance and every terminal stop that needs
      the owner (unreconciled, recovery-restored, authority-lost, paid-api-configured ...) exit 0 and are never retried;
    - the watchdog (GSX-88) starts the task ONLY when the runner died without a clean finish: never over STOP, never after a
      clean terminal (those need the owner), never while a LOCK is held or the task is running, at most N restarts an hour;
    - a retried start still honours STOP, the live authorization check, memory backoff and interrupted-run recovery;
    - the credential is read from a DPAPI-protected Export-Clixml file into this process's environment only, and any
      occurrence of it is redacted from the log;
    - the log is UTF-8, readable while the runner runs, and rotated by size; only log files are ever rotated or deleted.
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)][ValidateSet('install', 'uninstall', 'status', 'start', 'stop', 'restart', 'run', 'ensure', 'install-watchdog', 'uninstall-watchdog')][string]$Command = 'status',
  [string]$StateDir,
  [string]$TaskName = 'GSX-Autopilot',
  [string]$CredentialFile = (Join-Path $HOME '.gsx-autopilot\jira-service-account.xml'),
  [string]$JiraBaseUrl,
  [string]$ClaudeExe = (Join-Path $HOME '.gsx-autopilot\claude-no-owner-jira.ps1'),
  [string]$LogDir = (Join-Path $HOME '.gsx-autopilot\logs'),
  [string]$LegacyLog = (Join-Path $HOME '.gsx-autopilot\launcher.log'),   # written by the earlier launcher (UTF-16 or mixed)
  [double]$RestartMinutes = 5,     # wait before relaunching a crashed runner
  [int]$MaxCrashRetries = 20,      # consecutive crashes before the launcher gives up (the scheduler then retries as a backstop)
  [int]$WatchdogMaxRestartsPerHour = 4,   # the watchdog gives up for the hour after this many restarts and asks for the owner
  [int]$MaxLogMB = 5,
  [int]$KeepLogs = 5,
  [string]$RunnerScript,           # default: autopilot.ps1 next to this script
  [string]$RunnerArgs = '',        # extra runner parameters, space separated (used by the fixture tests)
  [switch]$Now,
  [switch]$Detail,
  [switch]$DotSource              # load the functions only (tests)
)
$ErrorActionPreference = 'Stop'
if (-not $RunnerScript) { $RunnerScript = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'autopilot.ps1' }
$utf8 = New-Object System.Text.UTF8Encoding($false)

# ---- exit code policy: the ONLY thing that makes the scheduler retry -------------------------------------------------
# 0 normal terminals, 3 STOP, 4 duplicate instance, 5 not authorised -> exit 0 (no retry). Anything else is a crash -> 1 (retry).
function Get-TaskExitCode([int]$RunnerExit) { if ($RunnerExit -in 0, 3, 4, 5) { 0 } else { 1 } }

# ---- log: UTF-8, shared read, size rotation, redaction ----------------------------------------------------------------
$script:logWriter = $null; $script:logPath = $null; $script:secrets = @()
function Open-Log {
  New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
  $script:logPath = Join-Path $LogDir 'autopilot.log'
  $fs = New-Object System.IO.FileStream($script:logPath, [IO.FileMode]::Append, [IO.FileAccess]::Write, ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
  $script:logWriter = New-Object System.IO.StreamWriter($fs, $utf8)
  $script:logWriter.AutoFlush = $true
}
function Rotate-Log {
  # Only autopilot.log and its numbered copies are touched. State, accounting, recovery and run evidence live elsewhere.
  if ($script:logWriter) { $script:logWriter.Dispose(); $script:logWriter = $null }
  for ($i = $KeepLogs; $i -ge 1; $i--) {
    $src = if ($i -eq 1) { $script:logPath } else { "$($script:logPath).$($i - 1)" }
    $dst = "$($script:logPath).$i"
    if (Test-Path $src) { if (Test-Path $dst) { Remove-Item $dst -Force }; Move-Item $src $dst -Force }
  }
  Open-Log
}
function Protect-Text([string]$t) { foreach ($s in $script:secrets) { if ($s -and $s.Length -ge 6) { $t = $t.Replace($s, '***') } }; return $t }
function Write-Log([string]$m) {
  if (-not $script:logWriter) { Open-Log }
  if ($script:logWriter.BaseStream.Length -gt ($MaxLogMB * 1MB)) { Rotate-Log }
  foreach ($line in ((Protect-Text $m) -split "`r?`n")) { if ($line.Trim()) { $script:logWriter.WriteLine(("{0:u} {1}" -f (Get-Date), $line)) } }
}

# A log written by an older launcher may be UTF-16, BOM-prefixed or mixed. It is never appended to or displayed: it is moved
# aside byte for byte and a fresh UTF-8 log is started. A clean UTF-8 log is simply continued.
function Test-CleanUtf8([string]$path) {
  $fs = $null
  try {
    $fs = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite,Delete'); $b = New-Object byte[] ($fs.Length); [void]$fs.Read($b, 0, $b.Length)
    if ($b.Length -ge 2 -and (($b[0] -eq 0xFF -and $b[1] -eq 0xFE) -or ($b[0] -eq 0xFE -and $b[1] -eq 0xFF))) { return $false }
    if ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF) { return $false }
    if ($b -contains 0) { return $false }
    [void](New-Object System.Text.UTF8Encoding($false, $true)).GetString($b)
    return $true
  } catch { return $false } finally { if ($fs) { $fs.Dispose() } }
}
function Protect-LegacyLogs {
  New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $cur = Join-Path $LogDir 'autopilot.log'
  if ((Test-Path $cur) -and -not (Test-CleanUtf8 $cur)) {
    Move-Item $cur (Join-Path $LogDir "autopilot.legacy-$stamp.log") -Force
    Write-Log 'service: preserved a log with a legacy encoding as autopilot.legacy-*.log and started a fresh UTF-8 log'
  }
  if ($LegacyLog -and (Test-Path $LegacyLog)) {
    try { Move-Item $LegacyLog (Join-Path $LogDir "launcher.legacy-$stamp.log") -Force; Write-Log 'service: preserved the earlier launcher log as launcher.legacy-*.log (not displayed)' }
    catch { Write-Log 'service: the earlier launcher log is still in use and was left in place' }
  }
}

# ---- liveness and the watchdog decision (pure, tested) -----------------------------------------------------------------
# A live runner keeps its LOCK open for as long as it lives; the OS releases the handle when it dies. "Can the file be opened
# exclusively" therefore says whether a runner is alive, and unlike a PID check it cannot be fooled by a PID that another
# program reused after a reboot or a crash.
function Test-LockHeld([string]$path) {
  if (-not (Test-Path $path)) { return $false }
  for ($i = 0; $i -lt 3; $i++) {
    try { $probe = [IO.File]::Open($path, 'Open', 'ReadWrite', 'None'); $probe.Dispose(); return $false }
    catch [System.IO.FileNotFoundException] { return $false }
    catch { Start-Sleep -Milliseconds 300 }
  }
  return $true
}
# Restart only an unclean death, and only on evidence that is readable and unambiguous. $f: stopExists, lockHeld, taskState,
# status (state.json), terminal, recentRestarts, maxRestarts, plus the fail-closed problems found while gathering the facts:
# stateProblem (state.json present but unreadable or of an unknown shape), historyProblem (watchdog.json present but corrupt),
# orphanProblem (a process that may still be the dead runner's writer). Any problem holds: no restart, nothing overwritten.
function Get-WatchdogDecision($f) {
  if ($f.stopExists) { return @{ action = 'none'; reason = 'STOP is present' } }
  if ($f.lockHeld) { return @{ action = 'none'; reason = 'a runner holds the LOCK' } }
  if ("$($f.taskState)" -eq 'Running') { return @{ action = 'none'; reason = 'the task is running (launcher alive or starting)' } }
  if ($f.stateProblem) { return @{ action = 'hold'; reason = "runner state is ambiguous ($($f.stateProblem)); not restarting on a guess, the owner must look" } }
  if (-not $f.status) { return @{ action = 'none'; reason = 'no runner state yet: the first start is an owner action' } }
  if ("$($f.status)" -eq 'finished') { return @{ action = 'none'; reason = "the runner finished cleanly ($($f.terminal)); that needs the owner and is never restarted automatically" } }
  if ($f.historyProblem) { return @{ action = 'hold'; reason = "restart history is unreliable ($($f.historyProblem)); not restarting without knowing how often it already restarted. The file was left as it is" } }
  if ([int]$f.recentRestarts -ge [int]$f.maxRestarts) { return @{ action = 'hold'; reason = "$($f.recentRestarts) automatic restarts in the last hour did not keep it alive; the owner must look" } }
  if ($f.orphanProblem) { return @{ action = 'hold'; reason = "$($f.orphanProblem); not starting a second writer" } }
  return @{ action = 'start'; reason = "the runner died without a clean finish (last status '$($f.status)')" }
}

$script:KnownStatuses = 'running', 'idle', 'idle-waiting', 'waiting-retry', 'waiting-memory', 'waiting-limit', 'waiting-crash', 'finished'
# A JSON object file that may be absent but must not be damaged. A read that races the writer is tried twice.
function Read-JsonStrict([string]$path) {
  if (-not (Test-Path $path)) { return @{ ok = $true; missing = $true; value = $null } }
  for ($i = 0; $i -lt 2; $i++) {
    try {
      $raw = [IO.File]::ReadAllText($path)
      if (-not $raw.Trim()) { throw 'empty file' }
      if (-not $raw.TrimStart().StartsWith('{')) { throw 'not a JSON object' }   # Windows PowerShell wraps a JSON array in an object, so look at the text
      $v = $raw | ConvertFrom-Json
      if ($null -eq $v -or $v -isnot [pscustomobject]) { throw 'not a JSON object' }
      return @{ ok = $true; missing = $false; value = $v }
    } catch { $why = "$($_.Exception.Message)"; if ($i -eq 0) { Start-Sleep -Milliseconds 500 } }
  }
  return @{ ok = $false; missing = $false; value = $null; reason = $why }
}
# Restart times inside the last hour; every entry must parse and none may lie in the future (a clock that went backwards
# would hide earlier restarts). Anything else makes the history unreliable.
function Get-RestartHistory($w, [datetime]$asOf) {
  $times = @()
  if ($null -ne $w -and $null -ne $w.restarts) {
    foreach ($e in @($w.restarts)) {
      $t = [datetime]::MinValue
      if (-not [datetime]::TryParseExact("$e", 's', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$t)) { return @{ ok = $false; reason = "entry '$e' is not a timestamp" } }
      if ($t -gt $asOf.AddMinutes(5)) { return @{ ok = $false; reason = "entry '$e' is in the future" } }
      $times += $t
    }
  }
  return @{ ok = $true; all = @($times | Where-Object { $_ -gt $asOf.AddHours(-24) }); recent = @($times | Where-Object { $_ -gt $asOf.AddHours(-1) }) }
}
# Children of a dead runner. The runner starts `claude -p "Follow the autopilot instructions ..." --session-id|--resume <id>`
# and records that id in state.json, so a live process whose command line carries that id and that prompt is positively the
# abandoned child; closing the console or killing the launcher does not always take it down. Returns the pids that may be
# closed (positively verified) or a problem (anything that mentions the session but cannot be verified: it is left alone).
function Get-OrphanVerdict($state, $procs, [int]$self, [datetime]$asOf) {
  $sid = "$($state.sessionId)"
  if (-not $sid) {
    if ("$($state.status)" -eq 'running') { return @{ kill = @(); problem = 'state says a run was in progress but records no session, so its child cannot be identified' } }
    return @{ kill = @(); problem = $null }
  }
  $started = [datetime]::MinValue
  $haveStart = [datetime]::TryParseExact("$($state.startedAt)", 's', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$started)
  $kill = @(); $problem = $null
  foreach ($p in @($procs)) {
    if ([int]$p.ProcessId -eq $self) { continue }
    $cl = "$($p.CommandLine)"
    if ($cl.IndexOf($sid, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
    $name = "$($p.Name)".ToLower()
    $created = $null; try { $created = [datetime]$p.CreationDate } catch {}
    $isClaude = ($name -in 'claude.exe', 'node.exe', 'claude') -and ($cl -match 'Follow the autopilot instructions provided on stdin')
    $afterStart = $haveStart -and $created -and ($created -ge $started.AddMinutes(-2))
    if ($isClaude -and $afterStart) { $kill += [int]$p.ProcessId }
    else { $problem = "process $($p.ProcessId) ($name) mentions the abandoned run's session but is not positively the runner's claude child"; break }
  }
  if ($problem) { $kill = @() }
  return @{ kill = $kill; problem = $problem }
}
function Write-FileAtomic([string]$path, [string]$text) {
  $tmp = "$path.tmp"
  [IO.File]::WriteAllText($tmp, $text, (New-Object Text.UTF8Encoding($false)))
  if (Test-Path $path) { [IO.File]::Replace($tmp, $path, [NullString]::Value) } else { [IO.File]::Move($tmp, $path) }
}
# Everything `ensure` decides, without side effects: reads the state directory, asks `$getProcs` for processes only when a
# restart is otherwise due. Returns decision, the history to persist (null = leave the file untouched), pids to close.
function Get-EnsurePlan([string]$state, [string]$taskState, [datetime]$asOf, [int]$max, [scriptblock]$getProcs, [int]$self = $PID) {
  $facts = @{ stopExists = (Test-Path (Join-Path $state 'STOP')); lockHeld = (Test-LockHeld (Join-Path $state 'LOCK')); taskState = $taskState; status = $null; terminal = $null; recentRestarts = 0; maxRestarts = $max }
  $s = Read-JsonStrict (Join-Path $state 'state.json')
  $sv = $null
  if (-not $s.ok) { $facts.stateProblem = "state.json is unreadable: $($s.reason)" }
  elseif (-not $s.missing) {
    $sv = $s.value
    if (-not $sv.status -or $script:KnownStatuses -notcontains "$($sv.status)") { $facts.stateProblem = "state.json has an unknown status '$($sv.status)'" }
    else { $facts.status = "$($sv.status)"; $facts.terminal = "$($sv.terminal)" }
  }
  $wf = Join-Path $state 'watchdog.json'
  $w = Read-JsonStrict $wf
  $hist = $null
  if (-not $w.ok) { $facts.historyProblem = "watchdog.json is unreadable: $($w.reason)" }
  else {
    $hist = Get-RestartHistory $w.value $asOf
    if (-not $hist.ok) { $facts.historyProblem = "watchdog.json: $($hist.reason)"; $hist = $null } else { $facts.recentRestarts = $hist.recent.Count }
  }
  $kill = @()
  $d = Get-WatchdogDecision $facts
  if (-not $facts.stateProblem -and -not $facts.historyProblem -and $facts.status -and $facts.status -ne 'finished' -and -not $facts.stopExists -and -not $facts.lockHeld -and "$taskState" -ne 'Running' -and [int]$facts.recentRestarts -lt $max) {
    $ov = Get-OrphanVerdict $sv $(if ($getProcs) { & $getProcs } else { @() }) $self $asOf
    if ($ov.problem) { $facts.orphanProblem = $ov.problem } else { $kill = @($ov.kill) }
    $d = Get-WatchdogDecision $facts
  }
  $persist = $null
  if ($hist) { $persist = [ordered]@{ restarts = @($hist.all | ForEach-Object { $_.ToString('s') }); lastAction = $d.action; at = $asOf.ToString('s') } }
  return @{ decision = $d; persist = $persist; kill = $(if ($d.action -eq 'start') { $kill } else { @() }); recent = $facts.recentRestarts }
}

if ($DotSource) { return }

# ---- helpers shared by the control commands --------------------------------------------------------------------------
function Resolve-StateDir {
  if ($StateDir) { return $StateDir }
  $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($t) { $a = "$($t.Actions[0].Arguments)"; if ($a -match '-StateDir\s+"([^"]+)"') { return $Matches[1] } }
  throw 'Pass -StateDir (or install the task first).'
}
function Get-Holder([string]$state) {
  $lock = Join-Path $state 'LOCK'
  if (-not (Test-LockHeld $lock)) { return $null }
  try { return (Get-Content $lock -Raw | ConvertFrom-Json) } catch { return [pscustomobject]@{ pid = 0; started = 'unknown' } }
}
function Register-WatchdogTask([string]$state) {
  $a = '-NoProfile -WindowStyle Hidden -File "{0}" ensure -StateDir "{1}" -TaskName "{2}" -LogDir "{3}"' -f $PSCommandPath, $state, $TaskName, $LogDir
  if ($WatchdogMaxRestartsPerHour -ne 4) { $a += ' -WatchdogMaxRestartsPerHour {0}' -f $WatchdogMaxRestartsPerHour }
  $me = "$env:USERDOMAIN\$env:USERNAME"
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $a
  $logon = New-ScheduledTaskTrigger -AtLogOn -User $me
  $every5 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 3)
  $principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName "$TaskName-Watchdog" -Action $action -Trigger @($logon, $every5) -Settings $settings -Principal $principal -Description 'Restarts the GrowthSignalX Autopilot task only after an unclean runner death (never over STOP or a clean finish).' -Force | Out-Null
}
function Hide-Home([string]$s) { if ($null -eq $s) { return '' }; return $s.Replace($HOME, '%USERPROFILE%') }

switch ($Command) {
  'install' {
    $state = Resolve-StateDir
    if (-not (Test-Path (Join-Path $state 'AUTHORIZATION.json'))) { throw "No AUTHORIZATION.json in $state; refusing to install a runner without an authorization." }
    $a = '-NoProfile -WindowStyle Hidden -File "{0}" run -StateDir "{1}" -CredentialFile "{2}" -ClaudeExe "{3}" -LogDir "{4}"' -f $MyInvocation.MyCommand.Path, $state, $CredentialFile, $ClaudeExe, $LogDir
    if ($JiraBaseUrl) { $a += ' -JiraBaseUrl "{0}"' -f $JiraBaseUrl }
    if ($PSBoundParameters.ContainsKey('LegacyLog')) { $a += ' -LegacyLog "{0}"' -f $LegacyLog }
    if ($PSBoundParameters.ContainsKey('RunnerScript')) { $a += ' -RunnerScript "{0}"' -f $RunnerScript }
    if ($RunnerArgs) { $a += ' -RunnerArgs " {0}"' -f $RunnerArgs }
    $me = "$env:USERDOMAIN\$env:USERNAME"
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $a
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $me
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 20 -RestartInterval (New-TimeSpan -Minutes ([Math]::Max(1, [int][Math]::Ceiling($RestartMinutes))))
    $principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'GrowthSignalX Autopilot runner (standing authorization, subscription only).' -Force | Out-Null
    Write-Host "Registered task $TaskName for $state. Start it with: autopilot-service.ps1 start"
    Register-WatchdogTask $state
    Write-Host "Registered task $TaskName-Watchdog (at logon and every 5 minutes): it restarts the runner only after an unclean death."
  }
  'install-watchdog' {
    $state = Resolve-StateDir
    if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) { throw "Task $TaskName is not registered; install it first." }
    Register-WatchdogTask $state
    Write-Host "Registered task $TaskName-Watchdog. The runner task was not touched."
  }
  'uninstall-watchdog' {
    Unregister-ScheduledTask -TaskName "$TaskName-Watchdog" -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Removed task $TaskName-Watchdog. The runner task, state directory and history were not touched."
  }
  'ensure' {
    $state = Resolve-StateDir
    $wf = Join-Path $state 'watchdog.json'
    $alertFile = Join-Path $state 'watchdog.alert'
    $stamp = Get-Date
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $task) { return }
    $plan = Get-EnsurePlan $state "$($task.State)" $stamp $WatchdogMaxRestartsPerHour { @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Select-Object ProcessId, ParentProcessId, Name, CommandLine, CreationDate) }
    $d = $plan.decision
    # An owner-attention condition is logged once per distinct reason, not every five minutes.
    $prevAlert = ''; if (Test-Path $alertFile) { try { $prevAlert = [IO.File]::ReadAllText($alertFile).Trim() } catch {} }
    if ($d.action -eq 'hold') {
      if ($prevAlert -ne $d.reason) { Write-Log "watchdog: $($d.reason)."; try { [IO.File]::WriteAllText($alertFile, $d.reason) } catch {} }
    } elseif ($prevAlert) { Remove-Item $alertFile -Force -ErrorAction SilentlyContinue }
    $go = ($d.action -eq 'start')
    if ($go -and $plan.kill.Count) {
      # Abandoned child of the dead runner: positively identified by its recorded session and prompt, closed by pid, and the
      # restart waits until it is gone. A process that stays alive means a second writer would run, so nothing is started.
      foreach ($id in $plan.kill) {
        # Look again immediately before closing: the pid must still be that very claude run, not a process that reused it.
        $now1 = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
        if (-not $now1) { continue }
        if ("$($now1.CommandLine)" -notmatch 'Follow the autopilot instructions provided on stdin') { Write-Log "watchdog: pid $id is no longer the runner's claude child; left alone and not restarting."; $go = $false; break }
        Write-Log "watchdog: closing abandoned runner child pid $id (session recorded in state.json) before restarting."
        Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
      }
      $deadline = (Get-Date).AddSeconds(15)
      while ((Get-Date) -lt $deadline -and @($plan.kill | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }).Count) { Start-Sleep -Milliseconds 500 }
      $left = @($plan.kill | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
      if ($go -and $left.Count) { Write-Log "watchdog: abandoned runner child pid $($left -join ',') is still alive; not starting a second writer."; $go = $false }
    }
    # The history is rewritten atomically, and only when it was readable: a damaged file is never replaced with an empty one.
    if ($plan.persist) {
      if ($go) { $plan.persist.restarts = @($plan.persist.restarts) + @($stamp.ToString('s')) }
      Write-FileAtomic $wf (($plan.persist | ConvertTo-Json))
    }
    if ($go) {
      $i = Get-ScheduledTaskInfo -TaskName $TaskName
      Write-Log ("watchdog: {0}; task result 0x{1:X8}, last run {2:s}. Restarting the task: the runner removes the stale LOCK and settles the interrupted run itself (restart {3} of {4} this hour)." -f $d.reason, [uint32]$i.LastTaskResult, $i.LastRunTime, ($plan.recent + 1), $WatchdogMaxRestartsPerHour)
      Start-ScheduledTask -TaskName $TaskName
    }
    if ($script:logWriter) { $script:logWriter.Dispose() }
  }
  'uninstall' {
    Unregister-ScheduledTask -TaskName "$TaskName-Watchdog" -Confirm:$false -ErrorAction SilentlyContinue
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed task $TaskName and its watchdog. The state directory, accounting and history were not touched."
  }
  'status' {
    $state = Resolve-StateDir
    $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $t) { Write-Host "Task $TaskName is not registered." } else {
      $i = Get-ScheduledTaskInfo -TaskName $TaskName
      Write-Host ("Task:    {0} (last result {1}, last run {2:u})" -f $t.State, $i.LastTaskResult, $i.LastRunTime)
    }
    $wd = Get-ScheduledTask -TaskName "$TaskName-Watchdog" -ErrorAction SilentlyContinue
    Write-Host ("Watchdog: {0}" -f $(if ($wd) { "registered ($($wd.State))" } else { 'not registered (install-watchdog): an unclean runner death is not recovered automatically' }))
    $h = Get-Holder $state
    Write-Host ("Runner:  {0}" -f $(if ($h) { "running, pid $($h.pid) since $($h.started)" } else { 'not running' }))
    Write-Host ("STOP:    {0}" -f $(if (Test-Path (Join-Path $state 'STOP')) { 'present (the runner will not start)' } else { 'absent' }))
    $sf = Join-Path $state 'state.json'
    if (Test-Path $sf) { $s = Get-Content $sf -Raw | ConvertFrom-Json; Write-Host ("State:   {0}{1}; tickets done {2}; next check {3}" -f $s.status, $(if ($s.terminal) { " ($($s.terminal))" }), $s.ticketsDone, $s.nextCheck) }
    $uf = Join-Path $state 'usage.json'
    if (Test-Path $uf) { $u = Get-Content $uf -Raw | ConvertFrom-Json; Write-Host ('Usage:   {0:N0} min; estimated API-equivalent ${1:N2} (informational, never a limit); pending run: {2}' -f $u.minutes, $u.usd, $(if ($u.pendingRun) { $u.pendingRun } else { 'none' })) }
    Write-Host ("Memory:  {0} MB free (the runner waits below its start threshold)" -f [int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024))
    $lp = Join-Path $LogDir 'autopilot.log'
    if (Test-Path $lp) {
      Write-Host "Log:     $(Hide-Home $lp) (UTF-8); last lines:"
      $fs = [IO.File]::Open($lp, 'Open', 'Read', 'ReadWrite,Delete'); $sr = New-Object IO.StreamReader($fs, $utf8); $all = $sr.ReadToEnd(); $sr.Dispose()
      ($all -split "`r?`n" | Where-Object { $_.Trim() } | Select-Object -Last 5) | ForEach-Object { "  $_" }
    }
    if ($Detail -and $t) {
      $st = $t.Settings
      Write-Host '--- sanitised scheduled-task evidence ---'
      Write-Host ("TaskName={0} State={1} Principal={2} LogonType={3} RunLevel={4}" -f $t.TaskName, $t.State, '<current user>', $t.Principal.LogonType, $t.Principal.RunLevel)
      Write-Host ("Triggers={0}" -f (($t.Triggers | ForEach-Object { $_.CimClass.CimClassName }) -join ','))
      Write-Host ("Action={0} {1}" -f $t.Actions[0].Execute, (Hide-Home "$($t.Actions[0].Arguments)"))
      Write-Host ("MultipleInstances={0} ExecutionTimeLimit={1} RestartCount={2} RestartInterval={3} StartWhenAvailable={4} DisallowStartIfOnBatteries={5} StopIfGoingOnBatteries={6}" -f $st.MultipleInstances, $st.ExecutionTimeLimit, $st.RestartCount, $st.RestartInterval, $st.StartWhenAvailable, $st.DisallowStartIfOnBatteries, $st.StopIfGoingOnBatteries)
    }
  }
  'stop' {
    $state = Resolve-StateDir
    New-Item -ItemType File -Path (Join-Path $state 'STOP') -Force | Out-Null   # honoured at the runner's next safe point
    Write-Host 'STOP written; the runner finishes its current step and exits.'
    if ($Now) { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue; Write-Host 'Task ended now; an interrupted run is settled automatically at the next start.' }
    else { for ($n = 0; $n -lt 120 -and (Get-Holder $state); $n++) { Start-Sleep -Seconds 5 }; Write-Host $(if (Get-Holder $state) { 'Still finishing a run; use stop -Now to end it immediately.' } else { 'Runner has stopped.' }) }
  }
  'start' {
    $state = Resolve-StateDir
    if (Get-Holder $state) { Write-Host 'Already running; not starting a second instance.'; return }
    $stopFile = Join-Path $state 'STOP'
    if (Test-Path $stopFile) { Remove-Item $stopFile -Force; Write-Host 'Removed the STOP file (explicit start by the owner).' }
    Start-ScheduledTask -TaskName $TaskName; Write-Host 'Task started.'
  }
  'restart' {
    & $MyInvocation.MyCommand.Path stop -StateDir (Resolve-StateDir) -TaskName $TaskName -LogDir $LogDir
    & $MyInvocation.MyCommand.Path start -StateDir (Resolve-StateDir) -TaskName $TaskName -LogDir $LogDir
  }
  'run' {
    $state = Resolve-StateDir
    Protect-LegacyLogs
    Write-Log "service: starting (state $(Hide-Home $state))"
    $code = 1; $crashes = 0
    try {
      if (Test-Path $CredentialFile) {
        $c = Import-Clixml $CredentialFile
        $env:JIRA_EMAIL = $c.UserName
        $env:JIRA_API_TOKEN = $c.GetNetworkCredential().Password
        $script:secrets = @($env:JIRA_API_TOKEN)
      } else { Write-Log 'service: credential file not found; the runner will fail its live authorization check' }
      if ($JiraBaseUrl) { $env:JIRA_BASE_URL = $JiraBaseUrl }
      if (-not $env:GSX_OWNER_ACCOUNT_ID) { $env:GSX_OWNER_ACCOUNT_ID = [Environment]::GetEnvironmentVariable('GSX_OWNER_ACCOUNT_ID', 'User') }
      Set-Location (Split-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) -Parent)
      $ErrorActionPreference = 'Continue'
      $extra = @($RunnerArgs -split '\s+' | Where-Object { $_ })
      while ($true) {
        $began = Get-Date
        # A child process: its exit code is exact, and a crash of the runner can never take this launcher's log down with it.
        & powershell.exe -NoProfile -File $RunnerScript -StateDir $state -ClaudeExe $ClaudeExe @extra 2>&1 | ForEach-Object { Write-Log "$_" }
        $code = [int]$LASTEXITCODE
        Write-Log "service: runner exited with code $code"
        if ((Get-TaskExitCode $code) -eq 0) { break }                       # a normal or owner-attention stop: never retried
        if (((Get-Date) - $began).TotalMinutes -gt 10) { $crashes = 0 }      # it ran healthily for a while before dying
        $crashes++
        if ($crashes -gt $MaxCrashRetries) { Write-Log "service: $crashes consecutive crashes; giving up (the scheduler retries as a backstop)"; break }
        Write-Log "service: crash $crashes; relaunching in $RestartMinutes minute(s). STOP, the live authorization check and memory backoff apply to the relaunch."
        $until = (Get-Date).AddMinutes($RestartMinutes); $stopped = $false
        while ((Get-Date) -lt $until) { if (Test-Path (Join-Path $state 'STOP')) { $stopped = $true; break }; Start-Sleep -Milliseconds ([Math]::Min(5000, [Math]::Max(20, ($until - (Get-Date)).TotalMilliseconds))) }
        if ($stopped -or (Test-Path (Join-Path $state 'STOP'))) { Write-Log 'service: STOP file present; not relaunching'; $code = 3; break }
      }
    } catch { Write-Log "service: failed: $($_.Exception.Message)"; $code = 1 }
    if ($script:logWriter) { $script:logWriter.Dispose() }
    exit (Get-TaskExitCode $code)
  }
}
