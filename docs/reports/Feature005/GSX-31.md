# GSX-31 — Edition copies tab and per-edition publish gate

- Feature: Feature005
- Jira: GSX-31
- PR: pending (filled in after the push)
- Status: in-review
- Date: 2026-12-22

## Implementation summary

- `PublishGateService` (`modules/review`): the eight rules of Feature005 §6 as one pure function (`gate/publish-gate.ts`), loaded per record and edition. `check`, `checkAll` and `assert` (throws `RECORD_PUBLISH_GATE_FAILED`, 422, with every failing rule). Exported by `ReviewModule` so GSX-32's approve and publish call the same gate.
- Endpoints: `GET …/records/:id/gate`, `GET` and `PATCH …/edition-copies[/:editionId]`, `POST …/edition-copies/:editionId/approve` and `/unapprove`, `POST …/records/:id/clear-pii`.
- `required-fields.yaml` is read by `loadRequiredFields` (an "either" entry is a list); `ELECTION_SILENCE` is now in `AppConfig.electionSilence`.
- `RecordAccess` extracted from `ReviewService` (city rule, lock request, why a lock was refused) so field edits and copy edits share it.
- Admin: an "edition copies" section on `/admin/review/:id`, one column per edition: fit toggle, four text fields, save, approve, take back, the failing gate rules with reason codes, and a plain preview.
- No schema change: `RecordEditionCopy` came with PR #41.

Spec coverage (Feature005 §§5–6, ADR-0010): met: copies side by side, approved separately, each rule tested at the API, Tier C/D-only never passes rule 2, a copy that adds a figure not in the evidence is blocked, a pending or failed personal-data check can never be cleared, a record's gate can pass for one edition while the other copy is a draft. Not built (GSX-32): the record-level approve and publish actions that call the gate, `RecordVersion`, corrections, withdrawing a published copy, the `review.record.*` events. So acceptance criteria of §11 stay unticked until GSX-32 wires the actions: the gate itself is tested through copy approval and `GET gate`.

## Verification and tests

- New: `publish-gate.spec.ts` (36, each rule pass and fail, "either" fields, banned words, figures), `edition-copies.http.spec.ts` (31: role matrix, city scope, one test per rule through copy approval, edit, lock, stale revision, clear-pii), `test/edition-copies.int-spec.ts` (8 on PostgreSQL 18: create, approve once, lock, stale record or copy, published copy untouched, soft-deleted copy, clear-pii), web `admin-edition-copies.test.tsx` (10).
- Existing `admin-review.test.tsx` mock now answers the new `edition-copies` request; no assertion changed.
- Full run: api 1154 passed, 1 skipped (as before); web 131 passed. Integration: `edition-copies` and `review` files, 12 passed on a throwaway PostgreSQL 18 (the full integration set was not run).
- Lint, typecheck and format: clean.
- A stray untracked `apps/api/src/shared/utils/zz.spec.ts` (a slug probe with `console.log`, not from this work) failed lint; it was moved out of the repo to the session scratchpad, not deleted.

## Independent review

See the PR's `REVIEW-RECORD` comment (none yet at the time of writing).

## Decisions and deviations

Decisions:
- Per-sentence evidence references are not stored (no column; the editionize step in PR #42 checks them at draft time only). Rule 6 and the copy editor therefore check figures: every number in a copy must appear in the record's evidence (verified evidence for the gate, any evidence while drafting).
- Approving a copy asks rule 6 for "a fitting draft with supported figures" and skips rule 8, so GrowthSignal X copies can be approved before that edition is live; the gate for publishing still fails rule 8 until it is.
- A published copy cannot be edited here (`RECORD_INVALID_TRANSITION`): that is the correction flow of GSX-32. The `withdrawn` status is therefore not written yet.
- Copy and clear-pii writes use the review lock and revision like field edits; approving also checks the record and copy versions the gate read, so an edit between the check and the write cannot be approved by it.
- Gate details carry field names, counts and reason codes only; digit runs over 9 characters are shown as `[long number]`.
- `clear-pii` applies only to a completed check at the current `version` that found something; the audit entry keeps the editor's note (personal-data checked).

Deviations:
- Preview per edition is plain text in the admin theme, not each edition's theme: only the Jaankar theme exists (GSX-34); the GrowthSignal X theme is GSX-40.
- Jira lists GSX-27 (editionize, PR #42) as a blocker. It is not merged and conflicts with main, but this slice needs only the schema that is already on main; copies here are created by the editor or by tests, and the editionize step will fill the same rows. No code was taken from PR #42.

## Unresolved findings

- The figures check misses a word-level new fact ("free" for a paid scheme); a stricter check needs the per-sentence references.
- The queue and screen do not yet show "copy approved" per edition; the gate panel on the screen does.
- Nothing yet turns a passing gate into a published record (GSX-32).

## Dependencies and follow-ups

Blocked by GSX-27 (PR #42, open) in Jira only for the editionize drafts; GSX-30 merged. Blocks GSX-32, GSX-67. Follow-ups: none created.

## Execution metrics

Not recorded
