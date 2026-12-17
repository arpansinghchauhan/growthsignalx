# GSX-77 — Auth hardening follow-ups from GSX-15 review

- Feature: Feature002
- Jira: GSX-77
- PR: #31
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `POST /auth/totp/setup` now requires the caller's current password (`TotpSetupRequestDto`).
- A wrong password on `/auth/password` or `/auth/totp/setup`, and a wrong code on `/auth/totp/verify`, now count toward the same 5-in-15-minutes lockout as login.
- A TOTP seed that cannot be opened (rotated `SESSION_SECRET`) now gives 401 `AUTH_TOTP_INVALID` and an error log instead of a 500.
- Spec coverage: Feature002 §4 lockout extended to authenticated endpoints. Not done (see follow-ups): items that need a migration, a guard change or other tickets.

## Verification and tests

Identity suite: 94 passed (3 new HTTP tests). Lint, typecheck and format checked before the PR.

## Independent review

See the PR review record comment.

## Decisions and deviations

Decisions: reused the login failure counter for authenticated endpoints, so no schema change was needed. Deviations: none.

## Unresolved findings

The remaining items of the issue were left out on purpose, see below. A locked account is refused (423) on `/auth/password` and `/auth/totp/*` too.

## Dependencies and follow-ups

Not done, need an owner decision or a migration (migrations are never autonomous): TOTP replay protection (needs a `lastTotpStep` column), access-token validity after logout/deactivation (guard session check), distinguishing 423 from unknown email, per-IP login throttling, `trust proxy` config (GSX-49), atomic last-admin check, `mustChangePassword` enforcement (GSX-17), DB-level TOTP/lockout tests. They remain on GSX-77.

## Execution metrics

`Not recorded` until `node scripts/reports/enrich.mjs` fills it from telemetry (only sessions that ran on this ticket's branch are attributed).
