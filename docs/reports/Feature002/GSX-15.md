# GSX-15 — Users, roles, sessions: login with optional TOTP, lockout, refresh-token rotation

- Feature: Feature002
- Jira: GSX-15
- PR: #10
- Status: merged
- Date: 2026-12-15

## Implementation summary

`User` and `Session` tables (migration `users_sessions`); `core/auth` with the real `AuthGuard` (bearer JWT, `@Roles`, `@CurrentUser`, user id into the request context), HS256 JWT, RFC 6238 TOTP and an AES-GCM `SecretBox`; `modules/identity` with login, refresh, logout, me, password change, TOTP setup/verify and admin user CRUD; domain events `identity.user.created|roleChanged|deactivated`; config `SESSION_SECRET`, `TOTP_ISSUER`

Spec coverage: Feature002 §9 criteria 1–5 and 7 met; audit (6), city scope (8) and the Playwright login (10) are GSX-16/17; bootstrap (9) partly ([Feature002 status](../features/Feature002_IMPLEMENTATION_STATUS.md))

## Verification and tests

api 350 unit (+74), 3 new integration (9 total); lint, typecheck, format clean; CI result in the PR

## Independent review

APPROVE, no blocking findings. Non-blocking, moved to a follow-up issue: access tokens outlive logout/deactivation/role change for up to 15 min; a locked account is distinguishable from an unknown one; password-change and TOTP-verify failures are not throttled; TOTP code replay in its window; an unreadable sealed seed (rotated `SESSION_SECRET`) gives a 500; `mustChangePassword` is reported but not enforced (GSX-17); two parallel refreshes kill the session (the login page must serialise them); `trust proxy` not set; last-admin check not atomic

## Decisions and deviations

Decisions: `@node-rs/argon2` for argon2id (Node 22 has no built-in), OWASP minimum cost; JWT and TOTP written with `node:crypto` instead of adding libraries; access token carries the role (stateless, up to 15 min stale); refresh token `<sessionId>.<secret>` with a conditional-UPDATE rotation, and any mismatch on a live session counts as reuse and revokes it; `AUTH_LOCKED` is HTTP 423; the attempt that trips the lock still answers 401 and the next gets 423; locked check runs before the password check; unknown, inactive and wrong-password all give the same `AUTH_INVALID_CREDENTIALS` (plus a dummy hash to even out timing); a wrong TOTP counts toward the lockout; password policy 12–128 characters; `mustChangePassword` column added now (default true) so GSX-17 can use it; admin-created users must change their password; user CRUD routes built here although no other story lists them (without them only the bootstrap admin could ever exist), minus `/cities` (GSX-16); error codes added: `TOTP_ALREADY_ENABLED`, `TOTP_NOT_SET_UP`, `USER_SELF_DELETE`; `SESSION_SECRET` is required only in production, otherwise random per process; TOTP seed key derived from `SESSION_SECRET` with HKDF; refresh cookie path `/api/v1/auth`, `Secure` only in production; sessions slide 7 days from each refresh

Deviations: none (spec's `Secure` cookie is off in dev/test so http://localhost works)

## Unresolved findings

HTTP 423 for a locked account; that a deleted user's email stays taken; the stale-access-token window after logout

## Dependencies and follow-ups

none yet

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 0 | 62 | 1 | 62k | 210k | 9.1M | 409k |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
