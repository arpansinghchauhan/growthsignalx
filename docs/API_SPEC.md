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
- **Closed by default:** an endpoint without `@Public()` answers 401 `UNAUTHENTICATED`. Until Feature002 adds sessions, that is every caller.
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
| EDITION_REQUIRED | 400 | A `/public/*` route without an `X-Edition` header naming a known edition |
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

## Planned endpoint groups
| Group | Feature | Prefix |
|---|---|---|
| Health/ping | 001 | `/health` |
| Auth, users, audit | 002 | `/auth`, `/admin/users`, `/admin/audit` |
| Sources, fetch runs | 003 | `/admin/sources` |
| Records (internal), processing | 004 | `/admin/records` |
| Intake, review, corrections, checklist | 005 | `/admin/intake`, `/admin/review`, `/admin/corrections`, `/admin/checklist` |
| Public read API, tips, cities | 006 / 008 | `/public/cities`, `/public/:city/*`; the edition comes from the `X-Edition` header set by `apps/web` from the host |
| Health monitoring | 007 | `/admin/health` |
| Share kit | 010 | `/admin/share`, `/s/:code` |
| Get involved | 011 | `/public/:city/participation` (list), records via the normal record endpoints |
