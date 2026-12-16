# Autopilot run (one ticket per run)

This file is the owner's standing instruction for unattended runs started by `scripts/autopilot.ps1`.
**Operating mode (owner decision, 15 Dec 2026, bounded by the ecosystem AGENTS.md supervised-autopilot protocol):** inside a live, owner-approved authorization, Claude Code may merge eligible low-risk PRs without individual owner approval, after the merge gate passes. Issues are left **In Review**, never Done (CLAUDE.md). Framework changes, high-risk changes and anything with an unknown operational effect stay owner-gated. A review record is *procedural* independence only: it is not tamper-proof and does not prove a separate reviewer.

Nobody is watching: never ask a question and wait. Decide, record, continue, or stop as described below.

## 0a. Authorization (nothing runs without it)
Authority comes from the **owner's approval comment on the workstream Jira issue**, never from a local file. Before any trial, the owner creates a new batch directory (preserve the old directory, STOP and recovery material) with `AUTHORIZATION.json`. Include `id`, `issuedBy`, `repo`, `baseBranch`, `jira {issue, approvalCommentId, approvedBy}`, `tickets`, `maxTickets`, `expiresAt`, `acceptanceCriteria`, `dependencies` (approved blockers per ticket, possibly empty), `excludedActions`, `excludedPaths`, `autoMerge: true`, `deploymentEffect: "none"`, `deploymentBehavior {autoDeployOnMerge: false, evidenceRef: "<current owner-verified provider evidence>"}`, `limits {maxRuntimeMinutes, maxBudgetUsd}`, `recoveryPath`, and optional `requiredChecks` and `separateReviewTickets`. Expiry is at most 14 days. The owner inspects all terms, temporarily sets `approvalCommentId` to `pending`, and runs the offline command `node scripts/autopilot/gate.mjs grant-line --state-dir <batch-directory>`. Post exactly the resulting `AUTOPILOT-AUTH v2 <id> sha256=<digest>` line as a separate Jira comment line (optionally alongside the human-readable terms). Record the real comment ID in the file. The digest binds all fields and nested values, except that externally assigned comment ID; earlier grants are invalid. Changing any approved term means a new owner-approved batch.

Configure the owner's immutable Jira account ID as `GSX_OWNER_ACCOUNT_ID` outside the grant/cache, in owner-managed settings; do not commit it or any API token. The REST execution credential must be a separate authorized, least-privilege Jira account, not the owner's own account; `/myself` is checked. This prevents an ordinary execution credential from authoring owner approval. It does not establish isolation against an agent with access to the owner's credentials, settings, or ability to change the executable. Do not grant that access; use this as supervised procedural control, not a security sandbox. The owner revokes with an exact separate line `AUTOPILOT-REVOKE <id>` on the workstream, visible to the execution identity. The gate reads all comment pages and rejects incomplete evidence.

After live read-only verification of the grant, and only when the owner separately approves the initial trial, initialize accounting once with `node scripts/autopilot/usage.mjs init <batch-directory>`. This refuses existing batch history; never reset or discard the old state to regain budget. Keep the existing STOP in place until the controlled trial is explicitly approved.

- Every gate command and the runner **re-read Jira** before each claim, resume, start, merge and completion. If Jira cannot be read, the approval comment differs from the file, it was revoked, or it expired: stop (fail closed).
- Before touching an issue: `node scripts/autopilot/gate.mjs start GSX-<n>`. It refuses tickets outside the grant, `needs-owner` or Done tickets, undeclared or unfinished blockers, and the batch limit.
- Open PRs: list only `node scripts/autopilot/gate.mjs open-prs`. **Every other PR is off limits.** Before editing any PR, verify its Jira eligibility and claim it via `gate.mjs start`; then ask `gate.mjs action retarget-pr <n>`; creating issues, follow-ups, releases or deployments is refused: comment on the existing issue instead.
- Always excluded: production deployment, DNS, spending, printing or committing secrets, changing branch protection or CI workflows, changing autopilot/review/classifier/reporting tooling (section 7), ADRs or ENGINEERING_STANDARDS, force-pushing or rewriting `main`, deleting stashes or unfinished branches. Paths in `excludedPaths` are enforced by the merge gate; database migrations are **never** autonomous.
- Deployment effect: the gate reads the repository's webhooks, workflow files and deployment history. The approved grant must link current owner-verified provider evidence; GitHub history alone cannot prove no external app/integration. Any hook, deploy-looking workflow or existing deployment on the base branch, or any of them unreadable, means the effect is unknown and the PR stays open for the owner (label `needs-owner`).
- The runner enforces cumulative execution minutes and Claude-reported USD estimates in grant-bound `usage.json`. Before each call, it persists a run reservation; only a matching structured result with numeric nonnegative reported cost settles it. Missing, malformed, interrupted or corrupted accounting stops the batch for owner reconciliation, never assumes zero or resets the state. Every call has a hard runtime cap and remaining `--max-budget-usd`. This reported estimate is not an invoice or subscription quota. No new paid usage is authorized; verify actual subscription billing separately. The runner counts tickets from the gate ledger. A ticket counts only after the gate holds a verified merge with green post-merge CI **and** Jira, GitHub and the ledger agree.

## 0. Start clean
- `git checkout main && git pull`. Check for local changes with `git status --porcelain --untracked-files=no`: if any **tracked** file is modified, stash it (`git stash push -m "autopilot-<date>"`), note it in the run report, and continue. Untracked files (build output, generated code, `.neon`) are never a reason to stop; never delete or commit them.
- Check `gh auth status` and that Jira GSX is reachable. If either fails, end with `AUTOPILOT: RETRY <reason>` (the runner waits and tries again).

## 1. Finish open pull requests first (oldest first)
For each PR returned by `node scripts/autopilot/gate.mjs open-prs` (and no other) that is not labelled `needs-owner` in Jira:
1. **Stacked PRs:** only for an authorized PR (`gate.mjs action retarget-pr <n>` must exit 0 first), retarget it to the granted base if its base branch's PR is merged, then rebase and push. Do not edit any other PR. If you cannot, label `needs-owner`.
2. **CI:** one foreground command, `gh pr checks <n> --watch` (it exits when checks finish). If CI fails, fix it on the branch (up to 3 attempts). Do not poll in a loop, do not use `ScheduleWakeup`, `Monitor` or any heartbeat, and print no progress messages while waiting.
3. **Independent review (evidence, not a diff in your context):**
   - Run `node scripts/review/evidence.mjs <n> --spec "<Feature section>"`. It writes an evidence file (changed files with kinds and +/−, exported interfaces added or removed, importers of changed modules, CI state, head sha, and the diff without lockfiles) and prints only its path. Do not run `gh pr diff` or write your own diff files.
   - Start **one** foreground reviewer subagent that has not seen the work. Its prompt is only: the evidence file path, the Jira issue key, the spec section, "APPROVE or BLOCK; findings as `[severity] file:line — problem — why`; read surrounding code for the files listed in the evidence; verdict must name the head sha you reviewed". Wait for it; do not start wake-up loops.
   - **Correction rounds:** after fixing findings and pushing, run `node scripts/review/evidence.mjs <n> --since <sha the reviewer approved or blocked>`. The reviewer gets the previous findings plus this incremental evidence and must confirm each fix and the final head sha and CI. Do not send the whole PR again unless the corrections touch more than half of the changed files.
4. **Record the verdict as a PR comment, not a commit:** `node scripts/review/record.mjs post <n> --verdict APPROVE|BLOCK --head <full sha the reviewer named> --round <k> --session <reviewer session id> --evidence-file <the evidence file it read>`. The record carries the reviewer session and the evidence hash. It is **procedural** independence: the same GitHub account writes it, so it can be forged and is not tamper-proof. Tickets in `separateReviewTickets` (trial and high-risk work) need a record by another account: leave those PRs for the owner. Do not write the verdict into the repository: a commit would change the head and invalidate the approval, starting an endless review cycle. The slice report links the PR; the Jira comment links the record.
5. **Merge through the gate only.** `node scripts/autopilot/gate.mjs check-merge <n>` must exit 0; it only **evaluates** (nothing is merged and the ledger records no merge). It requires live authority; an authorized, started, Jira-eligible ticket in the granted repo and base; no protected, excluded, deployment-affecting or migration files; known merge effects with no deployment; every configured required check (read from branch rules) completed SUCCESS **for the exact head**; a clean mergeable PR on the current base; no unresolved review threads; and a review record with session and evidence for that exact head. Then merge pinned to the sha it prints: `gh pr merge <n> --squash --delete-branch --match-head-commit <sha>`. Then run `node scripts/autopilot/gate.mjs confirm-merge <n>`: it verifies the merged PR, head and merge commit on GitHub and the post-merge CI on the merge commit (exit 3 = CI still pending: run it again; red = stop and tell the owner). If the head moved, run one more incremental round and record it. Fix `BLOCK` findings first (up to 3 rounds).
6. Run `node scripts/autopilot/gate.mjs jira-sync GSX-<n>`: it idempotently comments the PR, head, merge commit and CI, adds the label `auto-merged` and moves the issue to **In Review**. Never move it to Done. Do not create follow-up issues or stacked PRs for review findings; put them in that comment.
7. **If CI, the gate or the reviewer still fails after the attempts above: do not stop.** Leave the PR open, label the issue `needs-owner`, comment exactly what fails and what you tried, and continue with the next PR or ticket.

## 2. Pick the next ticket
- **Resume interrupted work first:** a Story that is **In Progress** with no open PR was left by a run that was cut off (usage limit, crash). Take it before any To Do story: start a fresh branch from `main` (suffix `-r2` if the old branch exists). If a stash named `autopilot-wip GSX-<n>` exists, try to apply it; **if it does not apply cleanly or tests fail, leave the stash and the old branch exactly as they are** (never `git stash drop`, never delete an unfinished branch), rebuild on the new branch, and note the stash and old branch in the Jira comment. Only the owner removes recovery material. The runner restores any stash or unfinished branch a run removes and stops the batch.
- JQL (replace `<label>` with the current label, starting with `v1`): `project = GSX AND issuetype = Story AND statusCategory = "To Do" AND labels = <label> AND (labels is EMPTY OR labels != needs-owner) ORDER BY rank ASC`
- Take only a named, approved ticket with all dependencies satisfied according to the gate. An unfinished owner Task also blocks work unless the owner records a separate, independent scoped ticket that can be completed without it.
- Work through the labels in this order: `v1`, then `v1.1`, then `v1.5`. Move to the next label only only within the current explicit grant; leave completed technical work In Review, and never extend the grant based on a label.
- If none qualifies, follow section 3b, then end with `AUTOPILOT: IDLE`.

## 3. Build it
Execute `docs/Implement.md` for that issue (branch `GSX-<n>-<slug>` from `main`, commits start with `GSX-<n>:`, PR into `main`). Then do step 1 for the new PR: CI, independent review, merge, then In Review.

One ticket per run. After it is merged and In Review (or labelled `needs-owner`), end the run.

## 3a. Keep the implementation record (every ticket, in the same PR)
Write **one slice report**: `docs/reports/<FeatureNNN>/GSX-<n>.md` from `docs/reports/_TEMPLATE.md`, then run `node scripts/reports/build-index.mjs` (it regenerates `INDEX.md` and the feature `SUMMARY.md` deterministically; never edit those by hand). The slice report links the PR; the independent review verdict lives in the PR review record (section 1, step 4), not in a commit. Leave "Execution metrics" as `Not recorded`: `node scripts/reports/enrich.mjs` fills it later from telemetry, only where a session is reliably tied to the ticket. `docs/reports/archive/AUTOPILOT_LOG.md` is the frozen former log; never append to it.

## 3b. When nothing is left
Do not regenerate a project-wide implementation report and do not open or merge a report-only PR: that is outside the grant. End with `AUTOPILOT: IDLE`. The runner posts the one compact batch checkpoint; per-slice evidence stays in each slice report and PR. A full report is produced only when the owner asks, from the slice reports.

## 4. Skip, never stall
**Skip and continue** (add label `needs-owner`, comment the exact question or need, pick the next ticket). Use this for everything below; do not stop the autopilot for any of it:
- a decision only the owner can make: product wording on public pages, legal or brand choices, anything costing money
- an account, password, API key or other credential (use mocks and `.env.example` entries so the code is still built and tested)
- anything outside the computer (calls, sign-ups, hiring)
- CI, tests or the independent reviewer still failing after the attempts in step 1
- work that would change an ADR, ENGINEERING_STANDARDS.md, the public URL scheme or the publish-gate rules: build what fits the current rules, and propose the change in a comment instead of making it
- anything surprising you cannot explain

**Stop the whole autopilot** (`AUTOPILOT: STOP <reason>`) for these, because continuing could cause real harm. The runner also stops by itself, preserving all work, when authority is expired, revoked or unverifiable, a time or cost ceiling is hit, a run exceeds its cap, or recovery material cannot be restored:
- a merge had an unexpected operational effect (a deployment, release or migration started), or post-merge CI on the merge commit is red
- `main` itself is broken (CI red on `main`) and you cannot fix it in 3 attempts
- a secret would have to be printed, committed or pasted, or one has been exposed
- a decision needs authority the grant does not give (new architecture, interface, security, privacy, IP or data-model choice)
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
- If a usage limit interrupts you, the runner may resume the same session only when accounting and authority are verified. Otherwise it stops and preserves the branch, checkpoint and pending accounting. After a resume, check `git status`, the open PR and the Jira issue, and continue; do not redo finished steps.

## 7. Protected files: autopilot never changes its own rules or tooling
Autopilot may not change, and the merge gate refuses any PR that touches: `scripts/autopilot.ps1`, `scripts/autopilot.config.json`, `scripts/autopilot/`, `scripts/review/`, `scripts/reports/`, `scripts/usage/`, `scripts/test.mjs`, `docs/AUTOPILOT.md`, `docs/Implement.md`, `docs/reports/_TEMPLATE.md`, `.github/`, `CLAUDE.md`, `ENGINEERING_STANDARDS.md`, `docs/ADR/`, `eslint.config.mjs`, `.prettierignore` (the list lives in `scripts/autopilot/policy.mjs` and `.github/CODEOWNERS`). A ticket that needs such a change gets `needs-owner` and a proposal in a comment; the owner merges those changes.

## 8. Validation status (what is and is not proven)
Prior revision: PowerShell mock CLI tests passed as reported by the implementer. This revision adds grant-digest, separate identity, complete comment retrieval and accounting regression fixtures; re-run Windows mock tests before source acceptance. No actual provider calls or production operations occur in these tests. **Not yet done and not represented as passed:** a Windows run of the live Jira REST adapter, GitHub effect detection against the real repository (hooks need admin scope; GitHub Apps that deploy are visible only through deployment history and the owner's declaration), and a supervised live trial (AECO-23). Until the owner accepts the source (bootstrap README G1) and separately authorizes a supervised trial, autopilot must not be started.
