# GSX-23 — Intake model and render step

- Feature: Feature004
- Jira: GSX-23
- PR: #18
- Status: merged
- Date: 2026-12-16

## Implementation summary

`IntakeItem` model + migration `20261218000000_intake_items`; `modules/processing/` with `ProcessingModule` (in `WorkerModule`), `DocumentArchivedListener` → `IntakeService`, `processing.render` job, `RenderService`, `MupdfPdfRenderer`, `PlaywrightHtmlRenderer`, `extractMainText`; `RENDER_DPI` / `RENDER_MAX_PAGES` config; `DocumentRepository.findById` / `setPages`

Spec coverage: Feature004 §3 (IntakeItem) and §4 step 1 met; criterion 2 (PDFs only via page images) met; other Feature004 criteria belong to later stories ([status](../features/Feature004_IMPLEMENTATION_STATUS.md))

## Verification and tests

42 unit (processing) + 5 config + 1 integration (real mupdf; real Chromium where installed); typecheck, eslint on `apps`, prettier clean

## Independent review

APPROVE; non-blocking: ASP.NET body-wide `<form>` can empty the extracted text, `application/octet-stream` PDFs would be failed, no pixel/time cap on mupdf, lost-event sweeper, HTML network blocking not tested on CI, `RENDER_MAX_PAGES` allows up to 100 (all collected in GSX-85)

## Decisions and deviations

Decisions: one IntakeItem per Document (unique `documentId`), opened by a listener on `collection.document.archived`; route is `feed` for RSS sources, else `scraper`; PDFs over the page cap keep the true `pageCount` but render only the first `RENDER_MAX_PAGES` (default 30); an image's page is its own stored original; HTML is rendered from the archived bytes with scripts off and all requests aborted (no live fetch, so the polite client cannot be bypassed), main text goes to `IntakeItem.rawText`, never for PDFs; corrupt, password-protected or unsupported files set the item `failed` and are not retried, storage/database errors are retried; DPI default 170 (range 150–200); emits `processing.document.rendered` for the triage story; the migration folder is named `20261218…` so it sorts after the Document table's migration

Deviations: none

## Unresolved findings

run `pnpm exec playwright install chromium` on the India server and in the deploy image (CI has no browser); the 170 DPI default against the eval's cost numbers; whether a lost archive event needs a sweeper

## Dependencies and follow-ups

GSX-85

## Execution metrics

Not recorded: no session ran on this ticket's branch, so nothing is attributed to it.

Unknown attribution: 1 other session(s) mention this ticket without having run on its branch. They are not included above and are not guessed.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
