# Data Model

Conventions (ENGINEERING_STANDARDS §5):
- UUID primary keys.
- `createdAt`, `updatedAt`, `createdBy`, `updatedBy` on every mutable model.
- `deletedAt` soft delete unless the model is immutable or append-only.
- UTC times; Hindi text in NFC.

Implement.md Step 7 moves each model from **Planned** to **Implemented** when its feature ships.

## Implemented
### City (Feature001, GSX-13)
Rows come from `config/cities/<slug>/city.yaml`, synced when the API boots. Soft delete.

| Field | Type | Notes |
|---|---|---|
| id | uuid | primary key |
| slug | string | unique; the folder name; used in URLs |
| nameHi, nameEn | string | |
| stateCode | string | two letters |
| centreLat, centreLng | float | |
| status | enum `live` \| `coming_soon` | |
| promiseLineHi | string | |
| sortOrder | int | list order |
| createdAt, updatedAt, createdBy, updatedBy, deletedAt | | `createdBy`/`updatedBy` are null for the sync |

A city whose folder is removed is soft-deleted; putting the folder back restores the same row.

### Edition (Feature001, GSX-13)
Rows come from `config/editions/<slug>.yaml`, synced when the API boots. Never deleted: a row without a file is ignored.

| Field | Type | Notes |
|---|---|---|
| id | uuid | primary key |
| slug | string | unique; the file name |
| name, nameLatin | string | |
| domains | string[] | no domain belongs to two editions (checked at boot) |
| defaultLanguage, languages | string, string[] | `hi`, `en` |
| theme, tagline, footerLine, parentLine | string | |
| voice, contentTypeWeights (json), bannedWords (string[]) | | internal; never in a public response |
| status | enum `live` \| `planned` | |
| createdAt, updatedAt, createdBy, updatedBy | | |

No indexes beyond the unique slugs; no relations yet. `isDefault` stays in the file and is not stored.

### User (Feature002, GSX-15)
Admin-app accounts. Mutable, soft delete. Migration `users_sessions`.

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| email | string | unique, stored lower-case; a deleted user keeps the address |
| name | string | |
| passwordHash | string | argon2id (19 MiB, 2 passes); never leaves the API |
| role | enum `admin` \| `editor` \| `viewer` | |
| totpSecret | string? | AES-256-GCM sealed with a key derived from `SESSION_SECRET`; never leaves the API |
| totpEnabled | bool | false until a code is verified |
| isActive | bool | an inactive user cannot log in |
| mustChangePassword | bool | default true; cleared by `POST /auth/password` (GSX-17 uses it for the bootstrap admin) |
| lastLoginAt | datetime? | |
| failedLoginCount, failedWindowStart, lockedUntil | int, datetime?, datetime? | lockout bookkeeping, see Feature002 §4 |
| createdAt, updatedAt, createdBy, updatedBy, deletedAt | | |

### Session (Feature002, GSX-15)
One login. Mutable, never deleted (a revoked row stays as the record). Index on `userId`.

| Field | Type | Notes |
|---|---|---|
| id | uuid | also the first half of the refresh token `<id>.<secret>` |
| userId | uuid → User | |
| refreshTokenHash | string | sha256 of the secret half; replaced on every refresh |
| expiresAt | datetime | 7 days from the last refresh |
| revokedAt | datetime? | set by logout, reuse detection, password change elsewhere, deactivation |
| userAgent, ip | string? | |
| createdAt | datetime | |

### UserCityRole (Feature002, GSX-16)
The cities an editor or viewer may work on (ADR-0009). Admins are global and have no rows. Mutable, soft delete: a dropped assignment gets `deletedAt`, and adding it again revives the same row. Unique (`userId`, `cityId`); index on `cityId`.

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| userId | uuid → User | |
| cityId | uuid → City | |
| createdAt, updatedAt, createdBy, updatedBy, deletedAt | | |

### AuditLog (Feature002, GSX-16)
Append-only: the API has no update or delete, and a database trigger (`AuditLog_append_only`) refuses both. Indexes: (`entityType`, `entityId`), `actorId`, `createdAt`.

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| actorId | uuid? | null for the system or a job; not a foreign key, so the log never depends on the user row |
| action | string | `<module>.<entity>.<verb>`, e.g. `identity.user.setCities` |
| entityType, entityId | string | |
| before, after | json? | snapshots with credential-like keys replaced by `[redacted]` |
| requestId | string | the `meta.requestId` of the request that made the change |
| ip | string? | |
| createdAt | datetime | |

### Source (Feature003, GSX-18)
Rows come from `config/shared/sources.yaml` (`cityId` null) and `config/cities/<slug>/sources.yaml`, synced when the API boots. Mutable, soft-delete column present but unused: a key that leaves the config is set to `paused`, never deleted. Index on `cityId`.

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| key | string | unique, permanent, e.g. `district_office_notices` |
| name, category | string | |
| cityId | uuid? → City | null for state and national sources |
| stateCode | string? | `UP` for state sources (set in the YAML) |
| tier | enum `A` `B` `C` `D` | |
| priority | enum `daily_core` `daily` `weekly` `event_driven` `later` `internal_only` | manual sources get it from their `frequency` |
| method | enum `html_list` `html_js` `rss` `api` `manual` `offline` | `offline` = category `offline` in the YAML |
| url | string? | |
| extraUrls | string[] | further feeds of the same source (RBI notifications) |
| schedule | string? | cron, IST; null for manual sources |
| expectedMaxGapHours | int? | |
| needsJs | boolean | default false; true when method is `html_js` unless the YAML says otherwise |
| status | enum `active` `paused` `unavailable` | owned by the running system and admins; the sync never writes it, except to pause a removed key |
| consecutiveFailures | int | |
| lastSuccessAt, lastNewItemAt | datetime? | |
| notes | string? | manual sources: the YAML `reason` plus "Checked by hand: <frequency>" |
| createdAt, updatedAt, createdBy, updatedBy, deletedAt | | |

### FetchRun (Feature003, GSX-19)
One row per run of a source's fetch job, written even when the run failed. Append-only: a database trigger (`FetchRun_append_only`) refuses UPDATE and DELETE, and the model has no `updatedAt` or `deletedAt`. Index on (`sourceId`, `startedAt`).

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| sourceId | uuid → Source | |
| startedAt, finishedAt | datetime | |
| httpStatus | int? | status of the last answer (or error answer) the run saw |
| itemsSeen | int | items the listing showed |
| itemsNew | int | Documents added by this run |
| errorKind | enum? `network` `tls` `http_4xx` `http_5xx` `parse` `blocked` `timeout` | null = success. A robots.txt refusal is `blocked` |
| error | string? | cut to 500 characters |
| jobId | string | the queue job id |
| createdAt | datetime | |

### Document (Feature003, GSX-19)
An archived original. Immutable: nothing changes a row except Feature004, once, for `pageCount`, `pageImageKeys` and `containsPersonalData`. No `updatedAt`, no `deletedAt`. Unique on (`originUrl`, `sha256`), so the same bytes at the same address are never stored twice; indexes on (`sourceId`, `fetchedAt`) and `sha256`.

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| sourceId | uuid → Source | |
| originUrl | string | the address it was fetched from |
| fetchedAt | datetime | start of the run that fetched it |
| sha256 | string | of the stored bytes |
| mimeType | string | without parameters, lower case |
| storageKey | string | `documents/<sourceKey>/<yyyy>/<mm>/<sha256>.<ext>`, month in IST |
| sizeBytes | int | |
| titleRaw | string? | the title as the listing showed it |
| listedDate | date? | the date the listing showed |
| listingExtra | json? | e.g. `{ "visibleUpto": "2026-12-31" }` |
| pageCount, pageImageKeys | int?, string[] | filled by the render step (GSX-23): `pageCount` is the pages in the file, `pageImageKeys` the rendered pages (at most `RENDER_MAX_PAGES`); an image's key is its own `storageKey` |
| containsPersonalData | boolean | default false; set in Feature004 |
| createdAt | datetime | |

### IntakeItem (Feature004, GSX-23)
Every thing that enters the pipeline, one per archived document (unique `documentId`). Mutable, no soft delete: a triaged-out or failed item stays listed so an editor can rescue it. Indexes on (`status`, `createdAt`) and `sourceId`. The pipeline steps of later stories fill the triage, token and record fields.

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| route | enum `scraper` `feed` `manual_link` `photo_upload` `press_note` `tip` | `feed` for RSS sources, `scraper` for other collected ones |
| sourceId, documentId | uuid? → Source, Document | |
| submittedBy | uuid? | the user of a manual route |
| rawText | text? | main text of an HTML page or a note. **Never filled from a PDF** (ADR-0005) |
| screenshotKey | string? | the page screenshot of an HTML document |
| status | enum `new` `in_processing` `triaged_out` `linked` `failed` | the render step moves `new` → `in_processing`, or → `failed` with `error` |
| triageLabel, triageReason, localRelevance | | filled by triage (GSX-24); a rescue overwrites the label |
| recordId | uuid? → Record | set by the extract step together with `status = linked` |
| promptVersion, model, tokensIn, tokensOut | | comma-joined across steps (`triage_v1,extract_v1`, `<triage model>,<extract model>`); tokens are summed over steps and retries |
| error | text? | cut to 500 characters |
| createdAt, updatedAt, createdBy, updatedBy | | |

### Record (Feature004, GSX-24)
Created as a `draft` by the extract step. Mutable, soft delete (`deletedAt`), indexes on (`lifecycle`, `urgencyLane`, `attentionScore`) and `contentType`. **Only the columns below exist yet**: the opportunity columns (`benefitWhat`, `lastDate`, …) live as evidence rows until a later story needs them as columns; `Area` and `Audience` come with their stories. `RecordCity` and `RecordEditionCopy` (schema only, below) and the soft-lock columns arrived in migration `20261221000000_edition_copy_city_checklist_lock_health`.

| Field | Type | Notes |
|---|---|---|
| id, slug | uuid, string | slug is `<hindi title slug>-<first 8 of id>`, stored once, unique |
| contentType | enum `benefit` `opportunity` `deadline` `price_change` `alert` `land` `project_progress` `court_order` `civic_notice` | the triage label |
| pillar | enum `money_benefit` `opportunity` `civic` | benefit, price_change → money_benefit; opportunity, deadline → opportunity; the rest civic |
| scope | enum `city` `city_area` `up_state` `national` | the triage `localRelevance` |
| issuingBody, tags[] | | |
| titleHi (≤90), summaryHi?, whatToDoHi? | | model text, faithful to the quotes |
| suggestedAudiences[], suggestedAreas[] | string[] | what the model suggested; matched to Audience/Area rows later |
| lifecycle | enum `draft` … `rejected` | `draft` |
| availability, attentionScore, urgencyLane, visualPotential | | defaults `unknown`, 0, `deep`, model's guess; set by the score/availability stories |
| hasPersonalDataRisk | boolean | default false; set by `processing.pii` (GSX-25), never cleared by it |
| verifiedBy?, verifiedAt?, publishedAt?, version | | |
| lockedBy?, lockedUntil? | uuid?, timestamptz? | soft review lock (Feature005 §5, GSX-30): the editor and when the lock lapses; both null = unlocked, a past `lockedUntil` = free. Index (`lockedBy`, `lockedUntil`). **Columns only**: nothing reads or writes them yet |
| audit fields, deletedAt | | |

### RecordFieldEvidence (Feature004, GSX-24)
One extracted fact with its place in the document (ADR-0007). Unique (`recordId`, `fieldName`); index on `documentId`. `pageNumber` and `quote` are `NOT NULL`: a field without them is never written.

| Field | Type | Notes |
|---|---|---|
| recordId, documentId | uuid → Record, Document | |
| fieldName | string | one of the names in `FIELDS_BY_TYPE` (`processing/ai/content-types.ts`) |
| value | json | dates `YYYY-MM-DD`, amounts as numbers |
| pageNumber, quote | int, text | 1-based page; quote copied from it |
| bbox | json? | filled by the review UI later |
| extractedBy | enum `model` `editor` | |
| verified, verifiedBy?, verifiedAt? | | Feature005 |
| audit fields | | |

### RecordSource (Feature004, GSX-24)
Unique (`recordId`, `sourceId`, `documentId`); index on `sourceId`. `tier` is copied from the Source at link time; `role` is `primary` for the document that created the record. `supporting` and `lead` come with dedupe.

### RecordEditionCopy (Feature004 §3, GSX-27)
The text of one record for one edition (ADR-0010). Mutable, versioned like Record, audit fields, soft delete (`deletedAt`). Two different endings: `status = withdrawn` takes a published copy off the site and keeps it in the editor's list; `deletedAt` removes it from the working set. A soft-deleted copy **still holds its unique pair**, so code reactivates it (clears `deletedAt`) instead of inserting a second row. Written by `processing.editionize` as a `draft`. The pipeline replaces only its own untouched drafts (`status = draft`, `updatedBy` null), and only while the record is certified at the version the copy was drafted from. The per-sentence evidence references are checked at drafting time and **not stored** (no column); an editor-facing flag is written at the start of `fitReason` as `CHECK (…)`.

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| recordId, editionId | uuid | foreign keys (restrict); **unique (`recordId`, `editionId`)**; index (`editionId`, `status`) |
| fits | boolean | the record goes to this edition |
| fitReason?, title?, summary?, whyItMatters?, whatToDo? | text | empty while `fits` is false or before drafting |
| language | string | edition language code |
| status | enum `draft` `approved` `published` `withdrawn` | `draft` |
| publishedAt?, version | | version 1 |
| audit fields, deletedAt | | |

### RecordCity (Feature004 §3, GSX-26) — schema only
Record ↔ City. `up_state` and `national` records have no rows. Mutable, audit fields, soft delete: a removed link gets `deletedAt` and **still holds its unique pair**, so code reactivates it rather than inserting a second row. **Table only.**

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| recordId, cityId | uuid | foreign keys (restrict); **unique (`recordId`, `cityId`)**; index `cityId` |
| isPrimary | boolean | default false. At most one primary per record is **not** enforced by the database (open question, see the GSX-27 report) |
| audit fields, deletedAt | | |

### ChecklistItem (Feature005 §3, GSX-29)
One line of a city's morning checklist, synced from `config/cities/<slug>/checklist.yaml`. Mutable, soft delete: a line removed from the file is hidden, never dropped, because its ticks are history. Synced on API boot.

| Field | Type | Notes |
|---|---|---|
| id, cityId | uuid | `cityId` foreign key (restrict); **unique (`cityId`, `key`)** |
| key, labelHi, labelEn | string | |
| url?, sourceKey? | string | `sourceKey` names a Source key; deliberately not a foreign key |
| frequency | enum `daily` `weekly` | |
| sortOrder | int | |
| audit fields, deletedAt | | |

### ChecklistTick (Feature005 §3, GSX-29)
An editor's tick of one line for one day. **Append-only**, enforced by triggers: `ChecklistTick_append_only` refuses UPDATE and DELETE, and `ChecklistTick_no_truncate` refuses TRUNCATE, including `TRUNCATE "ChecklistItem" CASCADE`. So a test cannot clean it up: roll back a transaction or drop the test database (AuditLog and FetchRun keep their row-only guards; GSX-78). The city is the item's city. Written by `POST /admin/checklist/:itemId/tick`.

| Field | Type | Notes |
|---|---|---|
| id, itemId | uuid | `itemId` foreign key (restrict) |
| date | date | the calendar day **in IST**, a `date` and not an instant; callers must derive it with `istDate`, never from the UTC date. **Unique (`itemId`, `date`)**; index `date` |
| tickedBy | uuid | the user; no foreign key, like `AuditLog.actorId` |
| note? | text | |
| createdAt | timestamptz | |

### HealthAlert (Feature007 §3, GSX-39) — schema only
An alert for a source or the system. Mutable, audit fields, soft delete. `resolved` means the condition cleared and the row stays as history; `deletedAt` hides a row from the lists. **Table only.**

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| kind | enum | the ten kinds of Feature007 §4: `source_failing` `source_tls` `source_blocked` `source_stale` `expiring_source_missed` `queue_backlog` `ai_failures` `review_backlog` `checklist_missed` `deadline_soon_unpublished` |
| severity | enum `warning` `critical` | |
| sourceId? | uuid | foreign key to Source (restrict, so a source with alerts cannot be removed); null for system alerts |
| message, details | text, json | details default `{}` |
| firstSeenAt, lastSeenAt, occurrences | | defaults now, now, 1 (check: ≥ 1) |
| status | enum `open` `acknowledged` `resolved` | `open` |
| acknowledgedBy?, acknowledgedAt?, resolvedAt? | | `acknowledgedBy` is a user id without a foreign key |
| audit fields, deletedAt | | |

**One unresolved alert per (`kind`, `sourceId`), and one per `kind` among alerts with no source**: two partial unique indexes written by hand in the migration, both `WHERE status <> 'resolved'` (`HealthAlert_one_unresolved_per_kind_source` also `AND sourceId IS NOT NULL`, `HealthAlert_one_unresolved_per_kind_system` also `AND sourceId IS NULL`). A source whose id is the nil uuid is a normal source. Prisma cannot express them, so the code must treat a unique-violation on `HealthAlert` as "increment the existing alert". `acknowledged` counts as unresolved; resolving frees the slot; **soft-deleting an unresolved alert does not**, so resolve it first or reactivate it.

## Planned

| Model | Feature | Purpose | Mutability |
|---|---|---|---|
| Area | 004 | Wards, zones, tehsils, localities of a city (Hindi/English names, aliases) | mutable, soft delete |
| Audience | 004 | Audience tags (students, farmers, …) | mutable |
| RecordVersion | 005 | Snapshot on every publish | append-only |
| Correction | 005 | Public correction entries | append-only |
| PhoneConfirmation | 005 | Tier D confirmation log | append-only |
| Tip | 006 | Public tip submissions (contact internal only) | mutable |
| ShareAsset / DailyPost / ShortLink | 010 | Generated share images per record and edition, daily post drafts, short links with channel tags | mutable |
| (Record fields for `participation`) | 011 | participationKind, organiser, whatYouDo, startAt/endAt, howToJoin, whoCanJoin, officialContact | mutable |

Field-level definitions for each planned model are in its feature document.
