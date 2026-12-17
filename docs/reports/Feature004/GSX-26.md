# GSX-26 — Dedupe, attention score, urgency lane, availability, city scope

- Feature: Feature004
- Jira: GSX-26
- PR: #TBD
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `processing.dedupe` (`DedupeService`, `dedupe/matching.ts`): same official link, or same issuing body + title trigram similarity ≥0.6 + overlapping dates, of the same content type; a match becomes a supporting `RecordSource` of the older record, the new draft is soft-deleted, a corrigendum or extension replaces the older record's evidence (unverified).
- `processing.score` and `records.availability` (`ScoreService`, `scoring/score.ts`, `scoring/scoring-config.ts`): attention score, urgency lane and availability from `config/shared/scoring.yaml` and the evidence rows, with today's date in IST.
- `resolveScope`: a source of a city makes a `city`/`city_area` record, a shared source makes `up_state` (or `national`); replaces the old default to `city`.
- `RecordDraftedListener` starts the chain from `processing.record.drafted`; events `processing.record.deduped` and `processing.record.scored`.

Spec coverage: Feature004 §4 steps 5–7, §5. Criteria met: same scheme from two sources → one Record with two RecordSources; scoring and availability table-driven tests. Partly met: Kanpur source → Kanpur record (scope yes, `RecordCity` rows no: needs a migration), UP source → `up_state` record.

## Verification and tests

718 api unit tests pass (75 new), web and script tests pass; typecheck, lint and prettier clean. No integration test: Jest cannot run Prisma, so `mergeDuplicate` and the candidate query are not run against a database.

## Independent review

Round 1 BLOCK (candidate window kept the oldest 300; title path ignored city and scope): fixed by ordering newest first and requiring the same scope and city on the title path. See the PR (REVIEW-RECORD comment).

## Decisions and deviations

Decisions: trigram similarity in code (no `pg_trgm` extension, which would need a migration), over at most 300 candidates of the same body or the exact official-link string; candidates must have the same content type; dates "overlap" when they share a date or either side has none; availability "evergreen" for types that cannot carry an opening, last or effective date (project_progress, court_order, civic_notice, alert); the "source says it is open" condition is treated as true because a notice still listed is archived at fetch time; a passed deadline counts as no urgency (U = 0.1); `eventDate` is used for urgency when there is no `lastDate`, never for availability; a shared source judged city-level becomes `up_state` because no city can be named without areas.

Deviations: no `RecordCity` rows and no nightly trigger (see unresolved findings).

## Unresolved findings

1. `RecordCity` table and its rows need a migration (never autonomous): the owner must add it, then the extract step can write the links from `Source.cityId`.
2. Nothing enqueues `records.availability` nightly: the scheduler has no schedule facility yet.
3. Review notes left open: `isCorrigendum` is a substring match (a title like "Metro extension" could reset evidence of a matched record); an extension notice with only a new last date matches only through the official link; `mergeDuplicate` does not carry personal-data flags over, so GSX-25 must re-check the surviving record; `refreshAll` stops at the first failing record.
4. pii (GSX-25) and dedupe both start from `processing.record.drafted` and do not wait for each other.

## Dependencies and follow-ups

Blocked-by GSX-24 (done). Follow-ups to be raised by the owner: RecordCity migration, nightly scheduler.

## Execution metrics

Not recorded
