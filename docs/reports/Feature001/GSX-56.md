# GSX-56 — Job base class, domain events, @Public guard, translations, API docs

- Feature: Feature001
- Jira: GSX-56
- PR: #6
- Status: merged
- Date: 2026-12-15

## Implementation summary

`BaseJob` with `QueueService.enqueue`/`consume` (retries, idempotency key, structured job logs); `DomainEvent` base and global emitter; global guard with `@Public()`; `TranslationService` (`hi`/`en`); OpenAPI at `/api/docs` outside production

Spec coverage: the Feature001 §6 items the issue names (events, queue, i18n, auth placeholders, OpenAPI). §9 has no criterion of its own for them

## Verification and tests

api 206 unit, web 3, integration 5 (includes a job round trip on real Postgres); CI green

## Independent review

APPROVE with six non-blocking findings. Fixed here: untested `@Public` on the dev file route, a second pg-boss instance if a feature re-registered the queue, non-`Error` job failures. Moved to GSX-74: job timeout and abort signal, `NODE_ENV` default, "1 days left"

## Decisions and deviations

Decisions: idempotency uses pg-boss's `exclusive` queue policy, so duplicates merge only while a job is waiting, running or retrying; non-public routes answer 401 `UNAUTHENTICATED`; events stay inside one process; `en.json` has only the countdown texts ("{days} days left", "Last day today"); added `@nestjs/event-emitter` 3.1.0 and `@nestjs/swagger` 11.4.8 (12.x needs Nest 12); blocked Swagger UI's install telemetry; `QueueModule` is global and refuses `consume` in the HTTP process

Deviations: none. `@Roles` and `@CurrentUser` are left to Feature002, as §5 says

## Unresolved findings

the English countdown wording; that the production server sets `NODE_ENV=production` (otherwise `/api/docs` is served)

## Dependencies and follow-ups

GSX-74

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 0 | 26 | 1 | 41k | 187k | 3.8M | 512k |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
