# GSX-30 — Review queue and two-pane review screen

- Feature: Feature005
- Jira: GSX-30
- PR: #44
- Status: in-review
- Date: 2026-12-22

## Implementation summary

- `modules/review`: `GET /admin/review/queue`, `POST /admin/review/records/:id/open`, `PATCH …/fields/:field`, `POST …/fields/:field/verify`.
- 30 minute soft lock on `Record.lockedBy`/`lockedUntil` (schema from PR #41; no migration here).
- Admin pages `/admin/queue` and `/admin/review/:id`: page images on the left; values, evidence, Verify, Edit and a plain preview on the right.
- An edit or verify on a screen the record has moved past is refused (`RECORD_CHANGED`).
- Dedupe neither folds away nor merges into a record with a live lock or editor work; a corrigendum for it stays its own draft.
- A never-published `in_review` record still gets its readable slug from the personal-data check.

Spec coverage: Feature005 §5 queue, opening and two-pane screen. Met: `EVIDENCE_REQUIRED`, `RECORD_LOCKED`, editors limited to their cities plus state and national records. Not built: edition copies tab and publish gate (GSX-31), actions of §7.

## Verification and tests

HTTP tests `modules/review/tests/review.http.spec.ts`, database test `test/review.int-spec.ts`, web `tests/admin-review.test.tsx`. Integration 60 passed on a throwaway PostgreSQL 18. Full-suite numbers and CI: see the PR.

## Independent review

See the PR's `REVIEW-RECORD` comment.

## Decisions and deviations

Decisions:
- A record with no `RecordCity` row takes its sources' cities; a city record with neither is admin-only.
- A value or quote holding a phone or Aadhaar number or private address is refused (`PERSONAL_DATA_NOT_ALLOWED`).
- An edit resets the field to unverified. Verifying does not move the record version.
- `open` returns the screen's data, so there is no separate detail route.

Deviations:
- The quote is shown beside the page, not boxed on it: extraction records no `bbox` (a box is drawn when one exists).
- The preview is plain text, as §5 allows before Feature006 components.

## Unresolved findings

- No release action: a lock ends only by expiry.
- The queue page offers type, mine and personal-data filters; city, source and area work in the API only.
- Nothing writes `RecordCity` yet, so a shared-source record about one city stays admin-only until something does.

## Dependencies and follow-ups

Blocks GSX-31. Depends on PR #41 (merged).

## Execution metrics

Not recorded
