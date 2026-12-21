# GSX-75 — Cities and editions: non-blocking findings from the review of PR #7

- Feature: Feature001
- Jira: GSX-75
- PR: #30
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `API_PREFIX` exported from `core/configure-app.ts`; `EditionGuard` builds its public-route pattern from it, so a prefix change cannot silently disable the `X-Edition` check.
- `loadEditionConfigs` throws when `config/editions/` holds a `*.yml` file instead of ignoring it.
- `createMany` in the city and edition repositories uses `skipDuplicates`, so two processes booting together no longer make the loser exit.
- Not changed: the cities sync may write before the editions sync stops the boot. Config is validated before each write and the next good boot converges; one API instance is planned.

Spec coverage: findings 2 (race), 3 (prefix), 4 (`.yml`) fixed; finding 1 accepted as is.

## Verification and tests

Editions and cities suites: 45 tests pass (one new: `.yml` file refused). Typecheck, eslint and prettier clean.

## Independent review

See PR #30; the verdict is the `REVIEW-RECORD` comment there.

## Decisions and deviations

Decisions: `skipDuplicates` over retry-on-conflict, since rows are identical config-derived values. Deviations: none.

## Unresolved findings

Partial write between the cities and editions syncs (finding 1) remains by decision.

## Dependencies and follow-ups

None.

## Execution metrics

Not recorded
