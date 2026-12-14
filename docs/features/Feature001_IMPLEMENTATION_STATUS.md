# Feature001 — Implementation status

Last updated: 2026-12-15. Covers **GSX-10** (scaffold) and **GSX-57** (follow-ups); the rest of Feature001 is GSX-11 to GSX-14 and GSX-56.

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done for scope | Empty baseline migration. No models: City and Edition are GSX-13. |
| DTOs | Not in scope | |
| Repositories | Not in scope | BaseRepository and PrismaService are GSX-11. |
| Services | Done for scope | StorageService (local, s3), QueueService (pg-boss start/stop). |
| Controllers / routes | Partial | Dev-only file route (GSX-57). Health is GSX-11. |
| Jobs / schedules | Not in scope | Worker and scheduler connect to the queue; no handlers or schedules. |
| Frontend | Skeleton | Placeholder home page, `lang="hi"`, hi/en catalogues. Tokens, fonts, Tailwind, edition middleware are GSX-14. |
| Unit tests | Passing | 59 api, 3 web |
| Integration tests | Passing | 3 (built api, worker, scheduler against the test database) |
| E2E tests | Passing locally | 1 Playwright (home page); CI does not run it |
| Lint / typecheck / format | Passing | |
| Docs updated | Done | ADR-0011, ADR-0012, ARCHITECTURE, status, this file, README |

## Known gaps
- Config loading checks only what the scaffold uses (database, port, storage). Full boot validation is GSX-11.
- Logs are Nest's default text output, not JSON (GSX-11).
- In Feature001 §6 but in none of GSX-10 to GSX-14: BaseJob (retry, idempotency), DomainEvent, `@Public` guard, TranslationService, OpenAPI. Tracked as GSX-56.
- The s3 driver is tested with a mock only. The local driver's signed URL points at `localhost`, so it only works on the same machine.
- Node 22 is used; move to Node 24 before the production deploy (ADR-0013, GSX-49).
- `pg` warns that `sslmode=require` in the Neon URL will weaken in a future major version; use `verify-full` before upgrading.
