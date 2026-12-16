# GSX-17 — Admin login UI and bootstrap admin

- Feature: Feature002
- Jira: GSX-17
- PR: #13 (the log recorded "pending"; the PR number above comes from the git history)
- Status: merged
- Date: 2026-12-15

## Implementation summary

`BootstrapAdminService` (API boot, creates the admin from `ADMIN_BOOTSTRAP_EMAIL/PASSWORD` only when no active admin exists, `mustChangePassword` stays true, audit row `identity.user.bootstrap`); `/admin/login` with credentials, TOTP and forced password-change steps; admin shell (nav placeholder, sign-out); in-memory token `AuthProvider` with single-flight refresh; Next rewrite of `/api` to the API on `ADMIN_HOST`; Hindi/English catalogue strings.

Spec coverage: Feature002 §9 all criteria met ([Feature002](../features/Feature002.md)).

## Verification and tests

API 424 unit (bootstrap specs included), web 64 unit/component, 3 Playwright admin flows + 1 existing; lint, typecheck, format clean.

## Independent review

pending at time of writing; see the PR and Jira comment.

## Decisions and deviations

Decisions: bad bootstrap values are logged (without the password) and the API still starts, since a typo must not take the API down; a non-admin account holding the bootstrap email blocks creation instead of being promoted; e2e uses a stubbed API (tests never need a database) and `127.0.0.1:3100` as ADMIN_HOST because /admin is refused on other hosts; the shell sends accounts that must change password back to the login page.

Deviations: none.

## Unresolved findings

the bootstrap rules above; set `ADMIN_BOOTSTRAP_*` only for the first boot and then remove them.

## Dependencies and follow-ups

none

## Execution metrics

Measured from local Claude Code transcripts. Only sessions that ran on exactly this ticket's git branch are attributed:

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 3 | 0 | 0 | 3 | 0 | 0 | 0 | 0 | 0 |

Token counts are measured. They are not charges and not subscription quota.

Unknown attribution: 4 other session(s) mention this ticket without having run on its branch. They are not included above and are not guessed.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
