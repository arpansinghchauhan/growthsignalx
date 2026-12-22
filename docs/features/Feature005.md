# Feature005 — Intake, Review and Corrections

- **Status:** In progress (§§3–4 intake and checklist: GSX-29; §5 queue and review screen: GSX-30; §5 edition copies tab and §6 publish gate: GSX-31)
- **Last Updated:** 2026-12-22
- **Depends on:** Feature001–004

## 1. Summary

The editor's workspace:

- manual intake: social links with screenshots, uploads, press notes, phone confirmations
- the morning checklist
- the ranked review queue
- a two-pane review screen for verifying field by field against the highlighted evidence
- the **publish gate** (ADR-0003), enforced in the API
- versions and **public corrections**
- the tips inbox

## 2. Scope

**In:** intake routes, checklist, review queue, verification, approve/publish/reject/merge/mark-lead, publish gate, versions, corrections, phone confirmations, tips inbox (conversion), admin UI for all of these.

**Out:** the public tip form itself (Feature006); alerts (Feature007).

## 3. Data model

- **RecordVersion** (append-only): `recordId`, `version`, `snapshot` json, `publishedBy`, `publishedAt`.
- **Correction** (append-only, public): `recordId`, `fromVersion`, `toVersion`, `whatChangedHi`, `reason`, `createdBy`, `createdAt`.
- **PhoneConfirmation** (append-only): `recordId?`, `office`, `deskOrPerson`, `confirmedText`, `calledAt`, `createdBy`. Counts as Tier D; only allowed as evidence for alert time windows.
- **ChecklistItem** (from `config/cities/<slug>/checklist.yaml`; mutable): `cityId`, `key`, `labelHi`, `labelEn`, `url?`, `sourceKey?`, `frequency` (`daily` | `weekly`), `sortOrder`.
- **ChecklistTick** (append-only): `itemId`, `date` (IST), `tickedBy`, `note?`. Unique (itemId, date).

## 4. Intake routes

Each creates an IntakeItem and enqueues the Feature004 pipeline.

- **Paste link** (`manual_link`):
  - fields: URL, source (choose from Sources incl. manual ones), note
  - **a screenshot upload is required when the source category is `official_social`**
  - the server archives a snapshot of the page HTML when it is fetchable, without bypassing logins (ADR-0004)
- **Upload** (`photo_upload` / `press_note`):
  - accepted types: images or PDF ≤20 MB each, ≤10 files
  - fields: source, date seen, location (for notice boards)
  - files are archived as Documents with the source set
- **Phone confirmation:** logged against a record.

## 5. Review workflow

- **Queue:**
  - shows records in `draft`/`in_review`
  - sort: `urgencyLane` (fast → normal → deep), then `attentionScore` desc, then `createdAt`
  - filters: city (limited to the editor's cities; state/national records visible to all editors), contentType, source, area, hasPersonalDataRisk, assigned-to-me
- **Opening a record:**
  - sets `in_review` and assigns it to the editor (soft lock for 30 min, shown to other editors)
- **Two-pane review screen:**
  - **left:** page images with the selected field's quote highlighted
  - **right:** fields, each with value, page and quote, a **Verify** checkbox and **Edit**
  - **Edit** requires choosing evidence (document, page, quote) and sets `extractedBy=editor`
  - a live preview of the public page (uses Feature006 components when available; plain preview before that)
- **Edition copies tab (ADR-0010):**
  - one column per edition, side by side: a "goes to this edition" toggle (prefilled from the AI suggestion and reason), then editable title, summary, why it matters, what to do
  - each sentence shows the evidence it relies on; adding a fact not in the evidence is blocked
  - a preview in each edition's theme
  - facts are verified once; each copy is approved separately

## 6. Publish gate (single service: `PublishGateService.check(recordId, editionId)`)

Approval is allowed only if **all** pass. The result lists each failing rule.

1. Every required field (`config/shared/required-fields.yaml`) for the content type has evidence with `verified=true`.
2. At least one RecordSource with tier A or B.
3. The personal-data check has **completed** for the current draft (`Record.piiCheckedVersion = Record.version`; null means pending or failed). Any edit to publishable text or evidence must, in the same transaction, increment `version` (and null `piiChecked*`), so a check can only certify the snapshot it analysed; `processing.pii` writes only if `version`, lifecycle and publication state are unchanged since it read the record, **and** `hasPersonalDataRisk = false` or explicitly cleared by an editor with a note (audited). A pending or failed check can never be cleared by the editor action: clearing applies only to a completed check that found something (GSX-31 acceptance).
4. Not tagged `election` while `ELECTION_SILENCE=true`.
5. The record's public text contains no phone or Aadhaar patterns (re-check).
6. The edition copy exists, is `approved`, and every sentence references verified evidence.
7. The edition copy contains none of the edition's `bannedWords`.
8. The edition is `live` (a planned edition cannot publish).

The API enforces the gate on approve and on publish. The UI shows the gate status but cannot override it.

## 7. Actions and lifecycle

```
draft → in_review → approved → published → (unpublished)
               ↘ rejected (reason required)
```

| Action                     | Rules                                                                                                                                     |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Approve                    | gate must pass; sets `verifiedBy`/`verifiedAt`                                                                                            |
| Publish                    | gate must pass again; creates a RecordVersion, increments `version`, sets `publishedAt`                                                   |
| Publish (combined)         | allowed in one call from `in_review` (approve + publish)                                                                                  |
| Unpublish                  | requires a reason, writes a Correction ("removed")                                                                                        |
| Reject                     | requires a reason                                                                                                                         |
| Merge into                 | pick a target record; this record's sources and evidence move to the target, then this record is soft-deleted                             |
| Mark as lead only          | keeps the record internal and unpublishable until an A/B source is attached                                                               |
| Editing a published record | changes go to a pending edit; re-publishing requires `whatChangedHi` + reason and creates a public **Correction** and a new RecordVersion |

## 8. Endpoints

| Method | Path                                                  | Auth     | Min role | Description                                                                          |
| ------ | ----------------------------------------------------- | -------- | -------- | ------------------------------------------------------------------------------------ |
| POST   | /api/v1/admin/intake/link                             | Required | editor   | Paste link (+ screenshot for social)                                                 |
| POST   | /api/v1/admin/intake/upload                           | Required | editor   | Multipart upload (notice board, press note, newspaper notice)                        |
| POST   | /api/v1/admin/phone-confirmations                     | Required | editor   | Log a Tier D confirmation                                                            |
| GET    | /api/v1/admin/checklist/today                         | Required | editor   | Items with today's tick state and overdue weekly items                               |
| POST   | /api/v1/admin/checklist/:itemId/tick                  | Required | editor   | Tick for today (IST)                                                                 |
| GET    | /api/v1/admin/review/queue                            | Required | editor   | Ranked queue                                                                         |
| POST   | /api/v1/admin/review/records/:id/open                 | Required | editor   | Set in_review and assign the lock                                                    |
| PATCH  | /api/v1/admin/review/records/:id/fields/:field        | Required | editor   | Edit value with new evidence                                                         |
| POST   | /api/v1/admin/review/records/:id/fields/:field/verify | Required | editor   | Mark verified / unverified                                                           |
| GET    | /api/v1/admin/review/records/:id/gate                 | Required | editor   | Gate check result                                                                    |
| POST   | /api/v1/admin/review/records/:id/approve              | Required | editor   | Gate enforced                                                                        |
| POST   | /api/v1/admin/review/records/:id/publish              | Required | editor   | Gate enforced; creates a version                                                     |
| POST   | /api/v1/admin/review/records/:id/unpublish            | Required | editor   | Reason required                                                                      |
| POST   | /api/v1/admin/review/records/:id/reject               | Required | editor   | Reason required                                                                      |
| POST   | /api/v1/admin/review/records/:id/merge                | Required | editor   | Body: targetRecordId                                                                 |
| POST   | /api/v1/admin/review/records/:id/mark-lead            | Required | editor   | Internal only                                                                        |
| POST   | /api/v1/admin/review/records/:id/clear-pii            | Required | editor   | Note required (audited)                                                              |
| GET    | /api/v1/admin/corrections                             | Required | viewer   | All corrections                                                                      |
| GET    | /api/v1/admin/tips                                    | Required | editor   | Tips inbox (needs the Tip model from Feature006; until then the route returns empty) |
| POST   | /api/v1/admin/tips/:id/convert                        | Required | editor   | Create an IntakeItem from a tip                                                      |
| POST   | /api/v1/admin/tips/:id/dismiss                        | Required | editor   | Dismiss                                                                              |

**Error codes:**

- `RECORD_PUBLISH_GATE_FAILED` (details list the failing rules)
- `RECORD_LOCKED`
- `RECORD_INVALID_TRANSITION`
- `EVIDENCE_REQUIRED`
- `SCREENSHOT_REQUIRED`
- `REASON_REQUIRED`

## 9. Events

- `review.record.approved`
- `review.record.published`
- `review.record.unpublished`
- `review.record.rejected`
- `review.record.merged`
- `review.correction.published`

Feature006 listens for these to revalidate public pages.

## 10. Frontend (`/admin`)

| Page        | Contents                                                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Queue       | Table with lane, score, type, title, source, age, lock owner                                                                             |
| Review      | Two-pane screen (section 5), a gate status panel listing failing rules, action buttons (disabled until the gate passes; the API decides) |
| Intake      | "Paste link" and "Upload" forms                                                                                                          |
| Checklist   | Today's list with tick boxes; overdue items highlighted                                                                                  |
| Tips inbox  | List of tips with convert/dismiss                                                                                                        |
| Corrections | List of corrections                                                                                                                      |

All admin text is Hindi-first with English labels.

## 11. Acceptance criteria

- [ ] Approve and publish are rejected with `RECORD_PUBLISH_GATE_FAILED` whenever any gate rule fails. Tested per rule at the API, not just the UI.
- [ ] A record with only Tier C/D sources can never be published.
- [x] Editing a field without new evidence is rejected with `EVIDENCE_REQUIRED`.
- [x] A social-source link without a screenshot is rejected with `SCREENSHOT_REQUIRED`.
- [ ] Publishing creates a RecordVersion; editing a published record and re-publishing creates exactly one public Correction.
- [ ] With `ELECTION_SILENCE=true`, records tagged `election` cannot be published and are excluded from public queries.
- [x] Two editors cannot both edit the same record; the second gets `RECORD_LOCKED` until the lock expires or is released.
- [ ] A record can be published to Jaankar Bano while its GrowthSignal X copy is still a draft; withdrawing one edition's copy leaves the other published.
- [ ] Every action writes an AuditLog entry.
- [ ] An editor sees and can act only on their cities' records (plus state/national records); other cities return `CITY_FORBIDDEN`.
- [ ] End-to-end (Playwright): upload a fixture PDF → pipeline (mocked AI) → queue → verify fields → publish → record visible through `/api/v1/public/records/:slug` (once Feature006 exists; until then, assert `published` state).

## 12. Tests required

- Unit: PublishGateService (each rule), lifecycle transitions, correction creation, checklist tick rules.
- E2E: every endpoint's role matrix and error codes.
- UI: review screen interactions (Vitest), the full flow (Playwright).
