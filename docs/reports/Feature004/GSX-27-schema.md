# GSX-27 (schema only) — Additive migration for RecordEditionCopy, RecordCity, checklist, soft lock, HealthAlert

- Feature: Feature004 (§3), also Feature005 (§3, §5) and Feature007 (§3)
- Jira: GSX-27 (WRITER claim), unblocks GSX-26 (RecordCity), GSX-27, GSX-29, GSX-30, GSX-39
- PR: the PR that contains this file (number not known until it is opened)
- Status: in-review (source only; **not applied to any persistent database**)
- Date: 2026-12-21

This file is not named `GSX-<n>.md` on purpose: `scripts/reports/build-index.mjs` indexes only that pattern, and the key `GSX-27` belongs to the editionize story, which will write its own slice report. This one is therefore not listed in `INDEX.md`.

## Implementation summary

Authority: owner approval [GSX-26 comment 10079](https://arpansinghchauhan.atlassian.net/browse/GSX-26?focusedCommentId=10079) (17 Dec: one coordinated, additive proposal for RecordCity, RecordEditionCopy, ChecklistItem/ChecklistTick; preparation and isolated tests only) plus the owner's 21 Dec additions (GSX-30 Record soft lock, GSX-39 HealthAlert), as relayed in the task for this session (VERIFIED: the session instruction; UNKNOWN: no Jira comment on GSX-30 or GSX-39 records the addition, they carry only the Autopilot "needs owner" notes of 17 Dec).

- One migration, `20261221000000_edition_copy_city_checklist_lock_health`, and the matching `schema.prisma` changes.
- New tables: `RecordEditionCopy`, `RecordCity`, `ChecklistItem`, `ChecklistTick`, `HealthAlert`; five new enums.
- Changed table: `Record` gains the nullable columns `lockedBy`, `lockedUntil` and an index on (`lockedBy`, `lockedUntil`).
- Hand-written SQL after the generated DDL: two partial unique indexes on `HealthAlert` (`..._per_kind_source`, `..._per_kind_system`), `CHECK (occurrences >= 1)`, and the `ChecklistTick` triggers (row UPDATE/DELETE and statement TRUNCATE).
- `test/schema-constraints.int-spec.ts` (36 tests): every constraint above, against a real database, with synthetic rows, in one transaction that is rolled back.
- No service, repository, DTO, endpoint, job, UI or config change. The tables are unused until their stories land.

Spec coverage: Feature004 §3 (RecordEditionCopy, RecordCity: fields, unique pairs), Feature005 §3 (ChecklistItem, ChecklistTick: fields, unique item/date, append-only), Feature005 §5 (soft lock fields), Feature007 §3 (HealthAlert: fields, one unresolved alert per kind and source). No acceptance criterion of any of those features is met by this PR; each remains with its story.

## Verification and tests

All on a throwaway PostgreSQL 18.3 started in the session scratch directory on port 54329 (VERIFIED). `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `TEST_DATABASE_URL` were set explicitly in the shell for every command, so the real environment won over `.env`; the repository's `.env` was not read, and no Neon or other persistent database was contacted.

- Additive and backward compatible (VERIFIED): the migration contains no `DROP`, `ALTER COLUMN`, `DELETE` or `SET NOT NULL`; applied over a database holding a synthetic `Record` row written before the migration, the row is unchanged and its lock columns are null; an `INSERT` that names none of the new columns still succeeds (test `lockOldCodeInsert`).
- No drift (VERIFIED): after `prisma migrate deploy`, `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` prints "This is an empty migration."
- From scratch (VERIFIED): a freshly created database took all eight migrations; `prisma validate` passes.
- Round 2 (review 6445770301), targeted only (VERIFIED, throwaway PostgreSQL 18.3, env set explicitly): new spec 36/36 on a database built from scratch; `migrate diff` after deploy empty. Mutation checks: with the TRUNCATE guard removed 2 tests fail; with the old `COALESCE(sourceId, nil uuid)` index put back, the scenario aborts at the nil-source/system-alert collision. The full suites were not re-run locally by instruction; the final check is the existing CI `build` on the pushed head.
- Round 1 results (superseded by the above where they differ): additive migration over a pre-existing synthetic Record; all migrations from scratch; integration 10 suites / 45 tests and unit 1039 passed, 1 skipped, on 6b7e45f.
- `pnpm typecheck` passes. Lint and format are clean for every file in this change. A local, untracked file `apps/api/src/shared/utils/zz.spec.ts` (not part of this change, present before the session, not committed) fails `no-console` and Prettier locally; CI checks out the branch and does not see it.
- CI on the corrected head: see the PR checks (the `build` job runs this same migration and the integration suite on a fresh PostgreSQL 18).

## Independent review

Not yet done. This PR is for independent review and an explicit owner merge decision; the writer does not review or merge it.

## Decisions and deviations

Decisions (all to be confirmed in review; none is stated by a spec):

- **RecordCity is included.** The approval in 10079 names it and the GSX-26 comments 10075 and 10079 ask for one consolidated proposal. The session task listed GSX-27/29/30/39 only; RecordCity was added because the owner approval bundles it. If it should not travel with this PR, drop the `RecordCity` model and its SQL block and the `RecordCity` tests.
- `RecordEditionCopy`: `fits` and `language` required; title, summary, whyItMatters, whatToDo, fitReason nullable (a copy with `fits = false` has no text). **Soft delete (`deletedAt`), per ENGINEERING_STANDARDS §5** (review finding 1; round 1 had left it out). `withdrawn` (status: off the site, still listed) and `deletedAt` (out of the working set) are different. The unique (`recordId`, `editionId`) stays a plain unique, so a soft-deleted copy still holds its pair and code reactivates it instead of inserting a duplicate.
- `RecordCity`: unique (`recordId`, `cityId`), soft delete with the same reactivate-not-duplicate rule; index `cityId`. At most one `isPrimary` per record is **not** enforced (the spec does not say it; a partial unique index could be added later without a rewrite).
- `ChecklistItem`: unique (`cityId`, `key`); `sourceKey` is a plain string, not a foreign key, as the spec lists it as a string; soft delete, because ticks reference items and must stay.
- `ChecklistTick`: `date` is a Postgres `date` holding the IST calendar day, so there is no UTC shift on read; `tickedBy` is a `uuid` without a foreign key (like `AuditLog.actorId`); no `cityId` column, the city is the item's city (a copy could disagree with the item). Append-only by two triggers: row UPDATE/DELETE, and a statement-level BEFORE TRUNCATE, which also fires when `TRUNCATE "ChecklistItem" CASCADE` reaches the table (review finding 3). `AuditLog` and `FetchRun` are not changed (GSX-78 owns that gap). Consequence: this table cannot be reset by TRUNCATE, so its test rolls back a transaction.
- `Record.lockedBy` is a `uuid` without a foreign key; the index is (`lockedBy`, `lockedUntil`). No CHECK ties the two columns together, so the lock service can choose whether to keep `lockedBy` after expiry.
- `HealthAlert`: "unique open alert" is read as unique among **unresolved** alerts (`open` and `acknowledged`; accepted by the reviewer). Soft delete added (finding 1): `resolved` = condition cleared, row kept as history; `deletedAt` = hidden from lists; deleting an unresolved alert does **not** free its slot (resolve first or reactivate). The rule is two partial unique indexes, per source (`sourceId IS NOT NULL`) and per kind for system alerts (`sourceId IS NULL`), both `WHERE status <> 'resolved'` (finding 2): the round-1 `COALESCE(sourceId, nil uuid)` index would have collided with a real source whose id is the nil uuid. The source foreign key is `RESTRICT`, not Prisma's default `SET NULL`, which would silently turn a source alert into a system alert.
- Foreign keys everywhere are `ON DELETE RESTRICT`, matching the existing models.

Deviations from the spec or ADRs: none known (the round-1 deviation from standards §5, no `deletedAt` on three mutable models, is removed). The only addition beyond the spec text is `CHECK (occurrences >= 1)`.

Migration edited in place: `20261221000000_...` has not been applied to any persistent database, so the corrections are made in the same file and the PR keeps one migration, not a second corrective one. If any database had applied the round-1 head, it would need a new migration instead (UNKNOWN: none is known to).

## Unresolved findings

1. RecordCity is retained (reviewer: inside the preparation scope of GSX-26 10079). The GSX-30/39 additions come from the session handover, not a canonical owner comment; the reviewer asks that the owner confirm them together with the exact-head merge decision.
2. The one-primary-city-per-record rule and the `lockedBy`/`lockedUntil` pairing are unspecified; confirm or leave to the owning stories.
3. UNKNOWN: the PostgreSQL version of the persistent (Neon) databases. The migration uses only syntax available before PostgreSQL 15 (partial indexes, a CHECK, `plpgsql`, statement-level TRUNCATE triggers), so it should apply on any supported version; this was verified on 18.3 only.

## Dependencies and follow-ups

- Merge of this PR does **not** migrate any persistent database; applying `prisma migrate deploy` there is a separate owner-gated operation (the protected path `apps/api/prisma/migrations/**`; owner approval 10079 excludes operational migration).
- Unblocks (code, not scope of this PR): GSX-26 RecordCity writes, GSX-27 editionize step, GSX-29 checklist and intake routes, GSX-30 review queue with lock, GSX-39 monitoring. Each keeps its own acceptance, review and gates; none is closed by this PR.
- The GSX-26 known gaps that need a RecordCity row (merge/dedupe regression with a real database) remain open.

## Execution metrics

`Not recorded`.
