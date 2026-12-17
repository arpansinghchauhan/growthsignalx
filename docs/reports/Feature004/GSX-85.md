# GSX-85 — Render step hardening (review follow-ups from GSX-23)

- Feature: Feature004
- Jira: GSX-85
- PR: #PRNUM
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `extractMainText` unwraps forms (body-wide ASP.NET form no longer yields empty text) and keeps header/footer inside main/article; an empty stored text is re-rendered.
- `application/octet-stream` files are rendered as PDF when they begin with `%PDF-` or the address ends `.pdf`.
- `MupdfPdfRenderer` caps pixels per page (`fitScale`, 25 M) and checks a 120 s limit between pages.
- `IntakeSweeperService` re-enqueues render for items left `new` for over 15 min (every 10 min).
- `withBase` puts `<base>` inside `<head>`; a Chromium-gated test (`RUN_CHROMIUM_TESTS=1`) proves img, stylesheet and meta-refresh requests are blocked.
- `RENDER_MAX_PAGES` limited to 1-30; the source-grep test is replaced by a renderer-shape assertion.

Spec coverage: all items of the ticket (Feature004 §4 step 1). Not met: see unresolved findings.

## Verification and tests

Full api jest run: 857 passed, 1 skipped (Chromium-gated; run with `RUN_CHROMIUM_TESTS=1`, passes locally). tsc and prettier clean; eslint clean for changed files.

## Independent review

See the PR review record.

## Decisions and deviations

Decisions: sweeper uses a timer inside `ProcessingModule` (the enqueue is idempotent, so several workers are safe); the time limit is checked between pages. Deviations: none.

## Unresolved findings

mupdf still runs synchronously on the worker event loop, so the time limit cannot interrupt a single slow page; moving it to a worker thread needs a new ticket. Triage idempotency for a twice-emitted `DocumentRenderedEvent` (GSX-24) was not changed here.

## Dependencies and follow-ups

Blocked by none. Follow-up: render in a worker thread.

## Execution metrics

`Not recorded`
