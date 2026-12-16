# Autopilot run (one ticket per run)

This file is the owner's standing instruction for unattended runs started by `scripts/autopilot.ps1`.
**The owner chose full autopilot on 15 Dec 2026 (Option B):** in autopilot runs Claude Code may merge its own pull requests and move issues to Done, after CI passes and an independent review approves. Where this differs from CLAUDE.md, **this file wins for autopilot runs only**. Interactive sessions still follow CLAUDE.md (stop at In Review).

Nobody is watching: never ask a question and wait. Decide, record, continue, or stop as described below.

## 0. Start clean
- `git checkout main && git pull`. Check for local changes with `git status --porcelain --untracked-files=no`: if any **tracked** file is modified, stash it (`git stash push -m "autopilot-<date>"`), note it in the run report, and continue. Untracked files (build output, generated code, `.neon`) are never a reason to stop; never delete or commit them.
- Check `gh auth status` and that Jira GSX is reachable. If either fails, end with `AUTOPILOT: RETRY <reason>` (the runner waits and tries again).

## 1. Finish open pull requests first (oldest first)
For each open PR (`gh pr list -R arpansinghchauhan/growthsignalx --state open`) that is not labelled `needs-owner` in Jira:
1. **Stacked PRs:** before merging a PR, find every open PR whose base is that PR's branch and retarget each to `main` first (`gh pr edit <child> --base main`); otherwise deleting the branch on merge makes GitHub close them. If a PR targets a branch whose PR is already merged, retarget it to `main`, rebase onto `main`, resolve conflicts, push. If a stacked PR was closed by GitHub, reopen it (`gh pr reopen <n>`), retarget it to `main`, rebase and push.
2. **CI:** one foreground command, `gh pr checks <n> --watch` (it exits when checks finish). If CI fails, fix it on the branch (up to 3 attempts). Do not poll in a loop, do not use `ScheduleWakeup`, `Monitor` or any heartbeat, and print no progress messages while waiting.
3. **Independent review (evidence, not a diff in your context):**
   - Run `node scripts/review/evidence.mjs <n> --spec "<Feature section>"`. It writes an evidence file (changed files with kinds and +/−, exported interfaces added or removed, importers of changed modules, CI state, head sha, and the diff without lockfiles) and prints only its path. Do not run `gh pr diff` or write your own diff files.
   - Start **one** foreground reviewer subagent that has not seen the work. Its prompt is only: the evidence file path, the Jira issue key, the spec section, "APPROVE or BLOCK; findings as `[severity] file:line — problem — why`; read surrounding code for the files listed in the evidence; verdict must name the head sha you reviewed". Wait for it; do not start wake-up loops.
   - **Correction rounds:** after fixing findings and pushing, run `node scripts/review/evidence.mjs <n> --since <sha the reviewer approved or blocked>`. The reviewer gets the previous findings plus this incremental evidence and must confirm each fix and the final head sha and CI. Do not send the whole PR again unless the corrections touch more than half of the changed files.
4. Merge only if **all** hold: CI is green on the current head (`node scripts/review/evidence.mjs <n> --ci-only` exits 0), the reviewer said `APPROVE`, and the head sha the reviewer named equals `gh pr view <n> --json headRefOid`. A different head means one more incremental round. Then `gh pr merge <n> --squash --delete-branch`. Fix `BLOCK` findings first (up to 3 rounds).
5. Move the issue to **Done**, add the label `auto-merged`, and comment: what was merged (PR link), the CI result, the reviewer's verdict and findings, and any follow-ups (create follow-up issues in GSX for non-blocking findings).
6. **If CI or the reviewer still fails after the attempts above: do not stop.** Leave the PR open, label the issue `needs-owner`, comment exactly what fails and what you tried, and continue with the next PR or ticket.

## 2. Pick the next ticket
- **Resume interrupted work first:** a Story that is **In Progress** with no open PR was left by a run that was cut off (usage limit, crash). Take it before any To Do story: start a fresh branch from `main`; if a stash named `autopilot-wip GSX-<n>` exists, apply it only if it applies cleanly and tests pass, otherwise drop it and rebuild.
- JQL (replace `<label>` with the current label, starting with `v1`): `project = GSX AND issuetype = Story AND statusCategory = "To Do" AND labels = <label> AND (labels is EMPTY OR labels != needs-owner) ORDER BY rank ASC`
- Take the first one whose blocking **Stories** are all Done. Blocking **Tasks** (owner work such as the India server or the area list) do not block building the code: build everything that can be built and tested without them, and note in the PR and the issue what still needs the owner's task.
- Work through the labels in this order: `v1`, then `v1.1`, then `v1.5`. Move to the next label only when every story with the current label is Done or `needs-owner`.
- If none qualifies, follow section 3b, then end with `AUTOPILOT: IDLE`.

## 3. Build it
Execute `docs/Implement.md` for that issue (branch `GSX-<n>-<slug>` from `main`, commits start with `GSX-<n>:`, PR into `main`). Then do step 1 for the new PR: CI, independent review, merge, Done.

One ticket per run. After it is merged and Done (or labelled `needs-owner`), end the run.

## 3a. Keep the implementation record (every ticket, in the same PR)
Write **one slice report**: `docs/reports/<FeatureNNN>/GSX-<n>.md` from `docs/reports/_TEMPLATE.md`, then run `node scripts/reports/build-index.mjs` (it regenerates `INDEX.md` and the feature `SUMMARY.md` deterministically; never edit those by hand). Add the review verdict (with the approved head sha) after the review, as a small commit on the same PR before merging. Fill "Execution metrics" with `Not recorded` unless the row is already available. `docs/reports/archive/AUTOPILOT_LOG.md` is the frozen former log; never append to it.

## 3b. When nothing is left
Do not regenerate a project-wide implementation report. Run `node scripts/reports/build-index.mjs` and `node scripts/usage/analyze.mjs --md docs/reports/USAGE.md`, merge them in one small PR only if they changed, then end with `AUTOPILOT: IDLE`. A full report is produced only when the owner asks, from the slice reports.

## 4. Skip, never stall
**Skip and continue** (add label `needs-owner`, comment the exact question or need, pick the next ticket). Use this for everything below; do not stop the autopilot for any of it:
- a decision only the owner can make: product wording on public pages, legal or brand choices, anything costing money
- an account, password, API key or other credential (use mocks and `.env.example` entries so the code is still built and tested)
- anything outside the computer (calls, sign-ups, hiring)
- CI, tests or the independent reviewer still failing after the attempts in step 1
- work that would change an ADR, ENGINEERING_STANDARDS.md, the public URL scheme or the publish-gate rules: build what fits the current rules, and propose the change in a comment instead of making it
- anything surprising you cannot explain

**Stop the whole autopilot** (`AUTOPILOT: STOP <reason>`) only for these, because continuing could cause real harm:
- `main` itself is broken (CI red on `main`) and you cannot fix it in 3 attempts
- a secret would have to be printed, committed or pasted, or one has been exposed
- the work would delete data, deploy to production, change DNS, spend money, or change anything outside this repository, Jira space GSX and the Neon project `dry-credit-69397119` (dev and test branches only)

Never force-push to `main`, never rewrite history on `main`, never disable or skip a test to make CI pass, never lower coverage thresholds.

## 5. End every run with exactly one line
Print it **once**, as the very last line of your final message, with nothing after it. Never print a result line earlier in the run or in a progress note.
- `AUTOPILOT: CONTINUE GSX-<n> merged` or `AUTOPILOT: CONTINUE GSX-<n> needs-owner`
- `AUTOPILOT: RETRY <reason>` for a temporary problem (GitHub, Jira or network unreachable)
- `AUTOPILOT: IDLE` when nothing qualifies
- `AUTOPILOT: STOP <reason>` only for the cases listed in section 4

## 6. Waiting, notifications and interruptions
- No wake-up loops, heartbeats, `Monitor` watchers or "still waiting" messages. Reviewers and CI waits are single foreground commands.
- If a usage limit interrupts you, nothing needs saving by you: the runner resumes this same session, and your work is already on its branch. After a resume, check `git status`, the open PR and the Jira issue, and continue; do not redo finished steps.

## 7. Files autopilot must not change on its own
`scripts/autopilot.ps1`, `scripts/autopilot.config.json`, `scripts/autopilot/`, `docs/AUTOPILOT.md`, `.github/` (workflows, branch rules) and review or merge settings. A ticket that needs such a change gets `needs-owner` and a proposal in a comment; the owner merges those changes.
