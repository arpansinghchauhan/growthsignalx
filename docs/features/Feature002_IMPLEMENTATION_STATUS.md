# Feature002 — Implementation status

Last updated: 2026-12-15. Covers **GSX-15** (users, roles, sessions, login, TOTP, lockout, refresh rotation). **GSX-16** (audit log, city-scoped access) and **GSX-17** (login page, bootstrap admin) are still open, so Feature002 is not complete.

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done for scope | `users_sessions`: User, Session, enum UserRole. UserCityRole and AuditLog come with GSX-16. |
| DTOs | Done for scope | LoginDto, LoginResponseDto, UserDto (explicit field list), CreateUserDto, UpdateUserDto, ChangePasswordDto, TotpSetupDto, TotpVerifyDto, ListUsersQueryDto, UserPageDto. AuditQueryDto/AuditEntryDto: GSX-16. |
| Repositories | Done for scope | UserRepository, SessionRepository |
| Services | Done for scope | AuthService, UsersService, PasswordService (argon2id), TokenService (HS256 access token, refresh token format); core: `jwt`, `totp`, `SecretBox`, `AuthGuard` with roles |
| Controllers / routes | Done for scope | 7 `/auth` routes, 4 `/admin/users` routes. `PUT /admin/users/:id/cities` and `GET /admin/audit`: GSX-16. |
| Jobs / schedules | Not in scope | |
| Frontend | Not in scope | `/admin/login`, layout shell: GSX-17 |
| Unit tests | Passing | 74 new (api total 350): jwt, secret box, TOTP (RFC 6238 vectors), guard and role matrix, config, DTO serialisation, 31 HTTP flow tests on the real module graph |
| Integration tests | Passing | 3 new (9 total), built API against the test database: login and refresh, one-winner rotation race, lockout counted in the database |
| E2E tests | Not in scope | Playwright login flow belongs to GSX-17 |
| Lint / typecheck / format | Passing | |
| Docs updated | Done | API_SPEC, DATA_MODEL, ARCHITECTURE conventions, status, `.env.example` (`SESSION_SECRET`, `TOTP_ISSUER`) |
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
| One AuditLog row per admin mutation | Not met | GSX-16 |
| Editor limited to their cities (`CITY_FORBIDDEN`) | Not met | GSX-16 |
| Bootstrap admin, forced password change | Partly | `mustChangePassword` exists and is cleared by `POST /auth/password`; creating the admin on first boot is GSX-17 |
| `/admin/login` end to end (Playwright) | Not met | GSX-17 |

## Known gaps
- Access tokens are stateless: after logout, deactivation or a role change an existing access token works until it expires (at most 15 minutes). Refresh stops at once.
- No per-IP rate limit on login; the per-account lockout is the only throttle, so an attacker can lock a known account (denial of service by design of the spec).
- A TOTP code can be reused inside its 90-second window (no replay cache).
- The "last admin" check reads then writes; two admins demoting each other at the same instant could both pass.
- `request.ip` is the socket address; behind a reverse proxy it is the proxy's until `trust proxy` is configured (GSX-49).
- A deleted user's email cannot be reused (unique index).
