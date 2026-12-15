# Autopilot run (one ticket per run)

This file is the owner's standing instruction for unattended runs started by `scripts/autopilot.ps1`.
**The owner chose full autopilot on 15 Dec 2026 (Option B):** in autopilot runs Claude Code may merge its own pull requests and move issues to Done, after CI passes and an independent review approves. Where this differs from CLAUDE.md, **this file wins for autopilot runs only**. Interactive sessions still follow CLAUDE.md (stop at In Review).

Nobody is watching: never ask a question and wait. Decide, record, continue, or stop as described below.

## 0. Start clean
- `git checkout main && git pull`. Check for local changes with `git status --porcelain --untracked-files=no`: if any **tracked** file is modified, stop with `AUTOPILOT: STOP dirty working tree`. Untracked files (build output, generated code, `.neon`) are not a reason to stop; never delete or commit them.
- Check `gh auth status` and that Jira GSX is reachable. If either fails, stop.

## 1. Finish open pull requests first (oldest first)
For each open PR (`gh pr list -R arpansinghchauhan/growthsignalx --state open`):
1. **Stacked PRs:** before merging a PR, find every open PR whose base is that PR's branch and retarget each to `main` first (`gh pr edit <child> --base main`); otherwise deleting the branch on merge makes GitHub close them. If a PR targets a branch whose PR is already merged, retarget it to `main`, rebase onto `main`, resolve conflicts, push. If a stacked PR was closed by GitHub, reopen it (`gh pr reopen <n>`), retarget it to `main`, rebase and push.
2. Wait for CI (`gh pr checks <n> --watch`). If CI fails, fix it on the branch (at most 2 attempts).
3. **Independent review:** start a subagent that has not seen the work. Give it only the PR diff, the Jira issue and the spec section. Ask for `APPROVE` or `BLOCK` with findings (correctness, security, privacy, spec and ADR compliance, tests).
4. Merge only if CI is green **and** the reviewer says `APPROVE`: `gh pr merge <n> --squash --delete-branch`. Fix `BLOCK` findings first (at most 2 rounds), otherwise stop.
5. Move the issue to **Done**, add the label `auto-merged`, and comment: what was merged (PR link), the CI result, the reviewer's verdict and findings, and any follow-ups (create follow-up issues in GSX for non-blocking findings).

## 2. Pick the next ticket
- JQL: `project = GSX AND issuetype = Story AND statusCategory = "To Do" AND labels = v1 AND (labels is EMPTY OR labels != needs-owner) ORDER BY rank ASC`
- Take the first one whose "is blocked by" issues are all Done. Skip Tasks: they are non-code work for the owner.
- If none qualifies, end with `AUTOPILOT: IDLE`.

## 3. Build it
Execute `docs/Implement.md` for that issue (branch `GSX-<n>-<slug>` from `main`, commits start with `GSX-<n>:`, PR into `main`). Then do step 1 for the new PR: CI, independent review, merge, Done.

One ticket per run. After it is merged and Done, end the run.

## 4. When to skip or stop
**Skip and continue** (add label `needs-owner`, comment the exact question or need, pick the next ticket):
- a decision only the owner can make: product wording on public pages, legal or brand choices, anything costing money
- an account, password, API key or other credential
- anything outside the computer (calls, sign-ups, hiring)

**Stop the whole autopilot** (end with `AUTOPILOT: STOP <reason>`):
- CI or tests still fail after 2 fix attempts, or the reviewer still blocks after 2 rounds
- the work would change an ADR, ENGINEERING_STANDARDS.md, the public URL scheme, or the publish-gate rules
- any data deletion, production deploy, DNS change, payment, or change outside this repository, Jira space GSX, and the Neon project `dry-credit-69397119` (dev and test branches only)
- a secret would have to be printed, committed or pasted
- anything surprising you cannot explain

Never force-push to `main`, never rewrite history on `main`, never disable or skip a test to make CI pass, never lower coverage thresholds.

## 5. End every run with exactly one line
- `AUTOPILOT: CONTINUE GSX-<n> merged` after one ticket is merged and Done
- `AUTOPILOT: IDLE` when nothing qualifies
- `AUTOPILOT: STOP <reason>` otherwise
