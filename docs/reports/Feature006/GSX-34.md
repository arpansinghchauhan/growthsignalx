# GSX-34 — Component library and the jaankar theme (cards, badges, source box, evidence viewer, states)

- Feature: Feature006
- Jira: GSX-34
- PR: #27
- Status: in-review
- Date: 2026-12-17

## Implementation summary

- `apps/web/themes/jaankar/index.ts` is the theme entry; it re-exports the shared components under one name.
- `components/ui/`: `StatusBadge`, `DeadlineChip`, `Skeleton`, `EmptyState`, `ErrorState`, `StateFrame` (loading / empty / error / ready).
- `components/public/`: `RecordCard` (+ skeleton and error), `AlertBanner`, `SourceBox`, `EvidenceViewer` (page images, hidden for PII-flagged documents), `EligibilityList`, `DocumentsList`, `HowToApply`, `ShareBar` (WhatsApp link, copy with toast), `FilterChips`, `SearchBox`, `AreaPicker`, `CorrectionNotice`, `DisclosureFooter`, `ApplyButton` (government-site sheet with fee warning).
- All strings come from a new `ui` namespace in `i18n/hi.json` and `en.json` via `lib/ui-text.ts`; colours only through Tailwind token names.

Spec coverage: Feature006 §5.1–5.4, §5.9 (all components), §5.11 (skeleton cards, states), flow 4 (source box), flow 5 (share), flow 1 steps 5–7 (apply sheet). Not covered (other tickets): pages, data fetching, URL-query sync of chips, localStorage for the area, service worker/offline bar (text added only), reduced-motion animation review.

## Verification and tests

Web unit tests 96 pass (new `tests/components.test.tsx`, 38 tests incl. catalogue parity, no-Devanagari-literal scan, token scan). Lint, typecheck and format-check exit 0. CI result: see PR.

## Independent review

See the PR (`REVIEW-RECORD` comment).

## Decisions and deviations

Decisions: components receive formatted dates and amounts instead of reimplementing the API formatter; components read Hindi directly (edition language switching arrives with the pages); `ApplyButton` is a plain dialog without focus trap.

Deviations: none.

## Unresolved findings

Focus trapping and Escape handling for the apply sheet are not implemented; do this with the record page.

## Dependencies and follow-ups

Blocked by GSX-14 (done). Follow-ups: none created.

## Execution metrics

Not recorded
