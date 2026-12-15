# Feature001 — Implementation status

Last updated: 2026-12-15. Covers **GSX-10** (scaffold), **GSX-57** (follow-ups), **GSX-11** (API core), **GSX-58** (health answers 503 when a dependency is down) **GSX-12** (LocaleFormatter, slugs, IST dates), **GSX-13** (cities and editions modules) and **GSX-56** (job base class, domain events, `@Public` guard, translations, API docs); the rest of Feature001 is GSX-14.

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done for scope | Baseline, then `cities_editions` (City, Edition). |
| DTOs | Done for scope | HealthDto, CityDto, EditionDto, ResolveEditionQueryDto, config DTOs. Global validation pipe. |
| Repositories | Done for scope | BaseRepository, CityRepository, EditionRepository, HealthRepository, PrismaService. |
| Services | Done for scope | StorageService, QueueService (now with `enqueue` and `consume`), HealthService, CitiesService, EditionsService, RequestContextService, TranslationService; LocaleFormatter, TranslationService, BaseJob and DomainEvent have no consumer yet. |
| Shared utils | Done | `toNfc`, `slugify`, `istDate`, `parseIsoDate`, `daysBetween`. |
| Controllers / routes | Done for scope | `GET /api/v1/health`, `GET /public/cities`, `GET /public/editions/resolve`, dev-only file route, all `@Public()`; every other route is refused. OpenAPI at `/api/docs` outside production. |
| Jobs / schedules | Not in scope | `BaseJob` is ready; no job or schedule exists yet. |
| Frontend | Skeleton | Placeholder home page, `lang="hi"`, hi/en catalogues. Tokens, fonts, Tailwind, edition middleware are GSX-14. |
| Unit tests | Passing | 257 api, 3 web |
| Integration tests | Passing | 6 (built api with the config sync, worker, scheduler, and a job round trip on pg-boss, against the test database) |
| E2E tests | Passing locally | 1 Playwright (home page); CI does not run it |
| Lint / typecheck / format | Passing | |
| Docs updated | Done | ADR-0011, ADR-0012, ARCHITECTURE, status, this file, README |

## Known gaps
- GSX-14 must send `X-Edition` on every `/public/*` call, and owns `EDITION_OVERRIDE`, `EDITION_LOCK` and `ADMIN_HOST`.
- Public endpoints are not rate-limited yet (API_SPEC "Auth").
- The repositories have no unit tests (Jest cannot run Prisma); the integration test covers them through the built API.
- `LocaleFormatter` writes Hindi only; English formats are needed by GrowthSignal X (Feature008). The web app has no copy of the formatter yet (GSX-34).
- Slugs follow spelling rules with a short list of exceptions (`shared/utils/slug.ts`); some compound words may be spelled unusually. Making slugs unique belongs to the record that stores them.
- Boot validation covers the variables the code uses (NODE_ENV, PORT, DATABASE_URL, storage). Later features add theirs.
- Logs of the web app are Next.js defaults; only the API processes write JSON.
- No sessions or roles yet: every route without `@Public()` answers 401 (Feature002).
- The `en` catalogue holds only the countdown texts; features add their keys to both files. The web app has its own catalogues.
- A job's idempotency key merges duplicates only while the first is waiting, running or waiting for a retry. Jobs must still be safe to run twice.
- Nothing schedules a job yet; the first scheduled source (GSX-19) adds that to `QueueService`.
- The s3 driver is tested with a mock only. The local driver's signed URL points at `localhost`, so it only works on the same machine.
- Node 22 is used; move to Node 24 before the production deploy (ADR-0013, GSX-49).
- `pg` warns that `sslmode=require` in the Neon URL will weaken in a future major version; use `verify-full` before upgrading.
- The `seed`, `eval` and `reach` scripts named in Feature001 §5 do not exist yet; they arrive with the features that need them (GSX-22 `reach`, GSX-28 `eval`, seed data with the first content model).
- The HTTP process still lets pg-boss migrate its schema (GSX-59 item 7 was only "consider"): `migrate: false` would leave an HTTP process that boots first without a queue schema. Revisit when the worker is guaranteed to start first.
