# Feature003 — Implementation status

Feature003 is built story by story. This file records what exists so far.

## GSX-18 — Source model and config sync (2026-12-16)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done | `Source` + four enums, migration `20261216000000_sources`. `FetchRun` and `Document` are not part of this story |
| DTOs | Done | `SourcesFileDto`, `AdapterSourceConfigDto`, `ManualSourceConfigDto` (config only; no public DTO yet) |
| Repositories | Done | `SourceRepository` (sync plan applied in one transaction) |
| Services | Done | `SourcesService.syncFromConfig` on API boot, `loadSourceConfigs` |
| Controllers / routes | Not in this story | Admin sources endpoints (Feature003 §8) come in a later story |
| Jobs / schedules | Not in this story | |
| Frontend | Not in this story | Backend-only. No frontend changes |
| Unit tests | 12 | `modules/collection/tests/sources.service.spec.ts` |
| Integration tests | 1 | `test/sources.int-spec.ts`: boot fills the table, a manual pause survives a restart |
| E2E tests | 0 | |
| Lint / typecheck / format | Clean for the files of this story | |
| Docs updated | Done | DATA_MODEL, status, ARCHITECTURE, Feature003 criterion 1 |
| Known gaps | | The scheduler process does not run the sync yet (it has no database module; scheduler wiring is a later story). A key that returns after removal stays paused. Two config fixes: `stateCode: UP` on the six UP sources, quoted three manual names that broke the YAML. |

Acceptance criterion 1 (sync with the right `cityId`/`stateCode`, manual pause survives) is met; the rest of Feature003 is open.

## GSX-19 — Polite fetcher and adapter framework (2026-12-17)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done | `FetchRun` (append-only trigger), `Document`, enum `FetchErrorKind`; migration `20261217000000_fetch_runs_documents` |
| DTOs | Not in this story | No endpoint yet, so no public DTO |
| Repositories | Done | `FetchRunRepository` (create only), `DocumentRepository` (`latestByOriginUrl`, `createIfNew`), `SourceRepository.findByKey` and `recordRun` |
| Services | Done | `PoliteHttpClient`, `FetchService`, `ArchiveService`, `AdapterRegistry` |
| Controllers / routes | Not in this story | Admin sources endpoints and the sources page are not part of GSX-19 |
| Jobs / schedules | Job done, schedule not | `collection.fetch` (consumed by the worker, idempotency key source + IST hour, manual runs apart). The scheduler does not enqueue it yet |
| Frontend | Not in this story | Backend-only. No frontend changes |
| Unit tests | 497 api in total, about 85 new (collection services 97% lines) | `http/tests/*` (robots, blocked detection, host gate, client), `tests/fetch.service.spec.ts`, `fetch.job.spec.ts`, `adapter-registry.spec.ts`, config and dates, `core/network-block.spec.ts` |
| Integration tests | 1 | `test/fetch.int-spec.ts`: real database and storage folder, scripted adapter |
| E2E tests | 0 | |
| Lint / typecheck / format | Clean | |
| Docs updated | Done | DATA_MODEL, ARCHITECTURE, status, Feature003 criteria |
| Known gaps | | No concrete adapter yet (GSX-20, GSX-21). No Playwright helper (no `needsJs` source is in v1). No scheduler wiring, admin endpoints or sources page. `Crawl-delay` in robots.txt is not read (the 3 s gap applies). Connect timeout is "time to first byte of the answer" because `fetch` has no separate connect phase |

Acceptance criteria met by this story: no duplicate Documents on re-run; TLS error → `tls`, source `unavailable`, never retried with verification off; captcha/login → `blocked` and the run stops; ≥3 s per-host gap with a fake clock and a User-Agent with brand and contact URL; every run writes a FetchRun and updates the counters; archive path and sha256; no live site in tests. Still open for the feature: parser fixtures (GSX-20/21), `listingExtra` for UPSSSC/UPPSC (GSX-21), `pnpm reach` (GSX-22).

## GSX-20 — Kanpur parsers (2026-12-17)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | None | No model change |
| DTOs / Repositories / Controllers / Frontend | Not in this story | Backend-only. No frontend changes |
| Services | Done | `HtmlListAdapter` (one page or numbered pages `…/page/N/`, stops at a 404, an empty page or the first known item, hard limit 50 pages); parsers `district-notices` (4 district keys), `kmc-tenders`, `kda-home`; `kanpurAdapters()` registered in `FetchingModule`; `AdapterContext.isKnown` (backed by `DocumentRepository.latestByOriginUrl`) |
| Jobs / schedules | No change | Schedules come from the source config |
| Unit tests | 23 new (`adapters/tests/*.spec.ts`), api collection suite 115 | Fixture per parser incl. empty-table and header-less empty cases; paged crawl, known-item stop, 404 end; a config test that every Kanpur `html_list` source has an adapter |
| Integration / E2E tests | 0 / 0 | |
| Lint / typecheck / format | Clean for the repo's tracked files | `pnpm lint` also reports an untracked `.github/modernize` helper script that is not in git |
| Docs updated | Done | Feature003 criteria note, status, ARCHITECTURE, slice reports under docs/reports/ |
| Known gaps | | The fixtures are small hand-written pages that follow Feature003 §6 (the tests never call live sites); they have not been compared with the live pages. The first run from the India server (`pnpm reach`, GSX-22) is the real check. `up_info_*`, UPSSSC, UPPSC, UPBOCW, MSME, RBI, PIB are GSX-21 |

Acceptance criteria met by this story: the fixture test for the 6 Kanpur parser modules (the criterion stays open until GSX-21 adds the other 5), the past-notice crawl stops at the first known item.

## GSX-21 — UP state and national parsers (2026-12-17)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | None | No model change |
| DTOs / Repositories / Controllers / Frontend | Not in this story | Backend-only. No frontend changes |
| Services | Done | `upNationalAdapters()` (registered in `FetchingModule`): `up_info_cabinet`, `up_info_cm_press`, `upbocw_home` use the dated-links parser; `parseNoticeBoard` (`upsssc_notices`, `uppsc_notices`, `extra.visibleUpto`); `parseMsmeSchemes` (scheme pages marked `refetch`); `RssAdapter` + `parseRssFeed` (`rbi_press`, with `extraUrls`), `pibAdapter` + `parsePibFeedLinks` (`pib_rss`) |
| Jobs / schedules | No change | Schedules come from the source config |
| Unit tests | 18 new (`adapters/tests/up-national-parsers.spec.ts`), api collection suite 133 | Fixture per parser; Visible-upto, IST date from a UTC timestamp, Atom, repeated item across feeds, one feed failing, all feeds failing, PIB feed discovery; a config test that every state and national adapter source has an adapter |
| Integration / E2E tests | 0 / 0 | |
| Lint / typecheck / format | Clean | |
| Docs updated | Done | Feature003 criteria, status, ARCHITECTURE, slice reports under docs/reports/ |
| Known gaps | | Fixtures are hand-written from §6, not saved live pages. The PIB feed links are picked by link text (Lucknow, All Ministries, Press Release) and the notice-board and MSME parsers are generic: `pnpm reach` from the India server (GSX-22) is the real check. Only the first page of the cabinet and CM press lists (30 PDFs) is read |

All Feature003 §11 parser-fixture and `listingExtra` criteria are now met.

## GSX-22 — Manual sources and `pnpm reach` (2026-12-16)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | None | No model change |
| DTOs / Repositories / Controllers / Frontend | Not in this story | Backend-only. No frontend changes |
| Services | Done | `ReachabilityProbe` (`modules/collection/reach/reach.ts`): per URL status, TLS, response time, captcha/login, robots.txt; `renderReachability` (`report.ts`); CLI `src/scripts/reach.ts`; `pnpm reach` at the root and in `apps/api` |
| Manual sources | Already done | The 12 manual and offline sources of §6 were synced from `config/cities/kanpur/sources.yaml` since GSX-18; a test now proves they are listed and never probed |
| Jobs / schedules | None | |
| Unit tests | 14 new (`reach/tests/reach.spec.ts`), api collection suite 147 | Probe outcomes (ok, robots disallow/unreadable, TLS, captcha, login, redirect, 4xx, 3 s gap, one robots read per host, bad URL), the real source config gives one row per adapter key, report text |
| Integration / E2E tests | 0 / 0 | The script is not run in CI: it would call live sites |
| Lint / typecheck / format | Clean | |
| Docs updated | Done | Feature003 criterion, status, ARCHITECTURE, slice reports under docs/reports/ |
| Known gaps | | `docs/REACHABILITY.md` does not exist yet: it must be generated from the India server (GSX-49) with `BRAND_NAME` and `BOT_CONTACT_URL` set. The script refuses to run without them (no placeholder identity on real sites). Still open for Feature003: scheduler enqueueing, admin sources endpoints (§8) and sources page (§10) |

## GSX-81 — Collection wiring: scheduler, admin endpoints and page, browser helper (2026-12-17)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Not in this story | No schema change |
| DTOs | Done | `SourceDto`, `SourcePageDto`, `UpdateSourceDto`, `ListSourcesQueryDto`, `RunSourceResultDto`, `FetchRunDto`, `FetchRunPageDto`, `DocumentDto` (`dto/source-admin.dto.ts`) |
| Repositories | Done | `SourceRepository` (`findSchedulable`, `listForAdmin`, `updateByAdmin`), `FetchRunRepository` (`pageForSource`, `latestForSource`) |
| Services | Done | `CollectionSchedulerService`, `SourcesAdminService`, `DocumentsAdminService`, cron reader (`services/cron.ts`), `BrowserTransport` |
| Controllers / routes | Done | six routes under `/admin/sources` and `/admin/documents`, see API_SPEC |
| Jobs / schedules | Done | the scheduler enqueues `collection.fetch` from each source's IST cron; `FetchJobProducer` is the sending side |
| Frontend | Done | `/admin/sources` table with Run now and Pause/Resume, nav link |
| Unit tests | 51 api, 10 web | cron 12, scheduler 9, browser transport 7, render routing 5, admin HTTP 25 (these include the role, city-scope and audit checks); web `admin-sources.test.tsx` 10 |
| Integration tests | 0 new | `test/entrypoints.int-spec.ts` still boots the scheduler and api with the new modules |
| E2E tests | 0 | the page is covered by component tests with a stubbed API |
| Lint / typecheck / format | Clean | |
| Docs updated | Done | API_SPEC, ARCHITECTURE, status, Feature003 |
| Known gaps | | `notes` edited in the admin are overwritten by the next config sync when the file has other notes (a separate column needs a migration). No source needs the browser in v1, so `BrowserTransport` is covered by unit tests with a mocked Playwright only. |
