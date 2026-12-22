# API Specification

Base path: `/api/v1`. JSON. OpenAPI generated at `/api/docs` (non-production only).

## Response envelope
```json
{ "success": true, "message": "OK", "data": {}, "meta": { "requestId": "…", "traceId": "…" } }
```
Errors:
```json
{ "success": false, "message": "Human-readable message", "data": null,
  "meta": { "requestId": "…", "traceId": "…" }, "error": { "code": "RECORD_PUBLISH_GATE_FAILED", "details": {} } }
```
Paginated lists: `data: { "items": [], "total": 0, "page": 1, "limit": 20 }`.

## Auth
- **Admin app:** session-based. Login returns a short-lived access token plus an httpOnly refresh cookie (details in Feature002).
- **Public endpoints:** no auth, marked `@Public()`, rate-limited.
- **Closed by default:** an endpoint without `@Public()` answers 401 `UNAUTHENTICATED`. A valid access token (`Authorization: Bearer`) is needed, and its role must be at least the route's `@Roles()` (viewer when absent), else 403 `FORBIDDEN`.
- **Roles:** `admin` > `editor` > `viewer`.

## Error codes
| Code | HTTP | Meaning |
|---|---|---|
| VALIDATION_FAILED | 400 | DTO validation failed |
| UNAUTHENTICATED | 401 | No or invalid session |
| FORBIDDEN | 403 | Role too low |
| NOT_FOUND | 404 | Entity not found |
| CONFLICT | 409 | Unique/version conflict |
| RATE_LIMITED | 429 | Too many requests |
| BAD_REQUEST | other 4xx | Any other client error (for example 413) |
| INTAKE_NOT_FOUND | 404 | No intake item with that id (GSX-24, service-level until the admin endpoints ship) |
| INTAKE_NOT_RESCUABLE | 409 / 422 | Only a `triaged_out` item can be rescued (409), and the label must be a record content type (422) |
| AI_OUTPUT_INVALID | 502 | The model answer failed schema validation after the first try and 2 retries; the intake item becomes `failed` (never reaches a client: stored in `IntakeItem.error`) |
| SCREENSHOT_REQUIRED | 422 | A link from an `official_social` source without a screenshot (GSX-29) |
| CHECKLIST_ITEM_NOT_FOUND | 404 | No live checklist line with that id |
| RECORD_LOCKED | 409 | Another editor holds the 30 minute review lock; details `lockedBy` (name), `lockedUntil` (GSX-30) |
| RECORD_INVALID_TRANSITION | 409 | The record is not in `draft` or `in_review` |
| RECORD_CHANGED | 409 | The `revision` sent with an edit or verify is not the record's current one; reload |
| EVIDENCE_REQUIRED | 400 | An edit without a document, page and quote of this record, or verifying a field that has no evidence |
| PERSONAL_DATA_NOT_ALLOWED | 400 | A typed value or quote holds a phone or Aadhaar number or a private address |
| EDITION_REQUIRED | 400 | A `/public/*` route without an `X-Edition` header naming a known edition |
| AUTH_INVALID_CREDENTIALS | 401 | Wrong email or password (same answer for an unknown email and an inactive account) |
| AUTH_LOCKED | 423 | 5 failed logins in 15 minutes; locked for 15 minutes (`details.lockedUntil`) |
| AUTH_TOTP_REQUIRED | 401 | The password was right but the account has TOTP and no code was sent |
| AUTH_TOTP_INVALID | 401 | Wrong TOTP code (at login it counts toward the lockout) |
| TOTP_ALREADY_ENABLED | 409 | `totp/setup` or `totp/verify` on an account that already has TOTP |
| TOTP_NOT_SET_UP | 409 | `totp/verify` before `totp/setup` |
| USER_EMAIL_TAKEN | 409 | Email already used, including by a deleted user |
| USER_LAST_ADMIN | 409 | Would remove, deactivate or demote the last active admin |
| USER_SELF_DELETE | 409 | An admin tried to delete their own account |
| USER_CITIES_NOT_APPLICABLE | 409 | `PUT /admin/users/:id/cities` for an admin: admins work on every city |
| SOURCE_NOT_FOUND | 404 | No source with that key (`/admin/sources/:key…`) |
| SOURCE_MANUAL_ONLY | 409 | `POST /admin/sources/:key/run` on a source checked by hand (`manual` or `offline`) |
| SOURCE_PAUSED | 409 | `POST /admin/sources/:key/run` on a paused source: resume it first |
| SOURCE_UNAVAILABLE_TLS | 409 | `POST /admin/sources/:key/run` on an unavailable source whose last run failed TLS verification; an admin resumes it once the certificate is fixed (verification is never switched off) |
| DOCUMENT_NOT_FOUND | 404 | `GET /admin/documents/:id` for an unknown id |
| CITY_FORBIDDEN | 403 | An editor or viewer acted on a city they are not assigned to |
| INTERNAL | 500 | Unexpected error (the message never carries details) |

Validation failures list their messages in `error.details.errors`.

Features add their own codes here (Implement.md Step 7).

## OpenAPI
`/api/docs` (page) and `/api/docs-json`, outside the `/api/v1` prefix. Not served when `NODE_ENV=production`.

## Implemented endpoints
| Method | Path | Auth | Min role | Description |
|---|---|---|---|---|
| GET | `/health` | Public | — | 200 when all dependencies are ok; **503** when any is down, with the same success-envelope body (read `data` to see which). `data`: `HealthDto` `{ status: ok\|degraded, db: ok\|error, queue: ok\|error }`; a check that takes over 5 s is an error. |
| GET | `/public/cities` | Public, `X-Edition` | — | Every city, live and coming soon, in `sortOrder`. `data`: `CityDto[]` `{ slug, nameHi, nameEn, stateCode, centre: { lat, lng }, status: live\|coming_soon, promiseLineHi }` |
| GET | `/public/editions/resolve?host=` | Public | — | The edition that claims the host (port, case and trailing dot ignored), else the default edition. No `X-Edition` needed. `ResolveEditionQueryDto` → `EditionDto` `{ slug, name, nameLatin, domains, defaultLanguage, languages, theme, tagline, footerLine, parentLine, status: live\|planned }` |
| GET | `/dev/files/<key>?expires&sig` | Signed link | — | Dev only: a file of the `local` storage driver. 403 bad or expired link, 404 not stored, or `s3` driver, or production. Returns the file, not the envelope; errors use the envelope. |

| POST | `/auth/login` | Public | — | `LoginDto` `{ email, password, totpCode? }` → `LoginResponseDto` `{ accessToken, expiresIn: 900, user: UserDto }`; sets the refresh cookie `gsx_refresh` (httpOnly, SameSite=Strict, Secure outside dev, path `/api/v1/auth`, 7 days). The refresh token is never in the body. |
| POST | `/auth/refresh` | Public (cookie) | — | Rotates the cookie and returns a new `LoginResponseDto`. An old token used again ends the session. 401 clears the cookie. |
| POST | `/auth/logout` | Required | viewer | Revokes the current session, clears the cookie. `data: null` |
| GET | `/auth/me` | Required | viewer | `UserDto` |
| POST | `/auth/password` | Required | viewer | `ChangePasswordDto` `{ currentPassword, newPassword (12–128) }`; ends the other sessions; clears `mustChangePassword` (also open while it is set, with `/auth/me` and `/auth/logout`; every other route answers 403 `PASSWORD_CHANGE_REQUIRED` until the token is refreshed) |
| POST | `/auth/totp/setup` | Required | viewer | Body `TotpSetupRequestDto` `{ password }` (wrong password → 401 and counts toward the lockout). Returns `TotpSetupDto` `{ otpauthUri }` (holds the secret; shown only here) |
| POST | `/auth/totp/verify` | Required | viewer | `TotpVerifyDto` `{ code }` → `UserDto` with `totpEnabled: true` |
| GET | `/admin/users?page&limit` | Required | admin | `UserPageDto` |
| POST | `/admin/users` | Required | admin | `CreateUserDto` `{ email, name, role, password }` → `UserDto` (201); `mustChangePassword` is true |
| PATCH | `/admin/users/:id` | Required | admin | `UpdateUserDto` `{ name?, role?, isActive? }` → `UserDto`; deactivating ends the user's sessions |
| PUT | `/admin/users/:id/cities` | Required | admin | `SetUserCitiesDto` `{ citySlugs }` replaces the set → `UserCitiesDto` `{ userId, citySlugs }`. Unknown slug: 404 `NOT_FOUND` (`details.citySlugs`); an admin target: 409 `USER_CITIES_NOT_APPLICABLE` |
| DELETE | `/admin/users/:id` | Required | admin | Soft delete; not yourself, not the last admin. `data: null` |
| GET | `/admin/audit?entityType&entityId&actorId&from&to&page&limit` | Required | admin | `AuditPageDto` of `AuditEntryDto` `{ id, actorId, action, entityType, entityId, before, after, requestId, ip, createdAt }`, newest first |
| GET | `/admin/sources?city&status&page&limit` | Required | viewer | `SourcePageDto` of `SourceDto` (config fields, `status`, `consecutiveFailures`, `lastSuccessAt`, `lastNewItemAt`, `notes`). Limited to the caller's cities plus state and national sources; `city` is checked like any city-scoped route |
| GET | `/admin/sources/:key` | Required | viewer | `SourceDto`; 404 `SOURCE_NOT_FOUND`; 403 `CITY_FORBIDDEN` for another city's source |
| PATCH | `/admin/sources/:key` | Required | admin | `UpdateSourceDto` `{ status?: 'active' \| 'paused', notes? }` → `SourceDto`; resuming clears `consecutiveFailures`. Config fields cannot be changed here (`sources.yaml` owns them, and a re-sync rewrites `notes`) |
| POST | `/admin/sources/:key/run` | Required | editor | Queues a manual `collection.fetch` → `RunSourceResultDto` `{ key, queued }` (202). `queued: false` when a manual run of this hour is already waiting. 409 `SOURCE_MANUAL_ONLY`, `SOURCE_PAUSED`, `SOURCE_UNAVAILABLE_TLS` |
| GET | `/admin/sources/:key/runs?page&limit` | Required | viewer | `FetchRunPageDto` of `FetchRunDto` `{ id, startedAt, finishedAt, httpStatus, itemsSeen, itemsNew, errorKind, error }`, newest first |
| GET | `/admin/documents/:id` | Required | editor | `DocumentDto`: metadata of the archived original (never the storage key) and a signed `url` valid `urlExpiresInSeconds` (300). 404 `DOCUMENT_NOT_FOUND`; 403 `CITY_FORBIDDEN` |

**Audit.** Every successful POST, PATCH, PUT or DELETE under `/admin/*` writes exactly one `AuditLog` row (actor, action, entity, before/after, requestId). A failed request writes none. Values under keys that look like credentials (`password`, `secret`, `token`, `hash`, `totp`) are stored as `[redacted]`.

**City scope.** A route that takes a city marks it with `@CityScoped('params' | 'query' | 'body', key)`; an editor or viewer naming a city they are not assigned to gets 403 `CITY_FORBIDDEN`. Admins and items with no city (state, national) always pass.

`UserDto` is `{ id, email, name, role, totpEnabled, isActive, mustChangePassword, lastLoginAt, createdAt }`: no hash, no secret, no lockout counters. Access tokens are HS256 JWTs (`sub`, `role`, `sid`, `iat`, `exp`) valid 15 minutes.

## Intake and checklist (Feature005 §§3–4, GSX-29)

All need role `editor`. The city of a submission is the city of its source; another city answers 403 `CITY_FORBIDDEN`.

| Method | Path | Description | Request → response |
|---|---|---|---|
| POST | `/admin/intake/link` | Paste a link; multipart field `screenshot` (JPEG/PNG/WebP, ≤20 MB), required for social sources | `LinkIntakeDto` → `IntakeResultDto` (201) |
| POST | `/admin/intake/upload` | Multipart `files` (≤10, ≤20 MB each, PDF/JPEG/PNG/WebP told from the bytes) | `UploadIntakeDto` → `UploadResultDto` (201) |
| GET | `/admin/checklist/today` | Lines of the caller's cities with today's (IST) tick and overdue weekly lines | → `ChecklistTodayDto` |
| POST | `/admin/checklist/:itemId/tick` | Tick for today; a repeat returns the first tick | `TickDto` → `ChecklistItemDto` |

## Review queue and screen (Feature005 §5, GSX-30)

All need the editor role. An editor acts only on their cities' records and on `up_state`/`national` ones (`CITY_FORBIDDEN`).

| Method | Path | Description | Request → Response |
|---|---|---|---|
| GET | `/admin/review/queue` | `draft`/`in_review` records by urgency lane, attention score, age; filters `cityId`, `contentType`, `sourceId`, `area`, `hasPersonalDataRisk`, `mine`; `page`, `limit` | `QueueQueryDto` → `QueuePageDto` |
| POST | `/admin/review/records/:id/open` | Set `in_review`, take or refresh the lock, return the screen's data (fields, evidence, signed page images) | → `ReviewRecordDto` |
| PATCH | `/admin/review/records/:id/fields/:field` | New value with its evidence and the screen's `revision`; moves `version`, clears the personal-data certificate | `EditFieldDto` → `ReviewRecordDto` |
| POST | `/admin/review/records/:id/fields/:field/verify` | Mark the field's evidence verified or not | `VerifyFieldDto` → `ReviewRecordDto` |

## Publish gate, edition copies and personal-data clearing (Feature005 §§5–6, GSX-31)

Editor role, same city rule as above. Every write carries the screen's `revision` and takes or refreshes the 30 minute lock; a record that is not `draft`/`in_review` answers `RECORD_INVALID_TRANSITION`.

| Method | Path | Description | Request → Response |
|---|---|---|---|
| GET | `/admin/review/records/:id/gate` | The eight gate rules for each edition (`?editionId=` for one), each with `passed` and reason codes: field names and counts only, never a value | `GateQueryDto` → `RecordGateDto` |
| GET | `/admin/review/records/:id/edition-copies` | One column per edition: the copy (or none) and that edition's gate | → `EditionCopiesDto` |
| PATCH | `/admin/review/records/:id/edition-copies/:editionId` | Change the fit toggle or the text; the copy goes back to `draft` and its `version` moves. A figure the record's evidence does not state is `EVIDENCE_REQUIRED`; a phone or Aadhaar pattern is `PERSONAL_DATA_NOT_ALLOWED`; a published copy is `RECORD_INVALID_TRANSITION` | `EditCopyDto` → `EditionCopiesDto` |
| POST | `/admin/review/records/:id/edition-copies/:editionId/approve` | Approve one copy. Runs the gate (rule 6 asks only that the copy is a fitting draft with supported figures; rule 8 is not asked, so a planned edition can be approved ahead of launch); failing rules answer `RECORD_PUBLISH_GATE_FAILED` (422) with `details.failing` | `RevisionDto` → `EditionCopiesDto` |
| POST | `/admin/review/records/:id/edition-copies/:editionId/unapprove` | Approved → draft | `RevisionDto` → `EditionCopiesDto` |
| POST | `/admin/review/records/:id/clear-pii` | An editor's note that a finished check found nothing private. Only a completed check at the current version with a finding can be cleared (`RECORD_INVALID_TRANSITION` otherwise); `REASON_REQUIRED` without a note; audited | `ClearPiiDto` → `ReviewRecordDto` |

`PublishGateService.assert(recordId, editionId)` is the one gate. Approve and publish of a record (GSX-32) call it too and answer the same `RECORD_PUBLISH_GATE_FAILED`.

## Planned endpoint groups
| Group | Feature | Prefix |
|---|---|---|
| Health/ping | 001 | `/health` |
| Sources, fetch runs | 003 | `/admin/sources` |
| Records (internal), processing | 004 | `/admin/records` |
| Intake, review, corrections, checklist | 005 | `/admin/intake`, `/admin/review`, `/admin/corrections`, `/admin/checklist` |
| Public read API, tips, cities | 006 / 008 | `/public/cities`, `/public/:city/*`; the edition comes from the `X-Edition` header set by `apps/web` from the host |
| Health monitoring | 007 | `/admin/health` |
| Share kit | 010 | `/admin/share`, `/s/:code` |
| Get involved | 011 | `/public/:city/participation` (list), records via the normal record endpoints |
