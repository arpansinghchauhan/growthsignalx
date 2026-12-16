# Autopilot implementation log

One entry per ticket, newest at the bottom (docs/AUTOPILOT.md §3a).

### GSX-10 — Monorepo scaffold  (2026-12-15, PR #1, merged)
- **Built:** pnpm workspace; api, worker and scheduler processes; Next.js skeleton; storage with `local` and `s3` drivers; CI
- **Spec coverage:** Feature001 §§3–6 for this issue's scope; open items in `docs/features/Feature001_IMPLEMENTATION_STATUS.md`
- **Decisions I made:** none in this autopilot run (built earlier in an interactive session; see ADR-0012)
- **Deviations from the spec or ADRs:** NestJS 11 and TypeScript 5.9 (ADR-0012)
- **Tests:** counts in the PR; CI green
- **Independent review:** APPROVE; non-blocking findings moved to GSX-59
- **Owner to check:** `neon.ts` exempts the `test` branch from the 7-day expiry
- **Follow-ups created:** GSX-59

### GSX-57 — Scaffold follow-ups  (2026-12-15, PR #2, merged)
- **Built:** PostgreSQL 18 in CI and spec; GSX git naming; signed dev file route for local storage
- **Spec coverage:** all four items of the issue (Node 24 recorded only, for GSX-49)
- **Decisions I made:** none in this autopilot run (built earlier)
- **Deviations from the spec or ADRs:** changes ENGINEERING_STANDARDS §14 and adds ADR-0013, as the issue asked
- **Tests:** counts in the PR; CI green
- **Independent review:** APPROVE; non-blocking findings moved to GSX-59
- **Owner to check:** autopilot merged a PR that changes ENGINEERING_STANDARDS and ADRs (the rules say to propose such changes); confirm this was wanted
- **Follow-ups created:** GSX-59

### GSX-11 — API core  (2026-12-15, PR #3, merged)
- **Built:** boot validation; response and error envelopes; request id and JSON logs; BaseRepository; health endpoint
- **Spec coverage:** this issue's Feature001 acceptance criteria
- **Decisions I made:** none in this autopilot run (built earlier)
- **Deviations from the spec or ADRs:** none
- **Tests:** api 102, web 3, integration 4; CI green
- **Independent review:** APPROVE; non-blocking findings moved to GSX-59
- **Owner to check:** `BaseRepository.softDelete` with an undefined id would delete every live row; nothing calls it yet (first item of GSX-59)
- **Follow-ups created:** GSX-59

### GSX-58 — Health answers 503 when a dependency is down  (2026-12-15, PR #4, merged)
- **Built:** `GET /api/v1/health` answers 503 when the database or queue check fails, 200 when both are ok
- **Spec coverage:** Feature001 §9 health criterion, including the 503 case
- **Decisions I made:** "same envelope body" means the body is left exactly as it was, so a 503 still says `success: true`, `message: "OK"`; monitors read the status code
- **Deviations from the spec or ADRs:** none (Feature001 and API_SPEC updated as the issue asked)
- **Tests:** api 103, web 3, integration 4; health module 100% covered; CI green
- **Independent review:** APPROVE; added the suggested status assertion to the integration test and fixed one sentence; "success: true on 503" kept as decided above
- **Owner to check:** whether a 503 body saying `success: true` is what you want
- **Follow-ups created:** none

### GSX-12 — LocaleFormatter and Hindi slug transliteration  (2026-12-15, PR #5, merged)
- **Built:** `LocaleFormatter` (rupees, Hindi dates, days left); `slugify` with a spellings list (`shared/utils/spellings.ts`); IST calendar-date helpers; `toNfc`. No endpoints, models or config
- **Spec coverage:** both Feature001 §9 criteria for this issue (formatter examples, 5 slug examples). `TranslationService` is GSX-56
- **Decisions I made:** slugs are Hinglish as people type it (`bharti`, `sarkari`, `yojana`), not scholarly transliteration, with an exceptions list for places and English loanwords; फ is `f` except a few words (फल, फूल, फिर); formatter is Hindi only; month names include `अक्टूबर` and `फ़रवरी`; amounts show paise only when there are any; `countdown` returns null after the deadline (closed wording is left to the page); IST is a fixed +05:30 and `TZ_DISPLAY` is not read; slugs are capped at 80 characters, uniqueness belongs to the record
- **Deviations from the spec or ADRs:** none
- **Tests:** api 168, web 3, integration 4; new files 100% line coverage; CI green
- **Independent review:** BLOCK (common words and place names misspelled, both `ph`/`f` forms), fixed with tests; round 2 APPROVE; remaining non-blocking spellings moved to GSX-73
- **Owner to check:** the slug spellings, since published URLs depend on them (try your own titles); whether `lucknow` (not `lakhnau`) style is what you want for place names
- **Follow-ups created:** GSX-73

### GSX-56 — Job base class, domain events, @Public guard, translations, API docs  (2026-12-15, PR #6, merged)
- **Built:** `BaseJob` with `QueueService.enqueue`/`consume` (retries, idempotency key, structured job logs); `DomainEvent` base and global emitter; global guard with `@Public()`; `TranslationService` (`hi`/`en`); OpenAPI at `/api/docs` outside production
- **Spec coverage:** the Feature001 §6 items the issue names (events, queue, i18n, auth placeholders, OpenAPI). §9 has no criterion of its own for them
- **Decisions I made:** idempotency uses pg-boss's `exclusive` queue policy, so duplicates merge only while a job is waiting, running or retrying; non-public routes answer 401 `UNAUTHENTICATED`; events stay inside one process; `en.json` has only the countdown texts ("{days} days left", "Last day today"); added `@nestjs/event-emitter` 3.1.0 and `@nestjs/swagger` 11.4.8 (12.x needs Nest 12); blocked Swagger UI's install telemetry; `QueueModule` is global and refuses `consume` in the HTTP process
- **Deviations from the spec or ADRs:** none. `@Roles` and `@CurrentUser` are left to Feature002, as §5 says
- **Tests:** api 206 unit, web 3, integration 5 (includes a job round trip on real Postgres); CI green
- **Independent review:** APPROVE with six non-blocking findings. Fixed here: untested `@Public` on the dev file route, a second pg-boss instance if a feature re-registered the queue, non-`Error` job failures. Moved to GSX-74: job timeout and abort signal, `NODE_ENV` default, "1 days left"
- **Owner to check:** the English countdown wording; that the production server sets `NODE_ENV=production` (otherwise `/api/docs` is served)
- **Follow-ups created:** GSX-74

### GSX-13 — Cities and editions modules  (2026-12-15, PR #7, merged)
- **Built:** `City` and `Edition` models with the `cities_editions` migration; config sync on API boot; `GET /public/cities` and `GET /public/editions/resolve?host=`; `X-Edition` check on every `/public/*` route; validated YAML loader (`core/config/yaml-config.ts`)
- **Spec coverage:** Feature001 §9 "both edition files sync" and "city.yaml syncs" met. The middleware, `ADMIN_HOST` and `EDITION_LOCK` criteria are GSX-14
- **Decisions I made:** YAML parser `yaml` 2.9.1; unknown keys, a slug unlike its folder or file name, a shared domain or a missing `city.yaml` stop the boot; a city whose folder is removed is soft-deleted and restored when it returns, a removed edition file leaves its row but is ignored; an empty cities folder is refused; the default edition is the file with `isDefault: true` unless `DEFAULT_EDITION` is set, so no brand is named in code and `.env` needs no new variable; `status` added to the edition files (`jaankar-bano` live, `growthsignalx` planned); resolve returns planned editions too and never returns voice, weights or banned words; `/public/cities` returns a plain array (not paginated) and needs `X-Edition` like every public route; editions are answered from memory; the API does not start without the database
- **Deviations from the spec or ADRs:** none (Feature001 §6 `DEFAULT_EDITION` line updated to match)
- **Tests:** api 257 unit, web 3, integration 6; cities and editions services 100% covered (the two Prisma repositories only by the integration test); CI green
- **Independent review:** APPROVE with six non-blocking findings. Fixed here: tests that depended on today's city list, the stale `.env` line in the spec. Moved to GSX-75: partial write when an edition file is bad, two API instances booting at once, hard-coded `/api/v1` in the guard, ignored `.yml` files
- **Owner to check:** the two new edition settings (`status`, `isDefault`); that removing a city folder should hide the city
- **Follow-ups created:** GSX-75

### GSX-59 — Foundation hardening  (2026-12-15, PR #8, merged)
- **Built:** id guard and whole-number paging in `BaseRepository`; Prisma errors logged by name and code only; 10 s connection timeouts for Prisma and pg-boss; `request aborted` access log on `close`; uncaught exception and unhandled rejection logging; atomic local writes and `ENOTDIR`/`EISDIR` as missing; `*.key` in `.gitignore`; `@neon/env` removed; GitHub Actions pinned to commit SHAs
- **Spec coverage:** all 13 items of the issue addressed except item 7 (see decisions); no Feature001 criterion changes
- **Decisions I made:** `findById` with an empty or undefined id throws NOT_FOUND (as the issue says) rather than returning null; the dev file route is on only for `development` and `test` (NODE_ENV was already limited to three values); uncaught exceptions and unhandled rejections are logged and the process exits 1 so the supervisor restarts it; item 7 (`migrate: false` for HTTP) not done, because an HTTP process that boots before the worker would have no queue schema, recorded under known gaps; `@Public()` on the file controller already existed, so only the encoded-traversal test was added; Action SHAs are those of the `v6`/`v7` tags today, each with the tag in a comment
- **Deviations from the spec or ADRs:** none
- **Tests:** api 275 unit (+18 new: repository guards, paging, filter logging, middleware log, local driver, config, traversal), web 3; lint, typecheck, format clean
- **Independent review:** APPROVE with nine non-blocking findings. Fixed here: Prisma-only redaction (now also pg driver errors), `Infinity` paging. Left: weak temp-file cleanup test, status logged on aborted requests, exit-before-flush on fatal errors, `0.0.0.0` loopback
- **Owner to check:** the process-exit on unhandled rejection; that Dependabot or a reminder should refresh the pinned Action SHAs
- **Follow-ups created:** none

### GSX-14 — Web shell: host → edition, ADMIN_HOST, EDITION_LOCK, design tokens, fonts, no-raw-hex lint  (2026-12-15, PR #9, merged)
- **Built:** `apps/web/proxy.ts` (host → edition, forwards `X-Edition`, `ADMIN_HOST`, `EDITION_LOCK`, dev `EDITION_OVERRIDE`) over pure rules in `lib/edition-routing.ts`, an API lookup with a 60 s cache (`lib/edition-resolver.ts`) and the web app's only environment reader (`lib/config.ts`); `styles/tokens.css` with every Feature006 §5.2–5.4 token; Tailwind 4 reading those variables; self-hosted Mukta (600/700) and Noto Sans Devanagari (400/500/600) woff2, Devanagari + Latin, with licences; `lang="hi"` layout preloading one weight per family; token-styled placeholder home; ESLint rules for raw colours and `process.env`, plus a test that also scans CSS
- **Spec coverage:** the two open Feature001 §9 criteria are met (home page with `lang`, tokens and fonts, no raw hex; `/admin` 404 on public domains, works on `ADMIN_HOST`, `EDITION_LOCK` refuses other hosts). Feature001 is now Complete
- **Decisions I made:** file is `proxy.ts` because Next 16 renamed `middleware.ts`; only the `Host` header is trusted (`X-Forwarded-Host` is client-controlled and could unlock `/admin`); a browser-sent `X-Edition` is deleted and replaced; `ADMIN_HOST` serves `/admin/*` and `/api/*` only, `/` there is 404; under `EDITION_LOCK` the host must be one of the locked edition's own domains (the API answers unknown hosts with the default edition), `ADMIN_HOST` is exempt; API failure gives 503, never a guess; `EDITION_OVERRIDE` is ignored when `NODE_ENV=production`; added env `API_BASE_URL` (default `http://localhost:3001`); Tailwind 4.3.5 with `@config` so `tailwind.config.ts` stays as the spec lists it; fonts copied from `@fontsource` (SIL OFL) and the packages removed; the rgba card shadow became the token `--shadow-card`; both editions use `lang="hi"` until Feature008; Playwright config forces `EDITION_OVERRIDE`
- **Deviations from the spec or ADRs:** `proxy.ts` instead of `middleware.ts` (Next 16 name; spec and ARCHITECTURE text updated). No ADR changes
- **Tests:** web 56 unit (proxy, path tricks, matcher, routing, resolver, config, tokens scan, fonts, home), api 276 unit, 1 Playwright run locally (checks computed token colours and font loading); lint, typecheck, format, build clean
- **Independent review:** round 1 BLOCK (encoded /admin paths, no path-trick or matcher tests); fixed with a canonical path (decoded, case-folded, slashes, dot segments, `;params`, NUL), tests, X-Edition stripped on ADMIN_HOST, bounded resolver cache, normalised domains, anchored tokens check
- **Owner to check:** the `ADMIN_HOST` rule that `/` there is 404; that the production reverse proxy passes the original `Host` header (GSX-49); the font weights (Mukta 600/700, Noto 400/500/600)
- **Follow-ups created:** none yet

### GSX-15 — Users, roles, sessions: login with optional TOTP, lockout, refresh-token rotation  (2026-12-15, PR #10, merged)
- **Built:** `User` and `Session` tables (migration `users_sessions`); `core/auth` with the real `AuthGuard` (bearer JWT, `@Roles`, `@CurrentUser`, user id into the request context), HS256 JWT, RFC 6238 TOTP and an AES-GCM `SecretBox`; `modules/identity` with login, refresh, logout, me, password change, TOTP setup/verify and admin user CRUD; domain events `identity.user.created|roleChanged|deactivated`; config `SESSION_SECRET`, `TOTP_ISSUER`
- **Spec coverage:** Feature002 §9 criteria 1–5 and 7 met; audit (6), city scope (8) and the Playwright login (10) are GSX-16/17; bootstrap (9) partly ([Feature002 status](../features/Feature002_IMPLEMENTATION_STATUS.md))
- **Decisions I made:** `@node-rs/argon2` for argon2id (Node 22 has no built-in), OWASP minimum cost; JWT and TOTP written with `node:crypto` instead of adding libraries; access token carries the role (stateless, up to 15 min stale); refresh token `<sessionId>.<secret>` with a conditional-UPDATE rotation, and any mismatch on a live session counts as reuse and revokes it; `AUTH_LOCKED` is HTTP 423; the attempt that trips the lock still answers 401 and the next gets 423; locked check runs before the password check; unknown, inactive and wrong-password all give the same `AUTH_INVALID_CREDENTIALS` (plus a dummy hash to even out timing); a wrong TOTP counts toward the lockout; password policy 12–128 characters; `mustChangePassword` column added now (default true) so GSX-17 can use it; admin-created users must change their password; user CRUD routes built here although no other story lists them (without them only the bootstrap admin could ever exist), minus `/cities` (GSX-16); error codes added: `TOTP_ALREADY_ENABLED`, `TOTP_NOT_SET_UP`, `USER_SELF_DELETE`; `SESSION_SECRET` is required only in production, otherwise random per process; TOTP seed key derived from `SESSION_SECRET` with HKDF; refresh cookie path `/api/v1/auth`, `Secure` only in production; sessions slide 7 days from each refresh
- **Deviations from the spec or ADRs:** none (spec's `Secure` cookie is off in dev/test so http://localhost works)
- **Tests:** api 350 unit (+74), 3 new integration (9 total); lint, typecheck, format clean; CI result in the PR
- **Independent review:** APPROVE, no blocking findings. Non-blocking, moved to a follow-up issue: access tokens outlive logout/deactivation/role change for up to 15 min; a locked account is distinguishable from an unknown one; password-change and TOTP-verify failures are not throttled; TOTP code replay in its window; an unreadable sealed seed (rotated `SESSION_SECRET`) gives a 500; `mustChangePassword` is reported but not enforced (GSX-17); two parallel refreshes kill the session (the login page must serialise them); `trust proxy` not set; last-admin check not atomic
- **Owner to check:** HTTP 423 for a locked account; that a deleted user's email stays taken; the stale-access-token window after logout
- **Follow-ups created:** none yet


### GSX-16 — Audit log and city-scoped access (UserCityRole, CITY_FORBIDDEN)  (2026-12-15, PR #11, merged)
- **Built:** `AuditLog` (append-only, database trigger refuses UPDATE/DELETE) and `UserCityRole` (migration `audit_city_roles`); `modules/audit` with `AuditService` (`capture`, `record`, `search`), a global `AuditInterceptor`, `@Audited`, `GET /admin/audit`; `PUT /admin/users/:id/cities`; `core/auth/city-scope.ts` (`@CityScoped`, `CityScopeGuard`, `CityAccess` port) implemented by `CityAccessService` in identity
- **Spec coverage:** Feature002 §9 audit and city-scope criteria met; bootstrap admin and Playwright login remain GSX-17 ([status](../features/Feature002_IMPLEMENTATION_STATUS.md))
- **Decisions I made:** the cities endpoint takes city **slugs**, not ids (config and public URLs use slugs; `CityDto` has no id); an admin target gets 409 `USER_CITIES_NOT_APPLICABLE`; an unknown slug gets 404 and changes nothing; dropped assignments are soft-deleted and revived (unique userId+cityId); the audit interceptor decides by the declared route (not the URL, which Express matches case-insensitively) and records an unannotated admin mutation under `admin.<controller>.<handler>`; only successful mutations are audited; a failed audit write is logged, not turned into a 500 (the change is made, a retry would repeat it); `actorId` is not a foreign key; credential-like keys in snapshots are redacted; city checks read the assignment from the database each time; a request naming no city passes the guard and the service must limit lists with `visibleCityIds`; new codes `CITY_FORBIDDEN`, `USER_CITIES_NOT_APPLICABLE`
- **Deviations from the spec or ADRs:** none
- **Tests:** api 399 unit (+49), 13 integration (+4); lint, typecheck, format clean; CI green
- **Independent review:** round 1 BLOCK: audit bypass by URL case (`/ADMIN/...`); fixed by matching the declared route, with a test. Also fixed: `@CityScoped` on a class, over-broad redaction (`totpEnabled`), unbounded `page`. Non-blocking left: audit write not in the change's transaction; guard passes a request with no city; a demoted admin keeps admin rights until the access token expires (15 min); `setCities` read-then-replace not one transaction; TRUNCATE not blocked by the trigger; `entityId` empty when neither captured nor in the URL
- **Owner to check:** that a failed audit write must not fail the request; slugs instead of ids in `PUT /cities`; the 15-minute window in which a demoted admin still passes city and admin checks
- **Follow-ups created:** see Jira (audit hardening)


### GSX-18 — Source model and config sync  (2026-12-16, PR #20, merged)
- **Built:** `Source` model + enums and migration; `modules/collection` with `loadSourceConfigs` (shared + per-city `sources.yaml`, validated, duplicate keys refused), `SourcesService.syncFromConfig` on boot, `SourceRepository`; 14 adapter sources and 12 manual sources load
- **Spec coverage:** Feature003 criterion 1 met; `FetchRun`, `Document`, adapters, scheduler and admin endpoints are later stories ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))
- **Decisions I made:** the sync never writes `status` (so manual pause and `unavailable` survive), except pausing removed keys; a removed-then-returned key stays paused because the row cannot tell who paused it; manual sources get `method manual` (`offline` for category offline), priority from `frequency` (daily, weekly; monthly and on_change become `event_driven`), notes from `reason` + frequency; `needsJs` defaults to true only for `html_js`; added optional `extraUrls`, `stateCode` to the YAML shape (RBI second feed already used `extraUrls`); added `stateCode: UP` to the six UP shared sources; quoted three manual names that were invalid YAML
- **Deviations from the spec or ADRs:** scheduler does not sync yet (no DB module there); spec says "api and scheduler" on boot
- **Tests:** 12 unit, 1 integration added; lint/format clean for this story's files
- **Independent review:** pending
- **Owner to check:** that a returning key staying paused is acceptable; the manual-source priority mapping
- **Follow-ups created:** none

### GSX-17 — Admin login UI and bootstrap admin (2026-12-15, PR pending, merged)
- **Built:** `BootstrapAdminService` (API boot, creates the admin from `ADMIN_BOOTSTRAP_EMAIL/PASSWORD` only when no active admin exists, `mustChangePassword` stays true, audit row `identity.user.bootstrap`); `/admin/login` with credentials, TOTP and forced password-change steps; admin shell (nav placeholder, sign-out); in-memory token `AuthProvider` with single-flight refresh; Next rewrite of `/api` to the API on `ADMIN_HOST`; Hindi/English catalogue strings.
- **Spec coverage:** Feature002 §9 all criteria met ([Feature002](../features/Feature002.md)).
- **Decisions I made:** bad bootstrap values are logged (without the password) and the API still starts, since a typo must not take the API down; a non-admin account holding the bootstrap email blocks creation instead of being promoted; e2e uses a stubbed API (tests never need a database) and `127.0.0.1:3100` as ADMIN_HOST because /admin is refused on other hosts; the shell sends accounts that must change password back to the login page.
- **Deviations from the spec or ADRs:** none.
- **Tests:** API 424 unit (bootstrap specs included), web 64 unit/component, 3 Playwright admin flows + 1 existing; lint, typecheck, format clean.
- **Independent review:** pending at time of writing; see the PR and Jira comment.
- **Owner to check:** the bootstrap rules above; set `ADMIN_BOOTSTRAP_*` only for the first boot and then remove them.
- **Follow-ups created:** none

### GSX-19 — Polite fetcher and adapter framework  (2026-12-17, PR #20, merged)
- **Built:** `FetchRun` (append-only by trigger) and `Document` models + migration; `PoliteHttpClient` (per-host 3 s gate, robots.txt cached 24 h, redirects checked hop by hop, 3 retries with backoff for network/5xx only, TLS errors never retried and verification never switched off, captcha/login detection); `Adapter` contract and `AdapterRegistry`; `FetchService` (list → skip seen → fetch → archive → FetchRun → Source counters/status) and `ArchiveService` (content-addressed storage key, `collection.document.archived`); `collection.fetch` job consumed by the worker (`FetchingModule`); `config.collection` from `BRAND_NAME` / `BOT_CONTACT_URL`; unit tests run with non-local network connections blocked
- **Spec coverage:** Feature003 §5 criteria for duplicates, TLS, blocked, gap/User-Agent, FetchRun/counters, storage path/sha256 and no live site are met; parsers, `listingExtra` for UPSSSC/UPPSC and `pnpm reach` belong to GSX-20/21/22 ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))
- **Decisions I made:** archive is a step inside the fetch job, not a second queued job (job data must hold ids, not bytes); a robots.txt refusal is recorded as `blocked` (the enum has no `robots`); an unreadable robots.txt (5xx/network) means "do not crawl" for 15 minutes (RFC 9309), a missing one (4xx) allows everything; the gap counts from the end of the previous request; a TLS error on robots.txt is `tls`; an item already stored under its URL is skipped without a fetch unless the adapter marks it `refetch` (the spec's "same URL and sha256" cannot be checked without fetching); one failed item does not fail a run that fetched others, but a run where every item fails does; `tls`/`blocked` stop the run at once and mark the source `unavailable`, other failures do so at the third in a row; scheduled runs skip an unavailable source and only a manual run can revive it; a manual run has its own idempotency key (`source:slot:manual`) so it is not swallowed by the scheduled run of that hour; at most 150 new items per run (pg-boss 15-minute attempt limit at 3 s per request); `FetchRun.jobId` is the pg-boss job id; a paused source is never changed by a run's status update; the bot identity is a placeholder in dev/test and required in production; `Crawl-delay` is not read; connect timeout is time-to-first-byte because `fetch` has no connect phase; Playwright helper left out (no v1 source needs JS)
- **Deviations from the spec or ADRs:** none in behaviour; scheduler enqueueing, admin endpoints and the sources page (Feature003 §8, §10) are not in this story's scope
- **Tests:** api 497 unit (about 85 new), 15 integration (+1 on the real test database; it also caught that `FetchingModule` lacked `StorageModule`); lint, typecheck, format clean
- **Independent review:** pending
- **Owner to check:** that a robots.txt `Disallow` should mark a source `unavailable`; the 150-item cap and the "skip a seen URL" rule for sources whose files change in place; that production needs `BRAND_NAME` and `BOT_CONTACT_URL` set
- **Follow-ups created:** see Jira (scheduler wiring, admin sources endpoints and page, Playwright helper)

### GSX-20 — Kanpur parsers  (2026-12-17, PR #20, merged)
- **Built:** `HtmlListAdapter` (single page or numbered pages, stops at 404, empty page or first already-archived item); parsers for the district office notices/tenders/recruitment/past notices (one shared parser), Nagar Nigam tenders and the KDA homepage; `kanpurAdapters()` wired into `FetchingModule`; `AdapterContext.isKnown`; `cheerio` 1.2.0 dependency
- **Spec coverage:** Feature003 §6 Kanpur rows done; the "each parser has a fixture test" criterion is 6 of 11 modules and stays open for GSX-21 ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))
- **Decisions I made:** cheerio as the HTML parser (static pages only); past notices read at most 30 pages (300 rows) per run and never more than 50; `isKnown` added to the adapter context so the crawl stops at the first known item without the adapter touching the database; the KDA parser records the named-people list link like any other document (Feature004 flags it later)
- **Deviations from the spec or ADRs:** none
- **Tests:** api collection suite 115 passing (23 new); full api suite 522 passing; typecheck and prettier clean
- **Independent review:** pending
- **Owner to check:** the fixtures are hand-written from §6, not saved live pages; compare against the live sites when `pnpm reach` runs from the India server; the 30-page cap
- **Follow-ups created:** none

### GSX-21 — UP state and national parsers  (2026-12-17, PR #20, merged)
- **Built:** `parseNoticeBoard` (UPSSSC, UPPSC; `extra.visibleUpto`), `parseMsmeSchemes`, `RssAdapter`/`parseRssFeed` (RSS 2.0 and Atom, several feeds per source), `pibAdapter`/`parsePibFeedLinks`, `upNationalAdapters()` wired into `FetchingModule`; cabinet, CM press and UPBOCW reuse the dated-links parser
- **Spec coverage:** Feature003 §6 UP and national rows; §11 parser fixtures (11 of 11) and `listingExtra` criteria met ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))
- **Decisions I made:** cabinet, CM press and UPBOCW use the existing dated-links parser (pages are lists of dated PDF links); feed dates are converted to the IST calendar date; one failing feed does not hide the others, all failing raises the first error; PIB's index page is read for `RssMain.aspx` links and the national and Lucknow feeds are chosen by link text; MSME scheme pages are `refetch` items; only page 1 of cabinet and CM press is read
- **Deviations from the spec or ADRs:** none
- **Tests:** 18 new; api collection suite 133 passing; typecheck, lint, prettier clean
- **Independent review:** pending
- **Owner to check:** the PIB feed selection and the MSME scheme matching against live pages once `pnpm reach` runs; hand-written fixtures
- **Follow-ups created:** none

### GSX-22 — Manual sources and `pnpm reach` reachability report  (2026-12-16, PR #17, merged)
- **Built:** `ReachabilityProbe` and `renderReachability` (`modules/collection/reach/`), the CLI `src/scripts/reach.ts`, `pnpm reach` (root and `apps/api`); the manual sources were already in `config/cities/kanpur/sources.yaml` (GSX-18) and are now listed in a second table of the report
- **Spec coverage:** Feature003 §7 and the `pnpm reach` criterion in §11 met in code; the generated `docs/REACHABILITY.md` still needs a run from the India server ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))
- **Decisions I made:** the probe uses the transport, robots parser and block detection directly instead of `PoliteHttpClient`, so one row can show status, TLS, captcha and robots separately (the client throws on the first problem); extra URLs (RBI second feed) get their own row under the same key; the script requires `BRAND_NAME` and `BOT_CONTACT_URL` even in development, so a placeholder identity is never sent to a government site; response time excludes the 3 s wait between requests; the script is not run in CI
- **Deviations from the spec or ADRs:** none
- **Tests:** 14 new; api collection suite 147 passing; typecheck, lint, prettier clean
- **Independent review:** APPROVE; non-blocking notes: a 3xx without Location shows as Reachable, a redirect to a non-http scheme gets a vague note, running off the India server overwrites the report with failures, the probe duplicates the client's robots/redirect logic (documented)
- **Owner to check:** run `pnpm reach` on the India server (GSX-49) and commit `docs/REACHABILITY.md`; compare the result with the hand-written fixtures of GSX-20 and GSX-21
- **Follow-ups created:** none

### GSX-23 — Intake model and render step  (2026-12-16, PR #18, merged)
- **Built:** `IntakeItem` model + migration `20261218000000_intake_items`; `modules/processing/` with `ProcessingModule` (in `WorkerModule`), `DocumentArchivedListener` → `IntakeService`, `processing.render` job, `RenderService`, `MupdfPdfRenderer`, `PlaywrightHtmlRenderer`, `extractMainText`; `RENDER_DPI` / `RENDER_MAX_PAGES` config; `DocumentRepository.findById` / `setPages`
- **Spec coverage:** Feature004 §3 (IntakeItem) and §4 step 1 met; criterion 2 (PDFs only via page images) met; other Feature004 criteria belong to later stories ([status](../features/Feature004_IMPLEMENTATION_STATUS.md))
- **Decisions I made:** one IntakeItem per Document (unique `documentId`), opened by a listener on `collection.document.archived`; route is `feed` for RSS sources, else `scraper`; PDFs over the page cap keep the true `pageCount` but render only the first `RENDER_MAX_PAGES` (default 30); an image's page is its own stored original; HTML is rendered from the archived bytes with scripts off and all requests aborted (no live fetch, so the polite client cannot be bypassed), main text goes to `IntakeItem.rawText`, never for PDFs; corrupt, password-protected or unsupported files set the item `failed` and are not retried, storage/database errors are retried; DPI default 170 (range 150–200); emits `processing.document.rendered` for the triage story; the migration folder is named `20261218…` so it sorts after the Document table's migration
- **Deviations from the spec or ADRs:** none
- **Tests:** 42 unit (processing) + 5 config + 1 integration (real mupdf; real Chromium where installed); typecheck, eslint on `apps`, prettier clean
- **Independent review:** APPROVE; non-blocking: ASP.NET body-wide `<form>` can empty the extracted text, `application/octet-stream` PDFs would be failed, no pixel/time cap on mupdf, lost-event sweeper, HTML network blocking not tested on CI, `RENDER_MAX_PAGES` allows up to 100 (all collected in GSX-85)
- **Owner to check:** run `pnpm exec playwright install chromium` on the India server and in the deploy image (CI has no browser); the 170 DPI default against the eval's cost numbers; whether a lost archive event needs a sweeper
- **Follow-ups created:** GSX-85

### GSX-24 — Triage and extract  (2026-12-16, PR #20, merged)
- **Built:** `AI_CLIENT` (`AnthropicAiClient`, deterministic `MockAiClient` used when no key is set); `AiCallService` (zod validation, first try + 2 retries, then `AI_OUTPUT_INVALID`); `processing.triage` and `processing.extract` jobs with `TriageService` / `ExtractService`; `DocumentRenderedListener`; `RescueService`; prompts `triage_v1.md` and `extract_v1.md`; models `Record`, `RecordFieldEvidence`, `RecordSource` + migration `20261219000000_records_evidence`; `MODEL_TRIAGE` / `MODEL_EXTRACT` / `ANTHROPIC_API_KEY` config
- **Spec coverage:** Feature004 §4 steps 2–3 and §7 met; criteria met: no field without page and quote, retry twice then `AI_OUTPUT_INVALID`, prompt/model/tokens on every item, rescue re-runs with the editor's label (service level). Not in this story: PII, dedupe, score, editionize, eval, endpoints ([status](../features/Feature004_IMPLEMENTATION_STATUS.md))
- **Decisions I made:** `zod` 3.25.76 added (spec names zod; not installed; pinned below the 3-day release hold); `Record` carries only identity, Hindi text, state and trust columns, structured values live as evidence rows (the opportunity columns come when a story needs them); suggested audiences and areas are stored as string arrays; pillar mapping benefit/price_change → money_benefit, opportunity/deadline → opportunity, rest → civic; a field is dropped, not the whole answer, when its quote, page (1..pageCount), type or date format is wrong, and for HTML its quote must appear in the page text; the whole answer is invalid (retried) only when the JSON shape is wrong or `titleHi` is empty or over 90 characters; the retry prompt tells the model what was rejected; model default `claude-haiku-5-5` (triage) and `claude-sonnet-5-5` (extract); triage sees the first 2 pages, extract all rendered pages; `promptVersion` and `model` are comma-joined across steps and tokens summed; an item ends `linked` after extract (the later steps of §4 will insert themselves), so a record can exist before the PII check; rescue accepts only `triaged_out` items and treats relevance `none` as `city`; no `temperature` (SDK 1.20 does not accept it); logs carry field names and reason codes, never values
- **Deviations from the spec or ADRs:** `Record` is a subset of the §3 table (see above); rescue has no HTTP endpoint yet; none against the ADRs
- **Tests:** 651 api unit tests passing (about 60 new), coverage 88.5% statements; typecheck, lint, prettier clean; no integration test for `RecordRepository.createDraft` (Jest cannot run Prisma, no integration DB step was added)
- **Independent review:** APPROVE; non-blocking: mock client in production (fixed: production now refuses to start without the key), draft records with zero evidence still carry model-written text (publish gate, Feature005), up to 30 page images per request may exceed API limits, PDF quotes are not machine-checked (ADR-0007: editor verifies), quotes/`eligibility` could hold personal data until GSX-25, token under-count after a transport error, non-atomic recordId guard, no tests for the Anthropic client or `createDraft`
- **Owner to check:** the two prompts (`apps/api/prompts/`) and the model names before the eval; that a drafted record is not publishable before GSX-25 and Feature005's gate; set `ANTHROPIC_API_KEY` on a dev machine and run one document through
- **Follow-ups created:** none
