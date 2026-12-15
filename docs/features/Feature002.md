# Feature002 — Identity, Access and Audit

- **Status:** In progress (GSX-15 and GSX-16 done: users, sessions, login, TOTP, roles, audit log, city scope; bootstrap admin and the login page follow in GSX-17)
- **Last Updated:** 2026-12-15
- **Depends on:** Feature001

## 1. Summary
Admin login with roles (`admin`, `editor`, `viewer`), **city-scoped access for editors and viewers** (ADR-0009), optional TOTP, server-side sessions, and an append-only audit log of every state-changing admin action. The public site stays unauthenticated.

## 2. Scope
**In:**
- login, logout, refresh, current user
- user management (admin only)
- TOTP enrolment
- global auth guard and role guard
- audit interceptor
- bootstrap admin
- `/admin/login` page

**Out:** public user accounts; OAuth/SSO.

## 3. Data model

**User** (mutable, soft delete)
| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| email | string, unique (case-insensitive) | |
| name | string | |
| passwordHash | string | argon2id |
| role | enum `admin`, `editor`, `viewer` | |
| totpSecret | string? | encrypted at rest |
| totpEnabled | boolean | |
| isActive | boolean | |
| lastLoginAt | datetime? | |
| audit fields | | createdAt, updatedAt, createdBy, updatedBy, deletedAt |

**UserCityRole** (mutable)
| Field | Type | Notes |
|---|---|---|
| userId | uuid → User | |
| cityId | uuid → City | |
| audit fields | | |

Unique (userId, cityId). Admins are global and need no rows. Editors and viewers can act only on records, sources, checklists and alerts of their assigned cities; state/national items are visible to every editor.

**Session** (mutable)
| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| userId | uuid → User | |
| refreshTokenHash | string | |
| expiresAt | datetime | |
| revokedAt | datetime? | |
| userAgent | string? | |
| ip | string? | |
| createdAt | datetime | |

**AuditLog** (append-only)
| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| actorId | uuid? | null for system/jobs |
| action | string | e.g. `review.record.approve` |
| entityType | string | |
| entityId | string | |
| before | json? | |
| after | json? | |
| requestId | string | |
| ip | string? | |
| createdAt | datetime | |

**Indexes:**
- AuditLog: (entityType, entityId), actorId, createdAt
- Session: userId

## 4. Auth design
- Login (email, password, plus a TOTP code if enabled) returns:
  - an **access token** (JWT, 15 min) in the response body
  - a **refresh token** in an httpOnly, Secure, SameSite=Strict cookie (7 days, rotated on every refresh, stored hashed)
- Logout revokes the session.
- Lockout: 5 failed logins in 15 minutes locks the account for 15 minutes.
- The global guard requires a valid access token unless the route is `@Public()`. `@Roles('editor')` sets the minimum role; the order is admin > editor > viewer.
- `@CurrentUser()` decorator. The user id is put into the request context for logging and audit.
- **Bootstrap:** on first boot, if no admin exists, create one from `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD`, and force a password change at first login.

## 5. Endpoints
| Method | Path | Auth | Min role | Description |
|---|---|---|---|---|
| POST | /api/v1/auth/login | Public | — | Email + password (+ TOTP) → access token, sets refresh cookie |
| POST | /api/v1/auth/refresh | Public (cookie) | — | Rotate refresh, new access token |
| POST | /api/v1/auth/logout | Required | viewer | Revoke current session |
| GET | /api/v1/auth/me | Required | viewer | Current user |
| POST | /api/v1/auth/password | Required | viewer | Change own password |
| POST | /api/v1/auth/totp/setup | Required | viewer | Returns otpauth URI |
| POST | /api/v1/auth/totp/verify | Required | viewer | Enables TOTP |
| GET | /api/v1/admin/users | Required | admin | List users |
| POST | /api/v1/admin/users | Required | admin | Create user |
| PATCH | /api/v1/admin/users/:id | Required | admin | Change name, role, active |
| PUT | /api/v1/admin/users/:id/cities | Required | admin | Set the cities an editor/viewer may work on |
| DELETE | /api/v1/admin/users/:id | Required | admin | Soft delete (cannot delete self or last admin) |
| GET | /api/v1/admin/audit | Required | admin | Filter by entity, actor, date |

**DTOs:** LoginDto, LoginResponseDto, UserDto (never includes the hash or secret), CreateUserDto, UpdateUserDto, AuditQueryDto, AuditEntryDto.

**Error codes:** `CITY_FORBIDDEN`, `AUTH_INVALID_CREDENTIALS`, `AUTH_LOCKED`, `AUTH_TOTP_REQUIRED`, `AUTH_TOTP_INVALID`, `USER_LAST_ADMIN`, `USER_EMAIL_TAKEN`.

## 6. Audit
- An interceptor records every POST/PATCH/PUT/DELETE under `/admin/*`: actor, action (from route metadata), entity, before and after (from the service through a helper), and requestId.
- Services can also call `AuditService.record()` for actions the interceptor cannot see, such as job-driven state changes, with `actorId` null.

**Implementation notes (GSX-16).**
- `PUT /admin/users/:id/cities` takes city **slugs** (`{ citySlugs: ["kanpur"] }`), the identifier the config and public URLs use, and replaces the whole set. An admin target is refused (`USER_CITIES_NOT_APPLICABLE`).
- City checks read the assignment from the database on every call, so removing a city applies at once even while the access token is still valid. Routes name the city with `@CityScoped('params' | 'query' | 'body', key)`; list queries use `CityAccess.visibleCityIds(user)` (null for admins). No records, sources, checklists or alerts exist yet: later features attach these to their routes.
- The audit interceptor needs no per-route code to be complete: a mutation under `/admin/*` without `@Audited(action, entityType)` is still recorded under `admin.<controller>.<handler>`. Services add before/after through `AuditService.capture()`.

## 7. Events
- `identity.user.created`
- `identity.user.roleChanged`
- `identity.user.deactivated`

## 8. Frontend
- `/admin/login`: email, password, and a TOTP step when required.
- Admin layout shell with a nav placeholder (Queue, Intake, Sources, Health, Users) and sign-out.
- The access token is kept in memory; refresh runs on 401.

## 9. Acceptance criteria
- [x] Unauthenticated calls to any non-public route return 401 `UNAUTHENTICATED`; a viewer calling an editor route gets 403 `FORBIDDEN`.
- [x] Login works with and without TOTP; a wrong TOTP returns `AUTH_TOTP_INVALID`.
- [x] 5 bad passwords lock the account for 15 minutes (`AUTH_LOCKED`).
- [x] The refresh token rotates; reusing an old refresh token revokes the session.
- [x] No response ever contains `passwordHash` or `totpSecret` (test serialises every user DTO).
- [x] Every admin mutation writes exactly one AuditLog row with actor, action, entity and requestId.
- [x] The last admin cannot be deleted or demoted (`USER_LAST_ADMIN`).
- [x] An editor assigned only to Kanpur gets 403 `CITY_FORBIDDEN` on another city's records (guard + service test).
- [ ] The bootstrap admin is created only when no admin exists and must change password on first login.
- [ ] `/admin/login` works end to end (Playwright).

## 10. Tests required
- Unit: AuthService, password hashing, lockout, TOTP, role guard, audit helper.
- E2E: the login/refresh/logout flow, the role matrix, and the users CRUD rules.
