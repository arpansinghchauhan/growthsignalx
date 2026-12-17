# GSX-79 — Source sync follow-ups: scheduler boot sync, concurrent-boot unique violation, updatedBy

- Feature: Feature003
- Jira: GSX-79
- PR: pending (linked in the Jira comment)
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `SchedulerModule` now imports `CollectionModule`, so the scheduler process syncs `sources.yaml` on boot and no longer depends on the api having started first (Feature003 §4).
- `SourceRepository.applySync` creates with `skipDuplicates`, so api and scheduler booting together cannot fail with a unique violation (same pattern as cities and editions).
- Rows written by the sync carry `createdBy`/`updatedBy` = `system:source-sync` (`SOURCE_SYNC_ACTOR`); pauses set `updatedBy` too.
- Not done: finding 4 (a key that returns stays paused because the row cannot say who paused it). It needs a new column, i.e. a migration, which is never autonomous. Left on the Jira issue for the owner.

Spec coverage: Feature003 §4 source sync, items 1–3 met; item 4 not met (needs a schema change).

## Verification and tests

- Unit: 12 suites / 148 tests in `modules/collection` pass; new test for the sync actor, extended pause test.
- Integration: `entrypoints` (scheduler starts and stays running with the sync) and `sources` pass against the Neon test branch.
- Lint, prettier and typecheck clean on the changed files.

## Independent review

See the PR review record comment.

## Decisions and deviations

Decisions: the actor is a fixed string rather than a user id, because the sync has no request context. Deviations: none.

## Unresolved findings

Finding 4 (who paused a source) is open and needs an owner decision on a migration.

## Dependencies and follow-ups

None blocking. Finding 4 is recorded in the Jira comment, no new issue created.

## Execution metrics

`Not recorded` until `node scripts/reports/enrich.mjs` fills it from telemetry (only sessions that ran on this ticket's branch are attributed).
