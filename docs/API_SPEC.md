# API Specification

Base path: `/api/v1`. JSON. OpenAPI generated at `/api/docs` (non-production only).

## Response envelope
```json
{ "success": true, "message": "OK", "data": {}, "meta": { "requestId": "…", "traceId": "…" } }
```
Errors:
```json
{ "success": false, "message": "Human-readable message", "data": null,
  "meta": { "requestId": "…" }, "error": { "code": "RECORD_PUBLISH_GATE_FAILED", "details": {} } }
```
Paginated lists: `data: { "items": [], "total": 0, "page": 1, "limit": 20 }`.

## Auth
- **Admin app:** session-based. Login returns a short-lived access token plus an httpOnly refresh cookie (details in Feature002).
- **Public endpoints:** no auth, marked `@Public()`, rate-limited.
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
| INTERNAL | 500 | Unexpected error |

Features add their own codes here (Implement.md Step 7).

## Implemented endpoints
| Method | Path | Auth | Min role | Description |
|---|---|---|---|---|
| GET | `/dev/files/<key>?expires&sig` | Signed link | — | Dev only: a file of the `local` storage driver. 403 bad or expired link, 404 not stored, or `s3` driver, or production. Returns the file, not the envelope. |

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
