# Feature002 — Implementation status

Last updated: 2026-12-15. Covers **GSX-15** (users, roles, sessions, login, TOTP, lockout, refresh rotation) and **GSX-16** (audit log, city-scoped access). **GSX-17** (login page, bootstrap admin) is still open, so Feature002 is not complete.

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done for scope | `users_sessions`: User, Session, enum UserRole. `audit_city_roles`: UserCityRole, AuditLog, and a trigger that refuses UPDATE/DELETE on AuditLog. |
| DTOs | Done for scope | GSX-15 DTOs plus SetUserCitiesDto, UserCitiesDto, AuditQueryDto, AuditEntryDto, AuditPageDto. |
| Repositories | Done for scope | UserRepository, SessionRepository, UserCityRoleRepository, AuditLogRepository (create and search only) |
| Services | Done for scope | AuthService, UsersService (+ `setCities`), PasswordService, TokenService, CityAccessService, AuditService; core: `jwt`, `totp`, `SecretBox`, `AuthGuard`, `CityScopeGuard` / `@CityScoped` |
| Controllers / routes | Done for scope | 7 `/auth` routes, 5 `/admin/users` routes (incl. `PUT :id/cities`), `GET /admin/audit`; global `AuditInterceptor` |
| Jobs / schedules | Not in scope | |
| Frontend | Not in scope | `/admin/login`, layout shell: GSX-17 |
| Unit tests | Passing | GSX-15: 74 (api 350). GSX-16: 49 new (api 399): audit and city HTTP flows on the real module graph, CityAccessService, CityScopeGuard, sanitizer, AuditService |
| Integration tests | Passing | 13 (4 new for GSX-16, built API against the test database: audit rows read back through the API, city assignment removed and restored as one row, unknown city, trigger refuses UPDATE and DELETE) |
| E2E tests | Not in scope | Playwright login flow belongs to GSX-17 |
| Lint / typecheck / format | Passing | |
| Docs updated | Done | API_SPEC, DATA_MODEL, ARCHITECTURE conventions, status, Feature002 notes |
| Known gaps | | see below |

## Acceptance criteria (Feature002 §9)
| Criterion | Status | Test |
|---|---|---|
| 401 / 403 | Met | `auth.http.spec.ts` "401 / 403"; `auth.guard.spec.ts` role matrix |
| Login with and without TOTP, `AUTH_TOTP_INVALID` | Met | "TOTP" |
| Lockout after 5 for 15 minutes | Met | "lockout"; `identity.int-spec.ts` |
| Refresh rotates, reuse revokes | Met | "refresh and logout"; `identity.int-spec.ts` |
| No `passwordHash` / `totpSecret` in a response | Met | `user.dto.spec.ts`, "never returns the password hash" |
| Last admin cannot be deleted or demoted | Met | "admin users" |
| One AuditLog row per admin mutation | Met | `audit-and-city.http.spec.ts` "audit log"; `audit.int-spec.ts` |
| Editor limited to their cities (`CITY_FORBIDDEN`) | Met | "city-scoped access" (guard), `city-access.service.spec.ts` (service) |
| Bootstrap admin, forced password change | Met | `bootstrap-admin.service.spec.ts` (only when no admin exists); `admin-login.test.tsx` and e2e "bootstrap admin must choose a new password" |
| `/admin/login` end to end (Playwright) | Met | `apps/web/tests/e2e/admin-login.spec.ts` (API stubbed) |

## Known gaps
- Access tokens are stateless: after logout, deactivation or a role change an existing access token works until it expires (at most 15 minutes). Refresh stops at once.
- No per-IP rate limit on login; the per-account lockout is the only throttle, so an attacker can lock a known account (denial of service by design of the spec).
- A TOTP code can be reused inside its 90-second window (no replay cache).
- The "last admin" check reads then writes; two admins demoting each other at the same instant could both pass.
- `request.ip` is the socket address; behind a reverse proxy it is the proxy's until `trust proxy` is configured (GSX-49).
- A deleted user's email cannot be reused (unique index).
- No route takes a city yet (records, sources, checklists, alerts arrive in Features 003–005), so `@CityScoped` and `visibleCityIds` are proven on probe routes only; each later feature must apply them.
- `@CityScoped` skips a request that names no city; the service must then limit its list with `visibleCityIds`.
- A failed audit write is logged but does not fail the request (the change is already made), so a database outage during the write can leave a mutation without a row.
- Audit rows record successful mutations only; refused or failing attempts are in the access log, not the audit log. Login, logout and password changes are under `/auth`, not `/admin`, so they are not audited.
- `GET` of a user's assigned cities is not exposed yet (only the `PUT` response); the admin Users page (later) needs it.
