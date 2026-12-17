# GSX-78 — Audit and city-scope hardening follow-ups from GSX-16 review

- Feature: Feature002
- Jira: GSX-78
- PR: #PRNUM
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `CityScoped(source, key, { required: true })`: a request naming no city is refused with 400 `CITY_REQUIRED` unless the caller is an admin (fail closed). Default behaviour is unchanged.
- `CityAccessService` reads the account's current role and active flag from the database, so a demoted admin or deactivated user loses every city at once; a role change also revokes the user's sessions.
- `setCities`: the previous assignments are read inside the same transaction as the replacement (`replaceForUser` now returns them); a city that disappears mid-write gives 404, not 500.
- Audit interceptor: an unwritten entry logs `audit.write_failed` with severity `alert`, request id, entity type and id; a missing entity id logs `audit.entity_id_missing`.
- Spec coverage: Feature002 §6, ADR-0009. Items 2, 3 (city part), 4 (flagged, not prevented), 5, 7 done; item 1 partly; item 6 not done.

## Verification and tests

API unit suite 731 passed (new: required mode, demoted/deactivated admin, session revocation on role change). `identity.int-spec` 4 passed including a real-database rollback test of `replaceForUser`. Typecheck and format clean; `eslint` fails only on an untracked pre-existing `apps/api/src/shared/utils/zz.spec.ts` that is not part of this change.

## Independent review

See the PR review record comment.

## Decisions and deviations

Decisions: required mode is opt-in so existing routes keep behaviour. Role is re-read for city rights only; the access token still carries the old role for `@Roles` checks until it expires (15 min), but sessions are revoked so it cannot be refreshed.

Deviations: none.

## Unresolved findings

- Item 1: the audit row is still written after the change, not in the same transaction (needs a unit-of-work design across services); a failure is now an explicit alert instead.
- Item 6 (block TRUNCATE on AuditLog) needs a migration; migrations are never autonomous.
- Item 4: an empty entity id is logged, not prevented.

## Dependencies and follow-ups

Remaining items stay on GSX-78 for the owner: transactional audit, TRUNCATE trigger migration, access-token role re-check in the guard.

## Execution metrics

`Not recorded` until `node scripts/reports/enrich.mjs` fills it from telemetry (only sessions that ran on this ticket's branch are attributed).
