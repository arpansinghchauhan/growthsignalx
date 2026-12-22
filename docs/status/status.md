# Project Status

Last updated: 2026-12-15

## Shipped features
| Date | Feature | Name | Status |
|---|---|---|---|
| 2026-12-15 | Feature001 (GSX-10 only) | Monorepo scaffold | Shipped |
| 2026-12-15 | Feature001 (GSX-57) | Scaffold follow-ups: PostgreSQL 18, git naming, dev file route | Shipped |
| 2026-12-15 | Feature001 (GSX-11) | API core: validation, envelope, errors, JSON logs, BaseRepository, health | Shipped |
| 2026-12-15 | Feature001 (GSX-58) | Health answers 503 when the database or queue is down | Shipped |
| 2026-12-15 | Feature001 (GSX-12) | LocaleFormatter (rupees, Hindi dates, days left), Hindi slugs, IST dates | Shipped |
| 2026-12-15 | Feature001 (GSX-56) | Job base class, domain events, closed-by-default routes, translations, API docs | Shipped |
| 2026-12-15 | Feature001 (GSX-13) | Cities and editions: config sync on boot, public cities list, edition resolve by host, X-Edition check | Shipped |
| 2026-12-15 | Feature001 (GSX-14) | Web shell: host → edition proxy, ADMIN_HOST, EDITION_LOCK, design tokens, self-hosted fonts, no-raw-colour lint. Feature001 complete | Shipped |
| 2026-12-15 | Feature002 (GSX-15) | Users, sessions, login with optional TOTP, lockout, refresh rotation with reuse detection, roles, user admin | Shipped |
| 2026-12-15 | Feature002 (GSX-16) | Audit log (append-only, one row per admin mutation, `GET /admin/audit`), city-scoped access (`UserCityRole`, `CITY_FORBIDDEN`, `PUT /admin/users/:id/cities`) | Shipped |
| 2026-12-16 | Feature002 (GSX-17) | Bootstrap admin from `ADMIN_BOOTSTRAP_*` (only when no admin exists, forced password change), `/admin/login` with TOTP step and forced change, admin shell, in-memory access token with single-flight refresh | Shipped |
| 2026-12-16 | Feature003 (GSX-18) | Source model and config sync: shared + per-city `sources.yaml` into `Source` on boot, manual pause survives | Shipped |
| 2026-12-17 | Feature003 (GSX-19) | Polite fetcher and adapter framework: `PoliteHttpClient` (3 s per host, robots.txt, retries, TLS and captcha/login handling), `FetchRun` and `Document`, the `collection.fetch` job with archive step, adapter registry | Shipped |
| 2026-12-17 | Feature003 (GSX-20) | Kanpur parsers: district office notices, tenders, recruitment, past notices (paged crawl), Nagar Nigam tenders, KDA home; generic `HtmlListAdapter` | Shipped |
| 2026-12-17 | Feature003 (GSX-21) | UP state and national parsers: cabinet and CM press, UPSSSC and UPPSC (visible-upto in `listingExtra`), UPBOCW, MSME schemes, RBI RSS, PIB RSS (feed discovery incl. Lucknow); generic `RssAdapter` | Shipped |
| 2026-12-16 | Feature003 (GSX-22) | `pnpm reach`: reachability probe of every adapter URL (status, TLS, time, captcha/login, robots) writing `docs/REACHABILITY.md`; manual sources verified in config | Shipped (report to be generated on the India server) |
| 2026-12-17 | Feature003 (GSX-82) | Collector hardening: SSRF guard on every hop, streamed size cap, atomic run recording, per-item robots refusal, TLS/EPROTO classification | In review |
| 2026-12-17 | Feature003 (GSX-81) | Collection wiring: scheduler enqueues `collection.fetch` from source crons (IST), admin sources and documents endpoints, `/admin/sources` page, Playwright transport for `needsJs` sources | In review |
| 2026-12-16 | Feature004 (GSX-23) | Intake model and render step: `IntakeItem`, `processing.render` job (PDF → page images via mupdf only, images pass through, HTML → screenshot + main text), intake opened for every archived document | Shipped |
| 2026-12-16 | Feature004 (GSX-24) | Triage and extract: `AI_CLIENT` (Anthropic or deterministic mock), `processing.triage` and `processing.extract` jobs, zod-validated model output with 2 retries then `AI_OUTPUT_INVALID`, a draft `Record` with `RecordFieldEvidence` (page + quote per field, fields without them dropped), prompt/model/token logging, rescue service | Shipped |
| 2026-12-17 | Feature004 (GSX-25) | Personal-data detection and stripping: `processing.pii` job after extract (regex for Indian mobiles, Aadhaar-like numbers and house addresses, plus model-read name lists), strips record text, evidence and page text, sets `Document.containsPersonalData` and `Record.hasPersonalDataRisk`, fails closed | In review |
| 2026-12-17 | Feature004 (GSX-26) | Dedupe (same link, or same body + title ≥0.6 + overlapping dates → supporting source, corrigendum updates evidence), attention score, urgency lane and availability from `config/shared/scoring.yaml`, record scope from the source's city; `processing.dedupe`, `processing.score`, `records.availability` jobs | Shipped (no RecordCity migration, no nightly trigger) |
| Feature005 §§3–4: intake routes and morning checklist (GSX-29) | 2026-12-22 | In review |  |
| Feature005 §5: review queue and two-pane review screen (GSX-30) | 2026-12-22 | In review |  |
| Feature004: render-to-triage verification (GSX-87): duplicate-event integration test on real PostgreSQL/pg-boss, wider Chromium request-blocking test | 2026-12-22 | In review | `rel=prefetch` fixed in GSX-89 |
| Feature004: renderer drops every `<link>` so prefetch cannot fetch (GSX-89) | 2026-12-22 | In review | stacked on GSX-87 (PR #51) |

## Quality
| Check | Status |
|---|---|
| Lint | passing |
| Typecheck | passing |
| Format | passing |
| Unit tests | api 1071, web 114 (unit tests block non-local network connections) |
| Integration tests | 56 |
| E2E tests | 1 (web; not in CI) |
| CI | passing (GitHub Actions) |

## Open blockers
- None.

## 2026-12-15 — Rename and multi-city
- Interim name सीधी सूचना (superseded the same day, see below).
- ADR-0009 (multi-city) accepted. City model, per-city config (`config/cities/<slug>/`), shared state/national config (`config/shared/`), city-scoped editors, `/[city]/…` routes, city resolution (cookie → IP suggestion → picker), settings page and "मेरे शहर" dashboard.
- Kanpur is live at launch. Lucknow is included as a `coming_soon` example city.

## 2026-12-15 — Two editions
- System and repo: **GrowthSignalX**. Two editions on one data system (ADR-0010): **जानकार बनो (Jaankar Bano)** (v1, mid-January) and **GrowthSignal X** (v1.5, about 6 weeks later).
- Added: Edition model and config (`config/editions/`), `editionize` pipeline step, per-edition copy, review and publish gate, host-based edition resolution, Feature008 (GrowthSignal X edition).
- Domains to register: jaankarbano.com + growthsignalx.com on Cloudflare; the .in names at GoDaddy (or Cloudflare if it sells .in).

- Site separation documented (ARCHITECTURE §5.1–5.2): per-edition API filter, cache keys, SEO, analytics; admin on the neutral host `ops.xfoundry.co.in`; one deployment to start, `EDITION_LOCK` for a later split.

- Jira space GSX created (Kanban): 8 feature epics + Launch operations epic, 34 stories, 12 tasks; labels v1/v1.5; releases "v1 Jaankar Bano" (15 Jan 2027) and "v1.5 GrowthSignal X" (28 Feb 2027). Implement.md now has optional issue-tracker rules.

- ADR-0011: local development without Docker (Neon Postgres for dev/test, local file storage driver).

## 2026-12-17 — GSX-28 extraction eval harness
- `pnpm eval` (`apps/api/src/scripts/eval.ts`, `modules/processing/eval/`): runs labelled documents through triage + extract, scores per-field accuracy, `lastDate`, key fields, fields without quote, PII recall, tokens, cost and projected monthly cost, writes `EVAL_REPORT.md`.
- **Gap (acceptance criterion stays open):** the 20-document labelled set (≥5 DevLys, ≥3 named lists) is not in the repo and needs real documents, hand labels and an `ANTHROPIC_API_KEY`: owner task. Plan: owner or editor supplies the documents (see `eval/README.md`), then run `pnpm eval` and record the result here.
- PII recall reads "not measured" until the pipeline exposes a personal-data flag (GSX-25 area).
