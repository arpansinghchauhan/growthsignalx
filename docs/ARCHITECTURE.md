# Architecture

Product: GrowthSignalX, one verified-data system publishing two editions, जानकार बनो (Jaankar Bano) and GrowthSignal X (ADR-0010), multi-city, launching in Kanpur (ADR-0009). Vision and rules: `docs/features/Feature001.md`.

## 1. Components

| Component | What it does | Runs as |
|---|---|---|
| **api** (NestJS) | HTTP API for the public site and the admin app; auth; business rules | `apps/api` → `main.ts` |
| **worker** (NestJS standalone) | Consumes jobs: fetch, archive, render, triage, extract, PII, dedupe, score, availability, alerts | `apps/api` → `worker.ts` |
| **scheduler** (NestJS standalone) | Reads source schedules from config and enqueues fetch jobs; nightly maintenance jobs | `apps/api` → `scheduler.ts` |
| **web** (Next.js) | Public site (server-rendered, Hindi-first) and `/admin` internal app | `apps/web` |
| **PostgreSQL** | All data, and the job queue (pg-boss) | managed or container |
| **Object storage** (S3-compatible) | Archived originals, rendered page images, screenshots, uploads | S3 in prod; a local folder in dev (ADR-0011) |
| **Claude API** | Triage and extraction (vision) | external |

All three NestJS processes share one codebase and one Prisma schema. Jobs never run in the HTTP process (ADR-0006).

## 2. Request lifecycle (API)
1. Request → request-context middleware assigns `requestId` and `traceId`.
2. Auth guard: public routes pass; others need a valid session and the declared minimum role.
3. Validation pipe → controller → service (business rules, events) → repository → Prisma.
4. The response interceptor wraps the result in the envelope `{ success, message, data, meta }`; the exception filter maps errors to the same envelope with a stable `code`.
5. Audit interceptor records state-changing admin actions.

## 3. Collection and processing lifecycle (jobs)
```
scheduler ──enqueue──▶ fetch(source) ──▶ archive(document) ──▶ render(pages)
   ──▶ triage ──▶ extract(with evidence) ──▶ pii ──▶ dedupe/merge ──▶ score ──▶ review queue
manual intake (link / upload / press note / tip) ─────────────────▲
editor verifies fields ──▶ publish gate ──▶ published record ──▶ public site
nightly: availability (open / closing soon / closed), health checks
```
Details: Feature003 (collection), Feature004 (processing), Feature005 (review), Feature006 (public site), Feature007 (health).

## 4. Multi-city (ADR-0009)
- **City** is a first-class entity. Sources, areas, editors' permissions and records are scoped to cities; state and national sources are shared.
- **Public URLs** are `/<city>/…`. The city is resolved from a saved cookie, then from an IP-based suggestion, then from the city picker.
- **Config** lives in `config/cities/<slug>/` (per city) and `config/shared/` (state/national, global).

## 5. Editions (ADR-0010)
- **Edition** is a first-class entity (`config/editions/<slug>.yaml`). Facts and evidence are shared; each edition has its own copy (`RecordEditionCopy`), publish state, theme and navigation.
- `apps/web` resolves the edition from the request host; admin is shared.

### 5.1 How the two sites are kept apart
| Layer | Rule |
|---|---|
| Data | Facts and evidence live on `Record` (shared, verified once). Each site's wording lives on `RecordEditionCopy`. A record appears on a site only if that site's copy is `published`. Tips, subscribers, digests and corrections carry `editionId`. |
| API | Every public endpoint requires `X-Edition` (set by `apps/web`, never by the browser) and filters through one helper, `publishedForEdition(editionId, cityId)`. No public query may bypass it (lint rule + test). The publish gate runs per (record, edition). |
| Web | `middleware.ts` maps host → edition. Layouts and components come from `themes/<theme>/`; shared logic from `components/core/`. A page that exists for only one edition returns 404 on the other. |
| Cache | Cache keys and revalidation tags include the edition: `edition:<slug>:city:<slug>:…`. Publishing a copy revalidates only that edition. |
| SEO | Per-domain sitemap, robots.txt and canonical URLs. No links between the two sites. |
| Cookies | Per-domain by browser rules; saved cities and language are separate per site. |
| Analytics | One analytics property per site. |
| Admin | Not on either brand's domain. It is served on a neutral host, `ops.xfoundry.co.in` (config `ADMIN_HOST`). On the public domains `/admin` returns 404. |

### 5.2 Deployment
- **Start:** one deployment of `apps/web` serving `jaankarbano.*`, `growthsignalx.*` and `ADMIN_HOST`; one `apps/api`; one worker; one scheduler.
- **Later, if needed:** deploy the same build twice with `EDITION_LOCK=<slug>`; a locked deployment serves only that edition and rejects other hosts. No code changes.

## 6a. Environments
- **dev:** no Docker. Postgres from `DATABASE_URL` (Neon free tier: default branch for dev, `test` branch for tests), files in a local folder (`STORAGE_DRIVER=local`); the Claude API is mocked unless a key is set (ADR-0011).
- **prod:** a server in India (ADR-0008), docker-compose prod file, managed backups.

## 6. Living conventions

- **Autopilot runs on the flat-rate Claude subscription only** (owner decision, 17 Dec 2026): estimated dollar cost is informational, never a limit; no API key or paid extra usage; usage limits are waited out and resumed automatically; interrupted runs settle from measured time. Details: `docs/AUTOPILOT.md` §0a and §6. Since 21 Dec 2026 there is also no daily time cap: only a per-run hung-process watchdog remains. The runner runs as the `GSX-Autopilot` scheduled task (`scripts/autopilot-service.ps1`).
Implement.md Step 7 updates this section after every feature. It is the project's memory: reference files to copy, patterns, gotchas.

### Issue tracker
- Jira, site `arpansinghchauhan.atlassian.net`, space **GrowthSignalX**, key **GSX** (Kanban: To Do → In Progress → In Review → Done).
- Epics GSX-1 … GSX-8 = Feature001 … Feature008; GSX-9 = Launch operations (non-code). Stories carry a `v1` or `v1.5` label.
- Branches `GSX-<n>-<slug>`; commits start with `GSX-<n>:`. Claude Code moves issues to In Review, never to Done.

### Reference implementations
- Source config sync (`SourcesService.syncFromConfig`) runs on boot in the api and the scheduler; writes use `skipDuplicates` so concurrent boots are safe, and rows record `system:source-sync` as actor.
- Collection scheduling and admin (GSX-81): `CollectionSchedulerModule` (scheduler process only) ticks every 15 s, reads each active source's IST cron (`services/cron.ts`, five fields, no names) and enqueues `collection.fetch` through `FetchJobProducer` (the sending side of `FetchJobDefinition`, so the scheduler and api never load the fetching stack). The job key is `source + IST hour`, so restarts and a second scheduler make no second run; at most 10 missed minutes are made up. `CollectionAdminModule` (api only) holds `/admin/sources` and `/admin/documents`; a source of another city answers 403 through `CityAccess.assertAllowed`. `needsJs` sources load pages through `BrowserTransport` (one Chromium per worker, started on first use) passed to `PoliteHttpClient` as `renderTransport`: same gap, robots.txt, retries and captcha detection. The page is `apps/web/components/admin/sources-table.tsx`.
- Storage with swappable drivers and one contract test for all of them: `apps/api/src/core/storage/`.
- Typed config and the only environment reader: `apps/api/src/core/config/`.
- A non-HTTP process: `apps/api/src/worker.ts` + `worker.module.ts` (booted by `bootstrap.ts`).
- A background job: extend `apps/api/src/core/queue/base-job.ts`; a working example is in `apps/api/test/queue.int-spec.ts`. A domain event: extend `core/events/domain-event.ts`.
- A feature module (controller → service → repository): `apps/api/src/modules/health/`.
- Config files synced into tables: `apps/api/src/modules/cities/` (soft delete) and `editions/` (cached in memory); files are read with `core/config/yaml-config.ts`.
- Source registry: `apps/api/src/modules/collection/` (`source-config.ts` reads shared + city `sources.yaml`, `SourcesService.syncFromConfig` plans create/update/pause). The sync writes config fields only; `status` and counters belong to the running system.
- Collection (worker side): `apps/api/src/modules/collection/fetching.module.ts` wires `PoliteHttpClient` (`http/`: `host-gate.ts`, `robots.ts`, `blocked-detection.ts`, `transport.ts`), `AdapterRegistry` (`adapters/`), `FetchService` + `ArchiveService` and the `collection.fetch` job (`jobs/fetch.job.ts`). A new adapter implements `Adapter` (`adapters/adapter.ts`), is listed in the `ADAPTERS` provider of `FetchingModule`, and its key is the key of its `Source`. Test it with `tests/collection-fakes.ts` (`harness()`, `ScriptedAdapter`) and `http/tests/fakes.ts` (`FakeTransport`, `FakeClock`, `tlsError`); the real-database run is `test/fetch.int-spec.ts`.
- Admin web auth: `apps/web/components/admin/auth-provider.tsx` (access token in memory only, one refresh at a time because the API treats a reused refresh token as theft) and `lib/admin-api.ts`. The admin pages call `/api/v1` on their own origin; `next.config.ts` rewrites it to the API on `ADMIN_HOST` only. Admin e2e tests stub the API with `page.route` and run on `127.0.0.1:3100`, which `playwright.config.ts` sets as `ADMIN_HOST` (`allowedDevOrigins` lets `next dev` serve it).
- Bootstrap admin: `modules/identity/services/bootstrap-admin.service.ts` runs on API boot, never throws, never logs the password.
- Soft delete and pagination: `apps/api/src/core/database/base.repository.ts`.
- Money, Hindi dates and days left: `apps/api/src/core/i18n/locale-formatter.ts` (words in `hi.json` beside it). Hindi slugs: `apps/api/src/shared/utils/slug.ts`. IST calendar dates: `shared/utils/dates.ts`. Do not reimplement these.
- HTTP tests on a real module graph with only the clients stubbed: `apps/api/src/modules/health/tests/health.spec.ts`.
- Tests that boot the built processes against the test database: `apps/api/test/entrypoints.int-spec.ts`.
- Host → edition, `ADMIN_HOST`, `EDITION_LOCK`: `apps/web/proxy.ts` (thin) over `lib/edition-routing.ts` (pure rules), `lib/edition-resolver.ts` (API lookup with a 60 s cache) and `lib/config.ts` (the web app's only environment reader). Tests: `tests/edition-routing.test.ts`, `tests/proxy.test.ts`.
- Design tokens: `apps/web/styles/tokens.css` (the only file with raw colours), `tailwind.config.ts` maps Tailwind names to the variables, `styles/fonts.css` declares the self-hosted fonts in `public/fonts/`.
- Public component library (GSX-34): import from `apps/web/themes/jaankar` (re-exports `components/ui/` badges and states, `components/public/` cards, source box, evidence viewer, lists, share bar, filters, notices). Components take plain data with dates and amounts already formatted (the API's `LocaleFormatter` owns that) and read every string from `ui` in `lib/ui-text.ts` (`i18n/hi.json` and `en.json` under `ui`, kept in step by `tests/components.test.tsx`, which also fails on Devanagari literals in component sources). Every list-like component has a skeleton, empty and error state (`StateFrame`). A second theme (Feature008) exports the same names from `themes/<name>`.

- Auth: guard, `@Roles`, `@CurrentUser`, JWT, TOTP and the sealed-secret box are in `apps/api/src/core/auth/`; accounts, sessions and the `/auth` and `/admin/users` routes in `apps/api/src/modules/identity/` (fakes for HTTP tests: `tests/fakes.ts`, flow tests: `tests/auth.http.spec.ts`, real-database test: `test/identity.int-spec.ts`).

- Forced password change (GSX-80): the access token carries `mcp: true` while `mustChangePassword` is set; `AuthGuard` then answers 403 `PASSWORD_CHANGE_REQUIRED` on every route except those marked `@AllowPasswordChange()` (`/auth/me`, `/auth/password`, `/auth/logout`). The old token stays flagged until it expires, so the web client refreshes after a successful change (`auth-provider.tsx`). A fake-repository user defaults to `mustChangePassword: true`: tests that need a normal user clear it after `create`.
- Audit and city scope: `apps/api/src/modules/audit/` (append-only `AuditLog`, `AuditService.capture()` / `record()`, global `AuditInterceptor`, `@Audited`) and `core/auth/city-scope.ts` (`@CityScoped`, `CityScopeGuard`, the `CityAccess` port that `identity/services/city-access.service.ts` implements). Tests: `identity/tests/audit-and-city.http.spec.ts`, `test/audit.int-spec.ts`.
- City scope hardening (GSX-78): `@CityScoped(src, key, { required: true })` fails closed for non-admins when no city is named; `CityAccessService` takes role and active flag from the database, not the token; `UserCityRoleRepository.replaceForUser` returns the previous city ids from inside its transaction. Audit failures log `audit.write_failed` (alert).
- HTML source adapters: `apps/api/src/modules/collection/adapters/html-list.adapter.ts` takes a pure parser `(html, pageUrl) => ListedItem[]`; copy `kmc-tenders.parser.ts` for a new page layout, add a fixture under `adapters/tests/fixtures/<key>/` (include an empty case) and register it in `kanpur-adapters.ts` (city sources) or `up-national-adapters.ts` (state and national sources). RSS/Atom sources use `RssAdapter` (`rss.adapter.ts`, `rss.parser.ts`): the source `url` plus every `extraUrls` entry are feeds; `pibAdapter` first reads an index page for its feed links. `html-utils.ts` has the shared cheerio, date and URL helpers. A parser never fetches. `HtmlListAdapter` takes `allowedHosts` (the Kanpur adapters set it): only `https` links on those hosts or their subdomains are kept, and `isCollectableLink` always drops `localhost` and private, loopback or link-local IP literals; a new city adapter lists the hosts its documents live on (include the file CDN). The district parser needs a document link in the File cell and uses the default column order only for rows with exactly five cells; `findDate` reads whole month names only.
- Manual intake and checklist (GSX-29): `apps/api/src/modules/intake/` (api process). Uploaded and pasted content goes through `DocumentStoreService`, which emits no `collection.document.archived`: the caller creates the IntakeItem and queues `processing.render` through `RenderJobProducer`. A pasted page is fetched in the worker by `intake.snapshot` (`SnapshotJob`, registered in `FetchingModule` to reuse the polite client). An item may have no document until then, so the render sweeper skips it. File types are told from the bytes (`file-type.ts`). Upload `originUrl` is `urn:gsx:<sourceKey>:sha256:<hash>`, and a screenshot or page copy carries a `#gsx-…` fragment so the collector still processes the link; neither is a plain web address: public pages must not link it. A large multipart admin route is left out of the `proxy.ts` matcher; never raise `proxyClientMaxBodySize`. `checklist.yaml` is synced on API boot.
- Review queue and screen (GSX-30): `apps/api/src/modules/review/`. Every write takes or refreshes the soft lock with one conditional UPDATE inside the same transaction (`claim` in `review.repository.ts`); copy it for approve, publish and reject. A content edit increments `Record.version` and nulls `piiChecked*` in that transaction (the recheck sweeper re-certifies); verifying does not. A record's cities are its `RecordCity` rows, else its sources' cities (nothing writes `RecordCity` yet); `up_state`/`national` are open to every editor. Edits and verifies carry the screen's `revision` (`Record.updatedAt`), checked in the same UPDATE as the lock (`RECORD_CHANGED`). Dedupe neither folds away nor merges into a record with a live lock or editor work (`underReview`, `notUnderReview`). Audit values pass through a personal-data check because `AuditLog` is append-only. Web: `components/admin/review-queue.tsx`, `review-screen.tsx`.

### Patterns
- Handlers return plain data; `ApiCoreModule` adds the envelope. Failures throw `AppException(code, message, status, details)`. A new code goes into API_SPEC.
- Routes are closed by default: add `@Public()` (`core/auth`) to open one. Document each with `@ApiOperation` and `@ApiEnvelope(Dto)`; DTO fields need `@ApiProperty`.
- Jobs: `QueueService.enqueue(job, data)` from any process, `QueueService.consume(job)` in a worker module's `onApplicationBootstrap`. Inject `QueueService`; never register `QueueModule` again (it is global). An attempt over 15 minutes is failed and retried while it may still be running (GSX follow-up before long jobs). Data holds ids, never documents or personal data, and error messages from `handle` are logged and stored, so keep personal data out of them.
- Events are published with `EventEmitter2.emit(event.name, event)` and do not cross processes: an API event never reaches a worker listener. Use a job for that.
- Server-side texts come from `TranslationService.t(key, { lang, params })`; add the key to `core/i18n/hi.json` and `en.json`.
- HTTP tests call `configureApp(app)` so prefix, request context and access log match `main.ts`.
- Log with Nest's `Logger`; `JsonLogger` adds requestId, traceId, userId and jobName. Pass an object to add fields. Jobs wrap their work in `RequestContextService.run({ jobName }, …)`.
- A file under `config/` is read with `readYamlConfig(path, Dto)` (unknown keys fail), all files before any write. Sync writes only what differs (`shared/utils/config-sync.ts`), so restarts change nothing.
- Any route under `/public/` needs `X-Edition` automatically (`EditionGuard`, registered by `EditionsModule`); `@SkipEdition()` is for routes used before the edition is known. City rows come from `CitiesService`.
- Web styling: use Tailwind classes (`bg-surface`, `text-ink-2`, `rounded-card`, `font-head`) or `var(--token)`. A raw hex or `rgb()` anywhere else fails `pnpm lint` (TS/TSX) and `tests/no-raw-colours.test.ts` (CSS too). New colours are added to `tokens.css` and `tailwind.config.ts`.
- The web app never trusts a browser `X-Edition`: `proxy.ts` deletes it and sets its own from the `Host` header. Read `process.env` only in `apps/web/lib/config.ts` (lint rule).
- A repository extends `BaseRepository` with its Prisma delegate; extra finders must keep `deletedAt: null`.
- Core modules build their service in a `useFactory` from `APP_CONFIG`; the service itself is a plain class that takes its dependency in the constructor, so unit tests pass a fake.
- Anything that writes to a test database takes its URL from `assertSafeTestDatabase`.
- Node 22 has no `crypto.argon2`, so passwords use `@node-rs/argon2` (prebuilt binary, no install script).
- Dev runs compiled output (`tsc --watch` + `node --watch`): NestJS needs decorator metadata, which esbuild-based runners do not emit.

- Auth: `AuthGuard` (core) asks an optional `TOKEN_VERIFIER` provider; `IdentityModule` is `@Global` and provides it. A test module that wants signed-in callers imports `IdentityModule` or supplies a global module that provides `TOKEN_VERIFIER`. Without one every non-public route is 401.
- A route needs `@Roles('editor')` (or `'admin'`) to raise the minimum; the default is viewer. The guard puts the user on `request.user` (read it with `@CurrentUser()`) and the id into the request context, so logs and events carry it.
- Access tokens are stateless: a role change, deactivation or logout takes effect on refresh, so for up to 15 minutes an old access token still works. Anything that must be immediate has to check the user row.
- The refresh token is `<sessionId>.<secret>`; rotation is one conditional UPDATE on the old hash, so two requests with one token cannot both win, and a live session presented with a stale token is revoked (reuse).
- `SESSION_SECRET` (32+ characters) is required in production; elsewhere an unset one is random per process. TOTP seeds are sealed with a key derived from it, so changing it locks out every TOTP user.
- Tests that need time to pass fake only `Date` (`jest.useFakeTimers({ now, doNotFake: [...] })`, see `auth.http.spec.ts`); faking timers wholesale hangs supertest.

- Every successful POST/PATCH/PUT/DELETE under `/admin/*` is audited by the interceptor, so a new admin route needs only `@Audited('<module>.<entity>.<verb>', '<Entity>')`; in the service call `audit.capture({ entityType, entityId, before, after })` with DTOs (never raw rows). A failed request leaves no row; a failed audit write is logged and does not fail the request. Never put a password, hash or token into a snapshot: keys that look like credentials are redacted, but pass DTOs anyway.
- A route that takes a city adds `@CityScoped('params' | 'query' | 'body', 'cityId')` (the value is a city id); a list endpoint limits itself with `CityAccess.visibleCityIds(user)` (`null` = admin, no limit) and keeps state/national rows (`cityId` null). Inject the port with `@Inject(CITY_ACCESS)`.
- `AuditLog` rejects UPDATE and DELETE in the database (trigger), so tests cannot clean it up: filter by fresh ids, and only TRUNCATE resets it.
- In tests that boot `IdentityModule` with a stubbed database, also override `UserCityRoleRepository`, `AuditLogRepository` and `CitiesService` (its boot sync reads `config/cities`): see `identity/tests/fakes.ts`.

- Collector hardening (GSX-82): `fetchTransport` (`http/transport.ts`) is on `node:http(s)`, streams the body and aborts at `maxBytes` (also after decompression), and checks every resolved address in the socket `lookup` (`http/address-guard.ts`: loopback, private, link-local, multicast and reserved ranges refused; one bad answer among good ones refuses the lot), so each redirect hop is checked and DNS rebinding has no gap. Tests reach local servers only through `createFetchTransport({ allowPrivateAddresses: true })`. The polite client refuses an https-to-http redirect. EPROTO and `ERR_SSL_*` handshake errors are ordinary `network` errors (retried); only certificate verdicts are `tls` (never retried). A robots.txt refusal (`FetchError.robotsRefused`) skips that one item and does not stop the run or mark the source unavailable. `SourceRepository.recordRun(outcome, run)` writes the FetchRun and the counters in one transaction and decides `unavailable` from the failure count the database returns. The per-host gap is per process: run one fetch worker (see `host-gate.ts`). `BrowserTransport` (needsJs) does not apply the address guard.
- Reachability (`pnpm reach`): `modules/collection/reach/reach.ts` (`ReachabilityProbe`, needs no database) probes each adapter source's URLs and `report.ts` renders `docs/REACHABILITY.md`; the CLI is `src/scripts/reach.ts` (built to `dist/scripts/`). It needs `BRAND_NAME` and `BOT_CONTACT_URL` set (no placeholder identity on real sites) and is run by hand from the India server, never in CI. Scripts that are not a Nest process live in `src/scripts/`.
- Adapters never open a connection: they call `context.http.get(url)` (the polite client, which handles gap, robots.txt, retries, TLS and captcha/login). Throwing a `FetchError` from an adapter sets the run's `errorKind`; any other error is recorded as `parse`. `ListedItem.url` is the item's identity: a URL with a Document is not fetched again unless the adapter sets `refetch: true` (pages whose content changes), in which case it is fetched each run and archived only when its sha256 differs.
- `FetchRun` and `Document` have no soft delete: FetchRun is append-only (a trigger refuses UPDATE/DELETE, so tests leave rows behind; use a fixed probe source key), Document is written only through `DocumentRepository.createIfNew` (`createMany skipDuplicates`, so a race cannot make a duplicate).
- A fetch run records collection problems and does not throw; only our own database or storage errors fail the job (pg-boss then retries it). `FetchRun.jobId` is the pg-boss job id (the request id of the job context).
- `BRAND_NAME` and `BOT_CONTACT_URL` (`config.collection`) make the User-Agent `<BRAND_NAME>-bot/1.0 (+<BOT_CONTACT_URL>)`. Production refuses to start without them; dev and tests get a placeholder identity.
- Processing (worker side): `apps/api/src/modules/processing/`. `ProcessingModule` (imported by `WorkerModule`) listens for `collection.document.archived` (`DocumentArchivedListener`), opens one `IntakeItem` per document (`IntakeService`) and queues `processing.render` (key `<intakeItemId>:render`). `RenderService` turns the original into page images: PDF through `PdfRenderer` (mupdf; the interface has no text method on purpose, ADR-0005), images pass through, HTML through `HtmlRenderer` (Playwright on the archived bytes with scripts off and every request aborted, plus `extractMainText`). Both renderers are DI tokens (`PDF_RENDERER`, `HTML_RENDERER`): unit tests pass fakes (`processing/tests/fakes.ts`, `renderHarness()`), `test/render.int-spec.ts` runs the real ones in a child process. A later step is a new job in `ProcessingModule` that starts from the `processing.document.rendered` event.
- Render hardening (GSX-85): `extractMainText` unwraps `<form>` (ASP.NET wraps the whole page in one) and drops only controls; header/footer are removed only when the page has no main/article. An empty stored text counts as not rendered. `application/octet-stream` files are rendered as PDF when they start with `%PDF-` or the address ends `.pdf`. `MupdfPdfRenderer` scales a page down to `maxPixels` (25 M, `fitScale`) and stops between pages after `maxMillis` (120 s); mupdf itself still runs on the worker event loop. `withBase` inserts `<base>` inside `<head>` (a prefix before the doctype means quirks mode). `RENDER_MAX_PAGES` is 1-30. `IntakeSweeperService` (every 10 min, in `ProcessingModule`) re-enqueues items left `new` for 15 min; the render job key keeps it idempotent. `html-renderer.chromium.spec.ts` runs only with `RUN_CHROMIUM_TESTS=1`. `DocumentRenderedEvent` can fire twice on a retry: later steps must be idempotent.
- Page images live at `pages/<documentId>/<nnn>.png` (`pageImageKey`, 1-based); `Document.pageImageKeys` lists them. A file that cannot be rendered (corrupt, password-protected, unsupported type) sets the item `failed` with a reason and is not retried; a storage or database error is thrown so pg-boss retries.
- AI steps (GSX-24): the model sits behind `AI_CLIENT` (`processing/ai/ai-client.ts`); `ProcessingModule` builds `AnthropicAiClient` when `ANTHROPIC_API_KEY` is set and `MockAiClient` otherwise (tests pass a scripted `MockAiClient(responder)`, see `processing/tests/ai-harness.ts`). `AiCallService.run(request, zodSchema)` is the only place that parses model output: 3 attempts, the retry prompt carries the validation problem, then `AiOutputInvalidError` (`AI_OUTPUT_INVALID`); a transport error is thrown so pg-boss retries the job. Prompts are `apps/api/prompts/<name>_v<n>.md` (`prompt-loader.ts`; changing a prompt means a new file and version, never an edit of a used one). Allowed fields per content type and their value kinds: `processing/ai/content-types.ts` (`FIELDS_BY_TYPE`); `cleanFields` in `schemas.ts` is the single filter that enforces ADR-0007. A new content type or field goes in those two files and the prompt.
- Personal data (GSX-25): `processing.record.drafted` → `RecordDraftedListener` → `processing.pii` (`PiiService`). Detection and stripping are the pure functions in `processing/pii/personal-data.ts` (`findPersonalData`, `redactText`, `jsonHasPersonalData`); the model (`pii_v1.md`, task `pii`, `MODEL_TRIAGE`) only reads the page images and lists the values it sees, and those values are stripped by exact match on top of the regexes. Stripping covers every Record text column, evidence quotes and the intake `rawText`; an evidence row whose *value* is personal is deleted, not masked. Rules to keep: nothing is written unless the stripped output re-scans clean (a retry beats a leak); flags only go up (`markContainsPersonalData`, `hasPersonalDataRisk` ORed); when the model answer is invalid after retries the step fails closed (flags set, regex stripping only); no log line or event carries a matched value. Any new step that writes record text must run after `processing.pii` or call `redactText` itself; Feature005's publish gate must refuse a record whose pii step has not run (`PiiCheckedEvent`).
- Pipeline chain: render → (`processing.document.rendered`) → `DocumentRenderedListener` → `processing.triage` → `processing.extract` → `RecordDraftedEvent`. A later step starts from `processing.record.drafted`. A triaged-out item waits for `RescueService.rescue(id, label)`.
- Dedupe, score, availability (GSX-26): `RecordDraftedListener` → `processing.pii` → (on `processing.pii.checked`) `processing.dedupe` (`DedupeService`; rules in `processing/dedupe/matching.ts`, trigram similarity is computed in code, no `pg_trgm`) → `processing.score` (`ScoreService`; formulas in `processing/scoring/score.ts`, weights from `config/shared/scoring.yaml` via `loadScoringConfig`). A duplicate is soft-deleted, its sources become `supporting` sources of the surviving record and its intake items point at it; later steps must use the id the dedupe job passes on, not the drafted id. Record scope comes from `resolveScope(source.cityId, localRelevance)`: a shared source never makes a city record. `ScoreService.refreshAll` is the nightly pass (`records.availability`); it refreshes AVAILABILITY only (no certificate needed, never scores or emits); nothing schedules it yet. Privacy gates: dedupe and score refuse a record without a complete personal-data check at its current version; merges and score writes are compare-and-set; `PiiRecheckSweeperService` recovers an uncertified record with bounded, per-version attempt markers (`pii/pii-marker.ts`); a published or ever-published record is never rewritten by the check (it fails closed for the editor flow, GSX-31).
- Eval (GSX-28): `pnpm eval` runs `scripts/eval.ts` over `modules/processing/eval/` (pure scoring in `eval-score.ts`, report in `eval-report.ts`, the runner takes any `AiClient`). The labelled set lives in `eval/` (see its README). A mock run is marked as such, and a target that cannot be measured is never reported as met.

### Autopilot tooling (scripts/, no runtime dependencies beyond node)
- **Usage analyzer:** `node scripts/usage/analyze.mjs [--md docs/reports/USAGE.md]` reads Claude Code session transcripts, dedupes streaming records by message id, and writes per-session detail to `~/.gsx-autopilot/telemetry/` (local only). Only the aggregate `docs/reports/USAGE.md` is committed. Token counts are measured; cost and quota are not.
- **Slice reports:** `docs/reports/<Feature>/GSX-<n>.md` from `_TEMPLATE.md`; `node scripts/reports/build-index.mjs` regenerates `INDEX.md` and `SUMMARY.md`.
- **Review evidence:** `node scripts/review/evidence.mjs <pr> [--since <sha>] [--ci-only]` builds the file reviewers read (inventory, interfaces, importers, CI, diff without lockfiles) under `~/.gsx-autopilot/review/`.
- **Runner:** `scripts/autopilot.ps1` (Windows PowerShell 5.1) validates CLI flags, passes `--session-id`, resumes the same session after a usage limit, and classifies each run through `scripts/autopilot/classify.mjs`. Settings: `scripts/autopilot.config.json`. Tests: `pnpm test` (script tests run first; the runner tests need Windows).
- **Authorization and gate:** the owner writes `~/.gsx-autopilot/AUTHORIZATION.json` (eligible tickets, maxTickets, expiry, excluded actions, deploymentEffect none). `scripts/autopilot/gate.mjs` enforces it (start, open-prs, merge); the runner counts a ticket only after `reconcile.mjs` confirms the claim against Jira and GitHub. The review record is a PR comment (`scripts/review/record.mjs`); the merge is pinned with `--match-head-commit`. Protected paths: `scripts/autopilot/policy.mjs` and `.github/CODEOWNERS`.
- **Gotcha:** the runner never clears an existing `STOP` file; pass `-ClearStop` deliberately.

### Local setup (Neon)
- Neon project `growthsignalx` (`dry-credit-69397119`). Dev = default branch, tests = branch `test`. Details and new-machine steps: ADR-0011.

### Gotchas
- A `notes` value saved from `/admin/sources` is overwritten by the next config sync when `sources.yaml` carries different notes (including none); the sync owns every config field. A separate admin-notes column would need a migration.
- Only `active` sources are scheduled. A source set `unavailable` (3 failures, `tls` or `blocked`) stops being fetched on schedule; an editor's manual run works, except after a TLS failure, where an admin must resume it first (`SOURCE_UNAVAILABLE_TLS`).
- The HTML screenshot needs Playwright's Chromium (`pnpm exec playwright install chromium` on the worker host and in the deploy image). CI does not install it, so `test/render.int-spec.ts` checks the HTML path only where the browser exists.
- Event listeners do not cross processes: the intake listener works because the fetch job and `ProcessingModule` both run in the worker. If a sweeper is ever needed for documents whose event was lost, it belongs to a later story.
- The `collection.fetch` job runs one source for up to 15 minutes (pg-boss limit); a run archives at most 150 new items (`MAX_NEW_ITEMS_PER_RUN`) and the next run continues, because the 3 s per-host gap makes a long list slow.
- PIB "All Ministries" (`pib_rss`) carries far more items a day than the 150-item cap: each new item is its own request at the 3 s per-host gap (about 7.5 minutes for a full 150), so a busy day is cleared over several runs, not one. The cap and the gap stay; the source is not split to get round them (GSX-84).
- A source whose feed index page names no feed link fails with a `parse` error instead of listing nothing; a notice page that puts several notices in one element gives each link only its own text and no "Visible upto" date (GSX-84). Both still need a look at the live markup after `pnpm reach` (GSX-22).
- The gap is counted from the end of one request to the start of the next on the same host (`host.port`), robots.txt and redirect hops included. The gate lives in one `PoliteHttpClient` per process, so two workers would not share it: run one worker per host list.
- In a sources.yaml flow-style row (`{ key: x, name: ... }`) a name with a comma or brackets must be quoted, or YAML splits it.
- A source key that leaves the config is paused and stays paused if it returns: the row does not record who paused it, so an admin resumes it.
- A deadline is a calendar date (`YYYY-MM-DD`), and "today" is the date in IST (`istDate`), never the server's UTC date.
- The API syncs cities and editions on boot and will not start without the database or with a bad config file. The worker and scheduler do not sync: a job that needs cities depends on the API having booted once.
- `slugify` output ends up in public URLs: store the slug when the record is created and never recompute it, so a later spelling-rule change cannot break a link.
- The Prisma client is generated into `core/database/generated` (git-ignored) by `build`, `typecheck` and `test`. `importFileExtension = ""` keeps it loadable by Jest.
- Jest cannot run a real Prisma query (the engine is loaded with a dynamic import): unit tests stub the client, `test:integration` covers the database.
- Only errors marked `expose` keep their 4xx status in the filter, so an upstream SDK's 401 becomes our 500.
- Local `signedUrl` returns a link to the dev file route (`core/storage/local-files.controller.ts`), signed with a key kept in `<storage dir>.key`. A binary response (`StreamableFile`) must not be wrapped in the response envelope.
- pg-boss and mupdf are ES modules: load them with `await import()` (ADR-0012).
- Jest cannot load pg-boss either: test real queue behaviour from a child process, as `test/queue.int-spec.ts` does.
- A job queue uses pg-boss's `exclusive` policy. The policy is fixed when the queue is created; retry settings are updated on every start.
- `process.loadEnvFile` does not reach Jest's `process.env`; `readEnv` parses `.env` itself.
- `pnpm test -- --coverage` goes through `scripts/test.mjs`, which drops the literal `--`.
- pnpm holds back releases younger than 3 days (`minimumReleaseAge`). Pin an older release; do not add exclusions.
- Next 16 writes agent instruction files during `next dev`; turned off in `apps/web/next.config.ts`. Next 16 calls the `middleware.ts` convention `proxy.ts` (`export function proxy`).
- The web app does not read the root `.env`: set `EDITION_OVERRIDE`, `EDITION_LOCK`, `ADMIN_HOST` and `API_BASE_URL` in the shell or `apps/web/.env.local`. `EDITION_OVERRIDE` is ignored when `NODE_ENV=production` (so `next start` cannot use it; use `next dev`).
- Fonts come from `@fontsource` files copied into `apps/web/public/fonts` (SIL OFL, licences beside them); the packages are not dependencies. To change a weight, copy the woff2 and edit `styles/fonts.css`.
- Many UP government PDFs use the legacy DevLys010 Hindi font; embedded text is garbage. Always read via page images (ADR-0005).
- UPSSSC/UPPSC notices disappear after their "visible upto" date; their fetch must run daily.
- Some official sites fail TLS (pensions, KESCO on 14 Dec 2026); treat them as unavailable, never disable verification (ADR-0004).
- Never log the text of a model-output problem or an extracted value: they can quote private people. Log field names and reason codes only (`extract.service.ts`). Prettier must not run on `apps/api/prompts/` (it flattens the JSON example); `*.md` is already ignored, so do not pass the folder explicitly.
- `temperature` is not accepted by `@anthropic-ai/sdk` 1.20 `messages.create`; do not add it.
- A rule Prisma cannot express (partial or expression unique index, append-only trigger, CHECK) is hand-written at the end of the migration, after the generated DDL. `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma` (run after `migrate deploy` on a scratch database) ignores it, so an empty diff proves the schema and the SQL agree without proving the rule: `test/schema-constraints.int-spec.ts` does. `HealthAlert`'s two unresolved-alert indexes are the example; a unique-violation there means "raise `occurrences`", not an error. A nullable column in a unique rule needs one partial index per case (`IS NULL` / `IS NOT NULL`), not a sentinel value such as the nil uuid, which a real row may use.
- `ChecklistTick` rejects UPDATE, DELETE and TRUNCATE (also through `TRUNCATE "ChecklistItem" CASCADE`). A test that needs it runs in one transaction with a savepoint per statement and rolls back (`test/schema-constraints.int-spec.ts`); it never cleans up by delete or TRUNCATE.
- A checklist or monitoring date is a calendar day in IST: `ChecklistTick.date` is a Postgres `date`, so write `istDate(now)`, not `now.toISOString().slice(0, 10)` (UTC differs between 18:30 and 24:00 IST).
- To run the database tests without Neon, start a throwaway Postgres 18 (`initdb` with a temp dir, `pg_ctl -o "-p <port>"`), create `gsx_dev` and `gsx_test`, and set `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `TEST_DATABASE_URL` in the shell (real environment variables win over `.env`). On Windows start `pg_ctl` with its output not piped, or the shell waits for the server to exit.
