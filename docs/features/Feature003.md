# Feature003 — Source Registry and Collection

- **Status:** Complete
- **Last Updated:** 2026-12-17
- **Depends on:** Feature001, Feature002

## 1. Summary
A source registry (loaded from `config/shared/sources.yaml` and `config/cities/*/sources.yaml`), an adapter framework that collects new items from official sites politely (ADR-0004), archiving of every fetched document (immutable, sha256), scheduled runs through pg-boss, a reachability script, and the first 14 adapter keys (11 parser modules), all built against the live behaviour recorded on 14 Dec 2026.

## 2. Scope
**In:**
- Source, FetchRun and Document models
- adapter contract and shared HTTP client
- Playwright helper
- registry sync from YAML
- scheduler wiring
- fetch and archive jobs
- 14 adapter keys (11 parser modules)
- reachability script
- admin endpoints and a simple sources page

**Out:**
- processing of documents (Feature004)
- health alerts (Feature007; this feature only records errors)

## 3. Data model

**Source** (mutable, soft delete)

| Field | Type | Notes |
|---|---|---|
| key | string, unique | e.g. `district_office_notices` |
| name | string | |
| cityId | uuid? → City | null for state/national sources in `config/shared/` |
| stateCode | string? | e.g. `UP` for state sources |
| category | string | from YAML |
| tier | enum A, B, C, D | |
| priority | enum `daily_core`, `daily`, `weekly`, `event_driven`, `later`, `internal_only` | |
| method | enum `html_list`, `html_js`, `rss`, `api`, `manual`, `offline` | |
| url | string? | |
| schedule | string? | cron, IST |
| expectedMaxGapHours | int? | |
| needsJs | boolean | |
| status | enum `active`, `paused`, `unavailable` | |
| consecutiveFailures | int | |
| lastSuccessAt | datetime? | |
| lastNewItemAt | datetime? | |
| notes | string? | |
| audit fields | | |

**FetchRun** (append-only)

| Field | Type | Notes |
|---|---|---|
| sourceId | uuid | |
| startedAt, finishedAt | datetime | |
| httpStatus | int? | |
| itemsSeen | int | |
| itemsNew | int | |
| errorKind | enum `network`, `tls`, `http_4xx`, `http_5xx`, `parse`, `blocked`, `timeout`, null | |
| error | string? | |
| jobId | string | |

**Document** (immutable)

| Field | Type | Notes |
|---|---|---|
| sourceId | uuid | |
| originUrl | string | |
| fetchedAt | datetime | |
| sha256 | string | unique together with originUrl |
| mimeType | string | |
| storageKey | string | |
| sizeBytes | int | |
| titleRaw | string? | |
| listedDate | date? | |
| listingExtra | json? | e.g. "visible upto" date |
| pageCount | int? | filled in Feature004 |
| pageImageKeys | string[] | filled in Feature004 |
| containsPersonalData | boolean | default false; set in Feature004 |

Feature004 sets `pageCount`, `pageImageKeys` and `containsPersonalData` once, through a dedicated repository method. Nothing else ever changes a Document row.

**Indexes:**
- FetchRun: (sourceId, startedAt)
- Document: (sourceId, fetchedAt), sha256

## 4. Registry
- `config/shared/sources.yaml` and each `config/cities/<slug>/sources.yaml` are the source of truth; city files set `cityId`. On boot, the api and scheduler upsert rows by `key`.
- A YAML field change updates the row; a key removed from YAML sets status to `paused`, it is never deleted.
- Admin can pause and resume a source in the database; YAML sync never overrides a manual pause.

## 5. Adapter framework
```ts
interface Adapter {
  key: string;
  listItems(ctx: AdapterContext): Promise<ListedItem[]>;                  // title, url, listedDate?, extra?
  fetchItem(ctx: AdapterContext, item: ListedItem): Promise<FetchedDocument>; // bytes|html, mimeType
}
```
- **Registration:** adapters are registered by key in a provider map. Unknown keys log an error and are skipped.
- **Shared HTTP client** (`core` or the `collection` module):
  - User-Agent `"<BRAND_NAME>-bot/1.0 (+<BOT_CONTACT_URL>)"`
  - per-host minimum gap of 3 s
  - robots.txt is checked and cached for 24 h
  - timeouts: connect 10 s, total 60 s
  - retries: 3 with exponential backoff, for network errors and 5xx only
  - **TLS verification always on.** A TLS error → `errorKind=tls`, no retry with verification off.
- **Blocked detection:** a response showing a captcha or login form (heuristics: captcha image/input, password field, known login paths) → `errorKind=blocked`. Stop the run.
- **Playwright helper:** for `needsJs` sources only, one shared browser per worker, same User-Agent and gap.
- **Fetch job** (`collection.fetch`, idempotency key `sourceKey + date + hour`):
  1. List items.
  2. Skip items already seen (same `originUrl` and the last stored sha256 matches).
  3. Fetch the new ones.
  4. Archive each (`collection.archive`).
  5. Write the FetchRun.
  6. Update the Source counters.
- **Archive job:** store the bytes at `documents/<sourceKey>/<yyyy>/<mm>/<sha256>.<ext>`, create the Document, emit `collection.document.archived`.
- **Status rule:** 3 consecutive failures, or any `tls` or `blocked` error, sets the source status to `unavailable`. It returns to `active` on the next successful manual run.

## 6. v1 adapters (live behaviour recorded 14 Dec 2026)

| Key | URL | Behaviour → implementation notes |
|---|---|---|
| `district_office_notices` | https://kanpurnagar.nic.in/notice_category/office-notice/ | HTML table (Title, Description, Start Date, End Date, File). Dates dd/mm/yyyy. Files on `cdn.s3waas.gov.in`. Only 1 active notice on test day. |
| `district_tenders` | …/notice_category/tenders/ | Same layout; was empty, so handle an empty table. |
| `district_recruitment` | …/notice_category/recruitment/ | Same layout; was empty. |
| `district_past_notices` | …/past-notices/office-notice/ | 10 rows per page, pages at `/page/N/`. Crawl until a known item. No RSS; `/wp-json/` returns 401; no sitemap. |
| `kmc_tenders` | https://kmc.up.nic.in/tenders-notice.html | Static HTML with dated PDF links. **Do not use** the noticeboard page, which redirects to an error page. |
| `kda_home` | https://www.kdaindia.co.in/ | About 95 PDF links on the homepage, dates in titles. `/en/notices.php` is empty. kdaonline.up.gov.in did not load. Homepage links lists of named people: record only; Feature004 flags them. |
| `up_info_cabinet` | https://information.up.gov.in/hi_cabinet-decision-new.aspx | HTML list, dates like `18/Nov/2026`, 30 PDFs per page; PDFs use the DevLys010 font (ADR-0005). |
| `up_info_cm_press` | https://information.up.gov.in/hi_cm-press-conference-new.aspx | Same layout. |
| `upsssc_notices` | https://upsssc.gov.in/ | Homepage notice list with date and "Visible upto"; store "visible upto" in `listingExtra`. **Must run daily.** |
| `uppsc_notices` | https://uppsc.up.nic.in/ | Same pattern; daily. |
| `upbocw_home` | https://website.upbocw.in/ | 21 PDFs, newest Nov 2026 (upbocw.in redirects here). |
| `up_msme_schemes` | https://msme.up.gov.in/ | Scheme list (CM-YUVA, MYSY, VSSY, ODOP). |
| `rbi_press` | https://rbi.org.in/pressreleases_rss.xml (+ notifications_rss.xml) | RSS feed, live. Every 2 h. |
| `pib_rss` | PIB RSS feeds incl. the PIB Lucknow region (from https://pib.gov.in/ViewRss.aspx) | RSS feed, live. Hourly. |

(14 keys; the four district lists share one parser, so 11 parser modules.)

**Deferred to a later feature (not in v1 roadmap yet):**
- `aweil_career`, `aweil_tender` (needs a Kanpur-unit filter)
- `scholarship_up`, `myscheme_up` (needsJs; myScheme terms open)

**Manual sources (no adapter, `method: manual`):**
- UP e-tender (captcha)
- Sewayojan (login + captcha)
- pensions (TLS error)
- KESCO (TLS error)
- official social accounts
- District Information Office press notes
- notice boards and newspaper legal notices
- IBJA, LPG, fuel, CNG

These are listed in YAML so they appear in the checklist (Feature005) and health views.

## 7. Reachability script (`pnpm reach`)
- Runs from the production server (ADR-0008) before the adapters are trusted.
- Fetches each adapter's entry URL once and checks: HTTP status, TLS ok, response time, captcha/login detected, robots.txt allowed.
- Writes `docs/REACHABILITY.md` with a table and the date.
- No database is needed.

## 8. Endpoints
| Method | Path | Auth | Min role | Description |
|---|---|---|---|---|
| GET | /api/v1/admin/sources | Required | viewer | List with status, last success, last new item, failures; filter `city` (limited to the user's cities) |
| GET | /api/v1/admin/sources/:key | Required | viewer | Detail |
| PATCH | /api/v1/admin/sources/:key | Required | admin | Pause or resume, edit notes |
| POST | /api/v1/admin/sources/:key/run | Required | editor | Enqueue a manual fetch now |
| GET | /api/v1/admin/sources/:key/runs | Required | viewer | Paginated fetch runs |
| GET | /api/v1/admin/documents/:id | Required | editor | Metadata + short-lived signed URL |

**Error codes:**
- `SOURCE_NOT_FOUND`
- `SOURCE_MANUAL_ONLY` (run on a manual source)
- `SOURCE_UNAVAILABLE_TLS`

## 9. Events
- `collection.document.archived` → consumed by Feature004
- `collection.source.unavailable` → consumed by Feature007
- `collection.fetchRun.failed`

## 10. Frontend
`/admin/sources`: a table with key, name, tier, priority, status badge, last success, last new item, failures, and buttons for "Run now" and "Pause/Resume".

## 11. Acceptance criteria
- [x] Shared and per-city source files sync into Source rows on boot with the right `cityId`/`stateCode`; a manual pause survives a re-sync.
- [x] Each of the 11 parser modules has a fixture test (Kanpur: GSX-20; UP state and national: GSX-21) (saved HTML/RSS under `tests/fixtures/<key>/`) that produces the expected items, including the empty-table cases.
- [x] Running a fetch twice creates no duplicate Documents.
- [x] A TLS error records `errorKind=tls`, sets the source `unavailable`, and never retries with verification off (test with a mocked TLS failure).
- [x] A captcha or login page records `errorKind=blocked` and stops the run.
- [x] The per-host gap of ≥3 s is enforced (test with a fake clock); the User-Agent contains `BRAND_NAME` and the contact URL.
- [x] Every run writes a FetchRun row; Source counters update.
- [x] UPSSSC/UPPSC store the "visible upto" date in `listingExtra`.
- [x] Archived files land at the documented storage path, and sha256 matches the bytes.
- [x] `pnpm reach` writes `docs/REACHABILITY.md` with one row per adapter (GSX-22; the file itself is generated from the India server, task GSX-49).
- [x] CI never calls a live site (network is blocked in tests).

## 12. Tests required
- Unit: HTTP client (gap, retries, TLS, blocked detection), registry sync, each parser.
- Integration: fetch job → Document rows → event emitted.
- E2E: the admin sources endpoints and the role matrix.
