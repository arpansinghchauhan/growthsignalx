# Feature001 — Implementation status

Last updated: 2026-12-15. Covers **GSX-10** (scaffold), **GSX-57** (follow-ups), **GSX-11** (API core), **GSX-58** (health answers 503 when a dependency is down) and **GSX-12** (LocaleFormatter, slugs, IST dates); the rest of Feature001 is GSX-13, GSX-14 and GSX-56.

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done for scope | Empty baseline migration. No models: City and Edition are GSX-13. |
| DTOs | Done for scope | HealthDto. Global validation pipe. |
| Repositories | Done for scope | BaseRepository (tested with a fake model; no real model until GSX-13), HealthRepository, PrismaService. |
| Services | Done for scope | StorageService, QueueService, HealthService, RequestContextService, LocaleFormatter (plain class, no consumer yet). |
| Shared utils | Done | `toNfc`, `slugify`, `istDate`, `parseIsoDate`, `daysBetween`. |
| Controllers / routes | Done for scope | `GET /api/v1/health`, dev-only file route. |
| Jobs / schedules | Not in scope | Worker and scheduler connect to the queue; no handlers or schedules. |
| Frontend | Skeleton | Placeholder home page, `lang="hi"`, hi/en catalogues. Tokens, fonts, Tailwind, edition middleware are GSX-14. |
| Unit tests | Passing | 147 api, 3 web |
| Integration tests | Passing | 4 (built api, worker, scheduler against the test database) |
| E2E tests | Passing locally | 1 Playwright (home page); CI does not run it |
| Lint / typecheck / format | Passing | |
| Docs updated | Done | ADR-0011, ADR-0012, ARCHITECTURE, status, this file, README |

## Known gaps
- `LocaleFormatter` writes Hindi only; English formats are needed by GrowthSignal X (Feature008). The web app has no copy of the formatter yet (GSX-34).
- Slugs follow spelling rules with a short list of exceptions (`shared/utils/slug.ts`); some compound words may be spelled unusually. Making slugs unique belongs to the record that stores them.
- Boot validation covers the variables the code uses (NODE_ENV, PORT, DATABASE_URL, storage). Later features add theirs.
- Logs of the web app are Next.js defaults; only the API processes write JSON.
- No `@Public` guard yet, so every route is open; health and the dev file route must be marked public by GSX-56, which also adds OpenAPI annotations.
- In Feature001 §6 but in none of GSX-10 to GSX-14: BaseJob (retry, idempotency), DomainEvent, `@Public` guard, TranslationService, OpenAPI. Tracked as GSX-56.
- The s3 driver is tested with a mock only. The local driver's signed URL points at `localhost`, so it only works on the same machine.
- Node 22 is used; move to Node 24 before the production deploy (ADR-0013, GSX-49).
- `pg` warns that `sslmode=require` in the Neon URL will weaken in a future major version; use `verify-full` before upgrading.
