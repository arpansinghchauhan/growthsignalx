# Test double for the claude CLI. Replays canned outputs from $env:GSX_MOCK_DIR (out1.json, out2.json, ...,
# optional exit1, exit2, ...) and records each call to calls.log. Never contacts any service.
$dir = $env:GSX_MOCK_DIR
if ($args -contains '--help') { 'Options: --output-format --session-id --resume --model --effort --fallback-model --disable-slash-commands --max-budget-usd --permission-mode'; exit 0 }
$stdin = (($input | Out-String).Trim() -replace '\s+', ' ')
$counterFile = Join-Path $dir 'counter'
$n = 1; if (Test-Path $counterFile) { $n = [int](Get-Content $counterFile) + 1 }
Set-Content $counterFile $n
$line = "{0}`t{1}`t{2}" -f $n, ($args -join ' '), $stdin.Substring(0, [Math]::Min(60, $stdin.Length))
Add-Content (Join-Path $dir 'calls.log') $line
if ($env:GSX_MOCK_JIRA_SWAP -and $n -eq 1) { Copy-Item $env:GSX_MOCK_JIRA_AFTER_FIRST $env:GSX_JIRA_FIXTURE -Force }
if ($env:GSX_MOCK_SLEEP) { Start-Sleep -Seconds ([int]$env:GSX_MOCK_SLEEP) }
# Unexpected termination: end the runner process abruptly (no cleanup, no finally block), as a crash or kill would.
if ($env:GSX_MOCK_KILL_RUNNER -and $n -eq 1) { $all = @(Get-CimInstance Win32_Process); $p = $PID; while ($p) { $x = $all | Where-Object { $_.ProcessId -eq $p } | Select-Object -First 1; if (-not $x) { break }; if ($x.CommandLine -match 'scripts.autopilot\.ps1') { Stop-Process -Id $x.ProcessId -Force; break }; $p = $x.ParentProcessId }; exit 1 }
if ($env:GSX_MOCK_DELETE_BRANCH -and $n -eq 1) { git branch -D $env:GSX_MOCK_DELETE_BRANCH 2>&1 | Out-Null }
if ($env:GSX_MOCK_LOSE_BRANCH -and $n -eq 1) { git branch -D $env:GSX_MOCK_LOSE_BRANCH 2>&1 | Out-Null; git reflog expire --expire=now --all 2>&1 | Out-Null; git gc --prune=now -q 2>&1 | Out-Null }
if ($env:GSX_MOCK_DROP_STASH -and $n -eq 1) { git stash drop 2>&1 | Out-Null }
$out = Join-Path $dir "out$n.json"
if (Test-Path $out) { Get-Content $out -Raw } else { '{"type":"result","subtype":"success","is_error":false,"result":"AUTOPILOT: IDLE mock exhausted"}' }
$exitFile = Join-Path $dir "exit$n"
if (Test-Path $exitFile) { exit ([int](Get-Content $exitFile)) }
exit 0
