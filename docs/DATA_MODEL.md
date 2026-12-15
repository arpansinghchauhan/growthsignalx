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

## Planned

| Model | Feature | Purpose | Mutability |
|---|---|---|---|
| UserCityRole | 002 | Which cities an editor/viewer may work on | mutable |
| User | 002 | Admin/editor/viewer accounts, password hash, optional TOTP | mutable, soft delete |
| Session | 002 | Server-side sessions / refresh tokens | mutable |
| AuditLog | 002 | Who did what, before/after | append-only |
| Source | 003 | Registry of official sources and adapters (tier, method, schedule, status); `cityId` null for state/national sources | mutable |
| FetchRun | 003 | One row per adapter run, with error kind | append-only |
| Document | 003 | Archived original file/page, sha256, page images, PII flag | immutable |
| IntakeItem | 004 | Every item entering the pipeline (scraper, manual link, upload, press note, tip, feed) | mutable |
| Record | 004 | One actionable update: content, opportunity fields, lifecycle, availability, score | mutable, soft delete |
| RecordFieldEvidence | 004 | Value + document + page + quote for each extracted field; verification state | mutable |
| RecordSource | 004 | Record ↔ Source/Document links with tier and role | mutable |
| Area | 004 | Wards, zones, tehsils, localities of a city (Hindi/English names, aliases) | mutable, soft delete |
| RecordEditionCopy | 004/005 | Per-edition copy of a record (title, summary, whyItMatters, whatToDo, language), relevance reason, own status and publishedAt | mutable, versioned |
| RecordCity | 004 | Record ↔ City links (primary city flag) | mutable |
| Audience | 004 | Audience tags (students, farmers, …) | mutable |
| RecordVersion | 005 | Snapshot on every publish | append-only |
| Correction | 005 | Public correction entries | append-only |
| PhoneConfirmation | 005 | Tier D confirmation log | append-only |
| ChecklistItem / ChecklistTick | 005 | Editor's morning checklist and daily ticks | mutable |
| Tip | 006 | Public tip submissions (contact internal only) | mutable |
| ShareAsset / DailyPost / ShortLink | 010 | Generated share images per record and edition, daily post drafts, short links with channel tags | mutable |
| (Record fields for `participation`) | 011 | participationKind, organiser, whatYouDo, startAt/endAt, howToJoin, whoCanJoin, officialContact | mutable |
| HealthAlert | 007 | Alerts raised for sources and queues | mutable |

Field-level definitions for each planned model are in its feature document.
