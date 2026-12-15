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
