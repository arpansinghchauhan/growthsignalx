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
2. Wait for CI (`gh pr checks <n> --watch`). If CI fails, fix it on the branch (up to 3 attempts).
3. **Independent review:** start a subagent that has not seen the work. Give it only the PR diff, the Jira issue and the spec section. Ask for `APPROVE` or `BLOCK` with findings (correctness, security, privacy, spec and ADR compliance, tests).
4. Merge only if CI is green **and** the reviewer says `APPROVE`: `gh pr merge <n> --squash --delete-branch`. Fix `BLOCK` findings first (up to 3 rounds).
5. Move the issue to **Done**, add the label `auto-merged`, and comment: what was merged (PR link), the CI result, the reviewer's verdict and findings, and any follow-ups (create follow-up issues in GSX for non-blocking findings).
6. **If CI or the reviewer still fails after the attempts above: do not stop.** Leave the PR open, label the issue `needs-owner`, comment exactly what fails and what you tried, and continue with the next PR or ticket.

## 2. Pick the next ticket
- **Resume interrupted work first:** a Story that is **In Progress** with no open PR was left by a run that was cut off (usage limit, crash). Take it before any To Do story: start a fresh branch from `main`; if a stash named `autopilot-wip GSX-<n>` exists, apply it only if it applies cleanly and tests pass, otherwise drop it and rebuild.
- JQL (replace `<label>` with the current label, starting with `v1`): `project = GSX AND issuetype = Story AND statusCategory = "To Do" AND labels = <label> AND (labels is EMPTY OR labels != needs-owner) ORDER BY rank ASC`
- Take the first one whose blocking **Stories** are all Done. Blocking **Tasks** (owner work such as the India server or the area list) do not block building the code: build everything that can be built and tested without them, and note in the PR and the issue what still needs the owner's task.
- Work through the labels in this order: `v1`, then `v1.1`, then `v1.5`. Move to the next label only when every story with the current label is Done or `needs-owner`.
- If none qualifies, write the final report (section 3b), then end with `AUTOPILOT: IDLE`.

## 3. Build it
Execute `docs/Implement.md` for that issue (branch `GSX-<n>-<slug>` from `main`, commits start with `GSX-<n>:`, PR into `main`). Then do step 1 for the new PR: CI, independent review, merge, Done.

One ticket per run. After it is merged and Done (or labelled `needs-owner`), end the run.

## 3a. Keep the implementation record (every ticket, in the same PR)
Add one entry to `docs/reports/AUTOPILOT_LOG.md` (create it if missing; newest at the bottom) as part of the ticket's PR, so it is merged with the code:

```markdown
### GSX-<n> — <title>  (<date>, PR #<pr>, <merged | needs-owner>)
- **Built:** what now exists (modules, endpoints, models, pages, jobs), 3–6 bullets
- **Spec coverage:** acceptance criteria met / not met (link the Feature section)
- **Decisions I made:** every choice the spec did not settle, with the reason (library, naming, behaviour, defaults)
- **Deviations from the spec or ADRs:** what differs and why (or "none")
- **Tests:** unit / integration / e2e counts, coverage, CI result
- **Independent review:** verdict and findings, and how each was handled
- **Owner to check:** the 1–3 things most worth a human look
- **Follow-ups created:** GSX keys
```

## 3b. Final report (when nothing is left)
When step 2 finds nothing to do, before ending with `AUTOPILOT: IDLE`, write or update `docs/reports/IMPLEMENTATION_REPORT.md` from the log, the specs, Jira and the code, and merge it through a PR (title `Implementation report`; it needs CI green but no feature review). Structure:
1. **Summary:** what is built, per feature (Feature001–008), with status: complete / partial / not started
2. **Acceptance criteria:** one table per feature, every criterion with Met / Not met / Partly, and the test that proves it
3. **Decisions made without the owner:** every entry from the log, grouped by area, each with "Keep / Change?" left blank for the owner
4. **Deviations from specs and ADRs**
5. **Waiting on the owner:** every `needs-owner` issue with its exact question, and every owner Task still open (domains, server, editor, legal, area list…)
6. **Quality:** test counts, coverage, CI history, open review findings, known bugs
7. **Risks before launch:** what could hurt the 15 January launch, most serious first
8. **How to run and try it:** commands and URLs to see each site locally
9. **Recommended review order:** the 10 things the owner should check first
Also comment a link to the report on epic GSX-9.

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
- `AUTOPILOT: CONTINUE GSX-<n> merged` or `AUTOPILOT: CONTINUE GSX-<n> needs-owner`
- `AUTOPILOT: RETRY <reason>` for a temporary problem (GitHub, Jira or network unreachable)
- `AUTOPILOT: IDLE` when nothing qualifies
- `AUTOPILOT: STOP <reason>` only for the cases listed in section 4
