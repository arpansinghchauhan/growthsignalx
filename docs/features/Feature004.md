# Feature004 — Document Processing and AI Extraction

- **Status:** In progress (GSX-23 render, GSX-24 triage and extract, GSX-25 personal data, GSX-26 dedupe/score/availability, GSX-27 editionize done)
- **Last Updated:** 2026-12-22
- **Depends on:** Feature001, Feature002, Feature003

## 1. Summary
This feature turns archived documents and manual intake into **draft records**:
1. Render pages as images (ADR-0005).
2. Triage: is it relevant, and what kind is it?
3. Extract structured fields where **every field carries a page and quote** (ADR-0007).
4. Flag and strip personal data.
5. Merge duplicates.
6. Compute the attention score and availability.

It ships with a 20-document eval that must meet its targets.

## 2. Scope
**In:**
- IntakeItem, Record, RecordFieldEvidence, RecordSource, Area and Audience models
- processing jobs, prompt files, the eval script
- admin read endpoints for records and the excluded list
- area/audience admin

**Out:** editor verification and publishing (Feature005); public pages (Feature006).

## 3. Data model

**IntakeItem** (mutable)

| Field | Type | Notes |
|---|---|---|
| route | enum `scraper`, `feed`, `manual_link`, `photo_upload`, `press_note`, `tip` | |
| sourceId | uuid? | |
| documentId | uuid? | |
| submittedBy | uuid? | |
| rawText | text? | |
| screenshotKey | string? | |
| status | enum `new`, `in_processing`, `triaged_out`, `linked`, `failed` | |
| triageLabel | string? | |
| triageReason | string? | |
| localRelevance | enum `city`, `city_area`, `up_state`, `national`, `none` (nullable) | relative to the source's city, or to any live city for shared sources |
| recordId | uuid? | |
| promptVersion | string? | |
| model | string? | |
| tokensIn / tokensOut | int? | |
| error | string? | |
| audit fields | | |

**Record** (mutable, soft delete)

| Group | Fields |
|---|---|
| Identity | `slug` (unique), `contentType` enum (`benefit`, `opportunity`, `deadline`, `price_change`, `alert`, `land`, `project_progress`, `court_order`, `civic_notice`), `pillar` enum (`money_benefit`, `opportunity`, `civic`), `scope` enum (`city`, `city_area`, `up_state`, `national`), `issuingBody`, `tags` string[] (incl. `election`) |
| Public text | `titleHi` (≤90 chars), `summaryHi`, `whatToDoHi`, `titleEn?`, `summaryEn?` |
| Opportunity | `benefitWhat?`, `benefitAmount?` (decimal), `benefitCurrency` default INR, `eligibility` json (ageMin, ageMax, incomeMax, categories[], gender, occupations[], residence, otherText), `documentsRequired` string[], `applyOnlineUrl?`, `applyOfflineWhere?`, `fee?` (text), `opensOn?`, `lastDate?`, `eventDate?`, `officialLink?`, `newValue?` and `effectiveDate?` (price_change), `timeWindow?` (alert) |
| State | `lifecycle` enum (`draft`, `in_review`, `approved`, `published`, `unpublished`, `rejected`), `availability` enum (`open`, `closing_soon`, `closed`, `evergreen`, `unknown`), `attentionScore` int 0–100, `urgencyLane` enum (`fast`, `normal`, `deep`), `visualPotential` boolean |
| Trust | `hasPersonalDataRisk` boolean, `verifiedBy?`, `verifiedAt?`, `publishedAt?`, `version` int |
| Edition copies | **RecordEditionCopy** (recordId, editionId, fits, fitReason, title, summary, whyItMatters, whatToDo, language, status `draft`/`approved`/`published`/`withdrawn`, publishedAt, version, audit fields). Unique (recordId, editionId). Versioned like Record |
| Cities | via **RecordCity** (recordId, cityId, isPrimary). City scope comes from the source's city or the extracted area. `up_state`/`national` records need no RecordCity rows: they show in every live city of the state, or everywhere |
| Links | areas (many-to-many Area), audiences (many-to-many Audience) |
| Audit | audit fields |

**RecordFieldEvidence** (mutable)

| Field | Type | Notes |
|---|---|---|
| recordId | uuid | |
| fieldName | string | |
| value | json | |
| documentId | uuid | |
| pageNumber | int | |
| quote | text | |
| bbox | json? | |
| extractedBy | enum `model`, `editor` | |
| verified | boolean | |
| verifiedBy?, verifiedAt? | | |
| audit fields | | |

Unique (recordId, fieldName).

**RecordSource** (mutable)

| Field | Type | Notes |
|---|---|---|
| recordId | uuid | |
| sourceId | uuid | |
| documentId | uuid? | |
| tier | A–D | copied from Source at link time |
| role | enum `primary`, `supporting`, `lead` | |

**Area:** `cityId`, `type` (ward, zone, tehsil, locality), `nameHi`, `nameEn`, `aliases` string[], `parentId?`. Admin CRUD; seeded later from `config/cities/<slug>/areas.seed.csv`.

**Audience:** `key`, `labelHi`, `labelEn`, global for all cities, seeded from `config/shared/audiences.yaml`:
`students`, `jobs`, `farmers`, `women`, `seniors`, `workers`, `business`, `housing`.

## 4. Pipeline (jobs)
Triggered by `collection.document.archived`, or by intake creation in Feature005. Each step is its own job, idempotent by `(intakeItemId, step)`.

1. **render** (`processing.render`):
   - PDF → PNG pages via mupdf at 150–200 DPI, ≤30 pages (config); store the keys in `Document.pageImageKeys`
   - images pass through
   - HTML → screenshot via Playwright, plus extracted main text
2. **triage** (`processing.triage`, `MODEL_TRIAGE`):
   - input: title, listed date, source, first 1–2 page images or text
   - output, validated by zod:
     ```json
     { "label": "benefit|opportunity|deadline|price_change|alert|land|project_progress|court_order|civic_notice|internal_admin|irrelevant",
       "localRelevance": "city|city_area|up_state|national|none", "reason": "…" }
     ```
   - `internal_admin`, `irrelevant` or localRelevance `none` → `triaged_out` (kept and listed for rescue)
3. **extract** (`processing.extract`, `MODEL_EXTRACT`, vision):
   - one JSON schema per content type
   - every field returns `{ value, pageNumber, quote }`; a field without a quote is dropped
   - also returns `titleHi`, `summaryHi`, `whatToDoHi`, strictly faithful to the quotes (no adjectives, no claims beyond the source), plus suggested audiences and areas
   - prompt rules:
     - never infer eligibility that is not written
     - never turn "may" into "will"
     - dates only if explicit
     - amounts exactly as written
4. **pii** (`processing.pii`):
   - regex for Indian mobile numbers, Aadhaar-like 12-digit numbers and house addresses, plus model-assisted detection of name lists and beneficiary/allottee tables
   - sets `Document.containsPersonalData` and `Record.hasPersonalDataRisk`
   - **strips personal values from every extracted field and from the public text**
   - covers every source document of the record; the record is certified (`piiCheckedVersion = version`) only when a check is complete, and nothing after this step runs for a record without that certificate
5. **dedupe** (`processing.dedupe`):
   - candidates: same `issuingBody` + trigram title similarity ≥0.6 + overlapping dates, or the same `officialLink`
   - runs only for a record whose pii check completed at its current version
   - on a match, attach as a supporting RecordSource and do not create a new record; the surviving record then loses its certificate (its version moves, risk is carried across) and is checked again over all its documents before it can advance; a correction for a published record is never applied to its live evidence
   - a corrigendum or extension (e.g. "अंतिम तिथि बढ़ाई गई", last date extended) updates the existing record's evidence; if the record is published, Feature005 turns this into a correction on approval
6. **score** (`processing.score`): attention score and urgency lane (section 5).
6a. **editionize** (`processing.editionize`, `MODEL_EXTRACT`, ADR-0010):
   - for each live (or drafting-enabled) edition, suggests `fits` true/false with a one-line reason, using the edition's `contentTypeWeights`, the record type and audiences
   - for each edition that fits, drafts a **RecordEditionCopy** in that edition's voice (from `config/editions/<slug>.yaml`): `title`, `summary`, `whyItMatters`, `whatToDo`, `language`
   - every sentence must be supported by the record's evidence; the model returns, per sentence, the evidence field(s) it relies on; a sentence without support is dropped
   - the GrowthSignal X copy is checked against `bannedWords`; a hit is rewritten once, then flagged for the editor
   - copies start in `draft`; the editor decides which editions the record goes to
7. **availability** (nightly `records.availability`, plus on every change):
   - `closed` if `lastDate` < today (IST)
   - `closing_soon` if ≤7 days left
   - `open` if `lastDate` ≥ today or `opensOn` ≤ today with no last date, and the source says it is open
   - `evergreen` when the content type has no dates by nature
   - otherwise `unknown`

The final state is a Record in `draft` with evidence and links, and the IntakeItem in `linked`. Emit `processing.record.drafted`.

## 5. Scoring (`config/shared/scoring.yaml`)
`attentionScore = round(100 × (0.35·M + 0.25·U + 0.20·R + 0.10·K + 0.10·V))`

| Term | Meaning | Values |
|---|---|---|
| **M** money/opportunity | content type | civic 0.2, opportunity 0.8, benefit with amount 1.0, price_change 0.9 |
| **U** urgency | days to `lastDate`/`eventDate` | ≤3 days 1.0, ≤7 0.8, ≤30 0.5, >30 0.2, none 0.1 |
| **R** reach | per-content-type weights | in config |
| **K** local specificity | scope | city_area 1.0, city 0.9, up_state 0.5, national 0.3 |
| **V** visual | `visualPotential` | 1 or 0 |

**Urgency lane:**
- `fast`: alert, price_change
- `normal`: deadline, or opportunity with ≤7 days left
- `deep`: everything else

## 6. Required fields per content type (`config/shared/required-fields.yaml`, used by Feature005's publish gate)

| Content type | Required |
|---|---|
| benefit | titleHi, summaryHi, benefitWhat, eligibility, (applyOnlineUrl or applyOfflineWhere), officialLink |
| opportunity | titleHi, summaryHi, eligibility, (lastDate or eventDate), officialLink |
| deadline | titleHi, lastDate, whatToDoHi, officialLink |
| price_change | titleHi, newValue, effectiveDate, officialLink |
| alert | titleHi, timeWindow, (areas or scope) |
| others | titleHi, summaryHi, officialLink |

## 7. Prompts and models
- Prompts live in `apps/api/prompts/` (`triage_v1.md`, `extract_benefit_v1.md`, …).
- Every IntakeItem stores `promptVersion`, `model` and token counts.
- The AI client sits behind a DI token (`AI_CLIENT`). Tests use a deterministic mock, and dev runs the mock when `ANTHROPIC_API_KEY` is empty.

## 8. Eval (`pnpm eval`)
- **Set:** 20 real documents from the v1 sources, including ≥5 DevLys-font PDFs from information.up.gov.in and ≥3 documents containing named lists.
- **Labels:** expected fields hand-labelled in `eval/expected/<id>.json`.
- The script runs the pipeline with the real model and writes `EVAL_REPORT.md`:
  - per-field accuracy
  - `lastDate` accuracy
  - fields without quotes
  - PII recall
  - tokens and cost per document
  - projected monthly cost at 100 documents/day
- **Targets:**
  - ≥90% `lastDate` correct
  - ≥85% key fields correct
  - 0 fields without a quote
  - 100% PII flagging on the set

## 9. Endpoints
| Method | Path | Auth | Min role | Description |
|---|---|---|---|---|
| GET | /api/v1/admin/records | Required | viewer | Filter by city (limited to the user's cities), lifecycle, contentType, source, area, availability, hasPersonalDataRisk; sort by lane + score |
| GET | /api/v1/admin/records/:id | Required | viewer | Record + evidence + sources + page image signed URLs |
| GET | /api/v1/admin/intake/excluded | Required | editor | Triaged-out items, newest first |
| POST | /api/v1/admin/intake/:id/rescue | Required | editor | Override triage label and re-run extraction |
| POST | /api/v1/admin/intake/:id/retry | Required | editor | Re-run from the failed step |
| GET/POST/PATCH/DELETE | /api/v1/admin/areas(/:id) | Required | admin (GET: viewer) | Area CRUD |
| GET | /api/v1/admin/audiences | Required | viewer | List audiences |

**Error codes:**
- `INTAKE_NOT_FOUND`
- `INTAKE_NOT_RESCUABLE`
- `AI_OUTPUT_INVALID` (schema validation failed after 2 retries → IntakeItem `failed`)

## 10. Events
- `processing.intakeItem.triaged`
- `processing.intakeItem.failed`
- `processing.record.drafted`
- `processing.record.merged`
- `processing.record.personalDataFlagged`

## 11. Frontend
Feature005 builds the review UI. This feature adds a simple read-only `/admin/records` list for debugging, plus the excluded list with a "Rescue" action.

## 12. Acceptance criteria
- [ ] A Document archived by Feature003 flows through every step and ends as a `draft` Record, or a `triaged_out` IntakeItem, without manual steps.
- [x] Hindi PDFs are read only through page images (test asserts no text-extraction path for PDFs). (`render.service.spec.ts`, `test/render.int-spec.ts`)
- [x] No extracted field without `pageNumber` and `quote` is stored (unit test with a mocked model output missing quotes). (`schemas.spec.ts`, `extract.service.spec.ts`; columns are `NOT NULL`)
- [x] Model output that fails schema validation is retried twice, then the IntakeItem is marked `failed` with `AI_OUTPUT_INVALID`. (`ai-call.service.spec.ts`, `triage.service.spec.ts`, `extract.service.spec.ts`)
- [x] PII: documents with allottee lists set both flags, and no extracted field or public text contains a name/phone from them (test). (`pii.service.spec.ts`, `personal-data.spec.ts`)
- [x] Dedupe: the same scheme arriving from two sources yields one Record with two RecordSources. (`dedupe-score.service.spec.ts`; the merge transaction itself has no database test, see status)
- [x] editionize: a labour-board camp suggests Jaankar Bano only; a master-plan change suggests both, with two different copies; no copy sentence lacks an evidence reference; a banned word in GrowthSignal X copy is rewritten or flagged (fixtures). (`editionize.service.spec.ts`, mocked model; no real-model run yet)
- [ ] A Kanpur source creates a record linked to Kanpur; a UP-state source creates an `up_state` record with no city rows. (Scope is resolved: `dedupe-scope`/`dedupe-matching.spec.ts`; the `RecordCity` rows need a migration the owner must run, see status)
- [x] Scoring and availability match the tables above (table-driven unit tests). (`scoring.spec.ts`)
- [x] The rescue action re-runs extraction with the editor's label. (`RescueService`, `extract.service.spec.ts`; the HTTP endpoint is a later story)
- [ ] `pnpm eval` produces `EVAL_REPORT.md`, and the targets in section 8 are met (or the gap is reported in the status doc with a plan).
- [x] Every IntakeItem stores `promptVersion`, `model` and token counts. (`triage.service.spec.ts`, `extract.service.spec.ts`)

## 13. Open questions
- The area seed list for each city (for Kanpur: official Nagar Nigam wards/zones with Hindi names) is not yet available. Ship the Area CRUD; seed later.
- myScheme terms of use: do not store its text in records until cleared.
