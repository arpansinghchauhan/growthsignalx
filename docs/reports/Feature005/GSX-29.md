# GSX-29 — Intake routes and the editor's morning checklist

- Feature: Feature005
- Jira: GSX-29
- PR: #43
- Status: in-review
- Date: 2026-12-22

## Implementation summary

- `modules/intake`: `POST /admin/intake/link` and `/upload`, `GET /admin/checklist/today`, `POST /admin/checklist/:itemId/tick`.
- Each submission archives a Document and opens an IntakeItem that enters the Feature004 pipeline.
- Worker job `intake.snapshot` keeps the pasted page, fetched by the polite client.
- `checklist.yaml` is synced to `ChecklistItem` on API boot; `labelEn` added to the Kanpur file.
- Admin pages `/admin/intake` and `/admin/checklist`.

Spec coverage: Feature005 §§3–4 except phone confirmations. Acceptance "social link without a screenshot → `SCREENSHOT_REQUIRED`" met.

## Verification and tests

api 1071 passed (1 skipped), web 114, integration 56 on a throwaway PostgreSQL 18; typecheck passing. Lint and format pass on the committed files (one untracked local scratch file fails both). CI: see the PR.

## Independent review

See the PR's `REVIEW-RECORD` comment.

## Decisions and deviations

Decisions:
- With a screenshot, the screenshot is the evidence document; the page copy is a second document with no intake item, flagged as containing personal data because no check reads it.
- One Document and IntakeItem per uploaded file; identical content is reported as `duplicate`.
- A weekly line is overdue 7 days after its last tick, or after it was added if never ticked.
- A second tick on the same day returns the first tick.

Deviations: a link's note is stored on the document only when there is a screenshot; otherwise only the audit log has it (`IntakeItem` has no note column).

## Unresolved findings

- Phone confirmations (§4) need a `PhoneConfirmation` model, so a migration; not built.
- The note, place and date of a submission are not run through the personal-data check; they are internal only.
- Uploads are buffered in API memory (up to 200 MB per editor request). `/api/v1/admin/intake/*` skips the web proxy so the 10 MB cap stays for every other request.
- A link without a screenshot stays `new` if the snapshot job exhausts its retries on a storage or database error.
- A failed multi-file upload leaves the already stored items without an audit entry.

## Dependencies and follow-ups

PR #41 (schema) merged. Owner: decide on the phone confirmation story.

## Execution metrics

Not recorded
