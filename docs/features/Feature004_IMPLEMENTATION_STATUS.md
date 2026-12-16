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

## GSX-25 — Personal-data detection and stripping (2026-12-17)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Not in this story | `Document.containsPersonalData` and `Record.hasPersonalDataRisk` already exist (GSX-19, GSX-24) |
| DTOs | Not in this story | zod `piiSchema` for the model answer (`processing/ai/schemas.ts`) |
| Repositories | Done | `RecordRepository.findForPii` / `applyPii` (record text, flag and evidence in one transaction), `DocumentRepository.markContainsPersonalData` (only ever sets true) |
| Services | Done | `PiiService`; pure detector `processing/pii/personal-data.ts` |
| Controllers / routes | Not in this story | |
| Jobs / schedules | Done | `processing.pii` (retry 3, key `<id>:pii`), queued by `RecordDraftedListener` on `processing.record.drafted`; emits `processing.pii.checked` |
| Frontend | Backend-only. No frontend changes | |
| Unit tests | see slice report | `processing/pii/tests/personal-data.spec.ts`, `processing/tests/pii.service.spec.ts` |
| Integration tests | 0 | Jest cannot run Prisma queries; `applyPii` is not exercised against a database |
| E2E tests | 0 | |
| Lint / typecheck / format | Clean | |
| Docs updated | Done | Feature004 criterion, DATA_MODEL, ARCHITECTURE, status |
| Known gaps | | A drafted record exists with unstripped text until `processing.pii` runs (seconds, but not zero): nothing may publish it, and Feature005's gate must require `PiiCheckedEvent`/the step to have run. Regexes also strip official mobile numbers and any plain 12-digit number (fail-safe, may over-redact). Landlines, e-mail addresses and names outside a model-read list are not detected. Page images are not modified, so an editor still sees the original. No test runs the real model on a real scan; the model prompt `pii_v1` is unevaluated until the eval (GSX-28) |
