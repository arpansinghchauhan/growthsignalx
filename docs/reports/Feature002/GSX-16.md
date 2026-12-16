# GSX-16 — Audit log and city-scoped access (UserCityRole, CITY_FORBIDDEN)

- Feature: Feature002
- Jira: GSX-16
- PR: #11
- Status: merged
- Date: 2026-12-15

## Implementation summary

`AuditLog` (append-only, database trigger refuses UPDATE/DELETE) and `UserCityRole` (migration `audit_city_roles`); `modules/audit` with `AuditService` (`capture`, `record`, `search`), a global `AuditInterceptor`, `@Audited`, `GET /admin/audit`; `PUT /admin/users/:id/cities`; `core/auth/city-scope.ts` (`@CityScoped`, `CityScopeGuard`, `CityAccess` port) implemented by `CityAccessService` in identity

Spec coverage: Feature002 §9 audit and city-scope criteria met; bootstrap admin and Playwright login remain GSX-17 ([status](../features/Feature002_IMPLEMENTATION_STATUS.md))

## Verification and tests

api 399 unit (+49), 13 integration (+4); lint, typecheck, format clean; CI green

## Independent review

round 1 BLOCK: audit bypass by URL case (`/ADMIN/...`); fixed by matching the declared route, with a test. Also fixed: `@CityScoped` on a class, over-broad redaction (`totpEnabled`), unbounded `page`. Non-blocking left: audit write not in the change's transaction; guard passes a request with no city; a demoted admin keeps admin rights until the access token expires (15 min); `setCities` read-then-replace not one transaction; TRUNCATE not blocked by the trigger; `entityId` empty when neither captured nor in the URL

## Decisions and deviations

Decisions: the cities endpoint takes city **slugs**, not ids (config and public URLs use slugs; `CityDto` has no id); an admin target gets 409 `USER_CITIES_NOT_APPLICABLE`; an unknown slug gets 404 and changes nothing; dropped assignments are soft-deleted and revived (unique userId+cityId); the audit interceptor decides by the declared route (not the URL, which Express matches case-insensitively) and records an unannotated admin mutation under `admin.<controller>.<handler>`; only successful mutations are audited; a failed audit write is logged, not turned into a 500 (the change is made, a retry would repeat it); `actorId` is not a foreign key; credential-like keys in snapshots are redacted; city checks read the assignment from the database each time; a request naming no city passes the guard and the service must limit lists with `visibleCityIds`; new codes `CITY_FORBIDDEN`, `USER_CITIES_NOT_APPLICABLE`

Deviations: none

## Unresolved findings

that a failed audit write must not fail the request; slugs instead of ids in `PUT /cities`; the 15-minute window in which a demoted admin still passes city and admin checks

## Dependencies and follow-ups

see Jira (audit hardening)

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 0 | 0 | 20 | 0 | 21k | 146k | 2.2M | 0 |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
