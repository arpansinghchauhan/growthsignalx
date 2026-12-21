# GSX-80 — API enforcement of mustChangePassword

- Feature: Feature002
- Jira: GSX-80
- PR: #35
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- Access token carries `mcp: true` while the user must change the password; `TokenService.verify` exposes it as `AuthUser.mustChangePassword`.
- `AuthGuard` answers 403 `PASSWORD_CHANGE_REQUIRED` for such a token on every route except those marked `@AllowPasswordChange()`: `/auth/me`, `/auth/password`, `/auth/logout`.
- Web: after a successful change the client refreshes to get a clean token; the page-load refresh distinguishes a network error (retry prompt, no redirect) from 401 (login page).
- `tests/next-config.test.ts` covers the `/api` rewrite (admin host only, port dropped, dots escaped).

Spec coverage: Feature002 identity/auth follow-up from the GSX-17 review; all three items in the ticket are done.

## Verification and tests

API unit 735 passed (new: 3 http tests in `auth.http.spec.ts`); web unit 100 passed (new: 1 shell test, 3 next-config tests, login test now asserts the post-change refresh); e2e stub updated, not run locally. Typecheck passes. Lint and format fail only on an untracked stray file `apps/api/src/shared/utils/zz.spec.ts` that predates this run and is not committed.

## Independent review

See the PR #35 `REVIEW-RECORD` comment.

## Decisions and deviations

Decisions: the flag travels in the token (the guard stays synchronous and needs no database call); the cost is that the old token stays restricted until refreshed, which the web client does. Fake repository users default to `mustChangePassword: true`, so existing test seeds clear it.

Deviations: none.

## Unresolved findings

Integration tests were not run locally (database); their users are created with `mustChangePassword: false`.

## Dependencies and follow-ups

None.

## Execution metrics

Not recorded
