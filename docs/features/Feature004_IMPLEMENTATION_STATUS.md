# Feature004 — Implementation status

Feature004 is built story by story. This file records what exists so far.

## GSX-23 — Intake model and render step (2026-12-16)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done | `IntakeItem` + enums `IntakeRoute`, `IntakeStatus`, `LocalRelevance`; migration `20261218000000_intake_items` |
| DTOs | Not in this story | No endpoint yet |
| Repositories | Done | `IntakeItemRepository`; `DocumentRepository.findById` and `setPages` |
| Services | Done | `IntakeService.openForDocument`, `RenderService.run`, `extractMainText` |
| Controllers / routes | Not in this story | Admin read endpoints come later |
| Jobs / schedules | Done | `processing.render` (retry 2, key `<intakeItemId>:render`); listener on `collection.document.archived` |
| Frontend | Backend-only. No frontend changes | |
| Unit tests | 42 | `modules/processing/tests/`, plus 5 config tests |
| Integration tests | 1 | `test/render.int-spec.ts`: real mupdf (page cap, DPI, PNG, corrupt file); real Playwright when Chromium is installed |
| E2E tests | 0 | |
| Lint / typecheck / format | Clean | |
| Docs updated | Done | DATA_MODEL, ARCHITECTURE, status, Feature004 criterion 2, `.env.example` (`RENDER_DPI`, `RENDER_MAX_PAGES`) |
| Known gaps | | Triage, extract, PII, dedupe, score, editionize and the rest of Feature004 are later stories. HTML screenshot is not exercised on CI (no browser). No sweeper for documents whose archive event was lost. |

## GSX-24 — Triage and extract (2026-12-16)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done | `Record`, `RecordFieldEvidence`, `RecordSource` + enums; `IntakeItem.recordId` now a relation; migration `20261219000000_records_evidence`. Record has only the identity, text, state and trust columns (see DATA_MODEL) |
| DTOs | Not in this story | zod schemas for model output in `processing/ai/schemas.ts`; no endpoint DTOs |
| Repositories | Done | `RecordRepository.createDraft` (record, evidence, source link and intake update in one transaction); `IntakeItemRepository.update` takes the triage fields |
| Services | Done | `TriageService`, `ExtractService`, `AiCallService` (validate + retry), `RescueService`, `cleanFields` |
| Controllers / routes | Not in this story | rescue/retry/excluded endpoints belong to the admin story; the service exists |
| Jobs / schedules | Done | `processing.triage` and `processing.extract` (retry 3, keys `<id>:triage`, `<id>:extract`); `DocumentRenderedListener` queues triage; triage queues extract |
| Frontend | Backend-only. No frontend changes | |
| Unit tests | see slice reports under docs/reports/ | `processing/ai/tests/`, `processing/tests/` |
| Integration tests | 0 | Jest cannot run Prisma queries; the transaction is covered by the migration SQL only. See known gaps |
| E2E tests | 0 | |
| Lint / typecheck / format | Clean | |
| Docs updated | Done | DATA_MODEL, API_SPEC (error codes), ARCHITECTURE, status, Feature004 criteria, `.env.example` |
| Known gaps | | pii, dedupe, score, editionize, availability are later stories: a drafted record has `hasPersonalDataRisk = false` because nothing has checked it yet, so nothing may be published before GSX-25 and Feature005's gate. Areas, audiences and city links are only suggested names. The eval (`pnpm eval`) is GSX-28. No test runs the real Anthropic client |

## GSX-26 — Dedupe, attention score, urgency lane, availability, city scope (2026-12-17)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Not in this story | No migration: `RecordCity` (city links) needs a new table, and migrations are never autonomous; the owner must add it (see known gaps) |
| DTOs | Not in this story | No endpoint |
| Repositories | Done | `RecordPipelineRepository` (candidates, merge in one transaction, save score, dated ids) |
| Services | Done | `DedupeService`, `ScoreService` (score, lane, availability, nightly `refreshAll`); pure rules in `dedupe/matching.ts`, `dedupe/scope.ts`, `scoring/score.ts`; config in `scoring/scoring-config.ts` |
| Controllers / routes | Not in this story | |
| Jobs / schedules | Partly | `processing.dedupe` (queued by `RecordDraftedListener`, then queues `processing.score`), `processing.score`, `records.availability` (consumed, one pass per IST day). Nothing enqueues the nightly pass yet: the scheduler process has no schedule facility |
| Frontend | Backend-only. No frontend changes | |
| Unit tests | 75 new | `scoring.spec.ts`, `dedupe-matching.spec.ts`, `dedupe-score.service.spec.ts` |
| Integration tests | 0 | Jest cannot run Prisma; `mergeDuplicate` and the candidate query are not run against a database |
| E2E tests | 0 | |
| Lint / typecheck / format | Clean | |
| Docs updated | Done | Feature004 criteria, ARCHITECTURE, status |
| Known gaps | | (1) `RecordCity` rows: scope is set from the source (`resolveScope`), the city of a city record is still reachable only through its `RecordSource` → `Source.cityId`. (2) Nightly availability trigger. (3) Candidate lookup matches `officialLink` only when written identically in the database; the same-body path compares normalised links. (4) `pg_trgm` is not installed, so title similarity is computed in the worker over at most 300 candidates of the same body. (5) pii runs separately (GSX-25) and also starts from `processing.record.drafted`; the two do not yet wait for each other |
