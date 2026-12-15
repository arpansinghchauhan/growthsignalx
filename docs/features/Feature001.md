# Feature001 — Project Foundation

- **Status:** Complete (GSX-10, GSX-57, GSX-11, GSX-58, GSX-12, GSX-56, GSX-13, GSX-59 and GSX-14 done; see Feature001_IMPLEMENTATION_STATUS.md)
- **Last Updated:** 2026-12-15
- **Depends on:** nothing
- **Read first:** this file is the source of the tech stack, commands and repository structure for every later feature (see `docs/Implement.md` Step 1).

---

## 1. Product vision

**GrowthSignalX**: one system that collects and verifies official city information and publishes it as **two editions** (ADR-0010): **जानकार बनो (Jaankar Bano)**, Hindi-first for working people, and **GrowthSignal X**, English-first for residents, owners and businesses. Multi-city, **launching in Kanpur** (ADR-0009). It gives the latest updates, developments and schemes people can use. It is **not a news outlet**.

**What it covers:**
- **First, money, opportunities and benefits:** schemes to apply for, jobs and admissions, deadlines, fee and price changes, RBI and bank rules.
- **Then civic updates:** works, projects, land-use, utilities.

**How it works:**
- Every published item carries its **official source**.
- A human editor verifies every fact before it is published.
- One web app collects from official sources on a schedule, processes documents with AI, takes editors through review, and serves a public website.
- The public page for each update is the canonical reference that later channels (reels, WhatsApp, carousels; out of scope for v1) will link to.

**Brands (editions, ADR-0010):**
| | जानकार बनो (Jaankar Bano) | GrowthSignal X |
|---|---|---|
| Readers | Working people: labour, rural and urban Hindi speakers, lower and middle service class | Upper-middle class and wealthy residents, owners, businesses, property buyers |
| Language | Simple spoken Hindi first; English optional | Polished English first; Hindi optional |
| Leads with | Benefits, jobs, deadlines, ration, pension, labour board, camps, utility cuts | Land use, master plan, development authority plots, infrastructure, tenders, rates, tax |
| Domains | jaankarbano.com, jaankarbano.in | growthsignalx.com, growthsignalx.in |
| Tagline | "जानकार बनो — आपके शहर की हर योजना, हर मौका, बिना दलाल" | "Where your city is growing, from official records." |
| Launch | v1, mid-January 2027 | v1.5, about 6 weeks later |

- Facts and evidence are shared; each edition has its own copy, theme and navigation.
- Brands never contain a city: "जानकार बनो · कानपुर", "GrowthSignal X · Kanpur".
- Code reads names, domains, taglines and voice from `config/editions/<slug>.yaml`. Never hard-code a brand.
- Both footers carry "an XFoundry product". Neither site presents the other as a site for a different class.

**Cities (ADR-0009):**
- City is a first-class entity.
- Adding a city means adding `config/cities/<slug>/` and assigning an editor. No code changes.
- Visitors get their city from a saved preference or an IP-based suggestion, or choose it in the picker. They can follow several cities.

## 2. Non-negotiable rules (binding on every feature)

1. **Publish from official sources only.**
   - Source tiers: A = official document, B = official account, C = lead only, D = human confirmation.
   - Publishing needs a Tier A/B source (ADR-0003).
2. **Human verification.** Every required field must be verified against its evidence before approval (ADR-0003, ADR-0007).
3. **No personal data about private individuals on public pages:**
   - no names, phone numbers, addresses, or beneficiary, allottee or defaulter lists
   - aggregate facts are allowed ("3,826 allotments cancelled")
4. **No political content in v1.** Politicians' posts are Tier C leads at most; cite the department's order.
5. **No crime, accident or "breaking" event content.**
6. **Never promise eligibility.** Write "आप पात्र हो सकते हैं" ("you may be eligible"), never "आपको मिलेगा" ("you will get it").
7. **No price predictions or investment advice.**
8. **Polite collection** (ADR-0004):
   - identify the bot
   - ≥3 s between requests to the same host
   - respect robots.txt
   - never bypass a captcha or login
   - never disable TLS verification
9. **Corrections are public.**
10. **Election silence.** A global switch `ELECTION_SILENCE` blocks and hides records tagged `election`.

## 3. Tech stack (ADR-0001)

| Area | Choice |
|---|---|
| Language | TypeScript, `strict: true` |
| Package manager | pnpm workspaces |
| API / worker / scheduler | NestJS (one app, three entrypoints) |
| ORM / DB | Prisma, PostgreSQL 18 (ADR-0013) |
| Jobs | pg-boss (ADR-0006) |
| Validation | class-validator + class-transformer (API), zod (web forms) |
| Scraping | undici/fetch + node-html-parser (or cheerio); Playwright only for JavaScript-rendered sources |
| PDF rendering | mupdf (WASM) → PNG |
| AI | Anthropic TypeScript SDK; model names from config (`MODEL_TRIAGE`, `MODEL_EXTRACT`) |
| Object storage | `StorageService` with two drivers: `local` (a folder, dev and tests) and `s3` (S3-compatible, AWS SDK v3, prod); chosen by `STORAGE_DRIVER` |
| Frontend | Next.js (App Router), React, Tailwind CSS, server components for public pages |
| Auth hashing | argon2 |
| Tests | Jest + Supertest (api), Vitest + Testing Library (web), Playwright (e2e) |
| Lint / format | ESLint (typescript-eslint), Prettier |
| CI | GitHub Actions |
| Runtime | Node.js 22 for development; Node.js 24 LTS (CI, `engines`, server) before the production deploy, GSX-49 (ADR-0013) |

**Pinned versions:** fill this table during implementation with the exact versions installed.

| Package | Version |
|---|---|
| node | 22.20.0 |
| pnpm | 12.29.0 |
| @nestjs/core | 11.2.12 (ADR-0012) |
| prisma | 7.10.1 |
| next | 16.5.1 |
| pg-boss | 12.41.0 |
| playwright | 1.66.0 |
| mupdf | 1.28.6 |
| @anthropic-ai/sdk | 1.20.0 |

TypeScript is 5.9.3 (typescript-eslint and ts-jest do not support 7).

## 4. Commands (Implement.md uses these names)

| Name | Command |
|---|---|
| install | `pnpm install` |
| dev | `pnpm dev` (api, worker, scheduler and web; database from `DATABASE_URL`, no Docker needed, ADR-0011) |
| build | `pnpm build` |
| lint | `pnpm lint` |
| lint-fix | `pnpm lint:fix` |
| typecheck | `pnpm typecheck` |
| format | `pnpm format` |
| format-check | `pnpm format:check` |
| test | `pnpm test` |
| test-integration | `pnpm test:integration` |
| test-e2e | `pnpm test:e2e` |
| test-coverage | `pnpm test -- --coverage` |
| migrate | `pnpm --filter api prisma:migrate:dev --name <name>` |
| generate | `pnpm --filter api prisma:generate` |
| format-schema | `pnpm --filter api prisma:format` |
| seed | `pnpm --filter api seed` |
| eval | `pnpm eval` (Feature004) |
| reach | `pnpm reach` (Feature003) |

## 5. Repository structure

```
GrowthSignalX/
├── ENGINEERING_STANDARDS.md
├── README.md
├── .env.example
├── deploy/                       # production deployment files (added when we deploy, ADR-0008)
├── package.json                  # root scripts (section 4)
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── .github/workflows/ci.yml
├── config/                       # product configuration (ADR-0002, ADR-0009, ADR-0010)
│   ├── editions/
│   │   ├── jaankar-bano.yaml     # name, domains, language, theme, voice, content weights
│   │   └── growthsignalx.yaml    # same, plus banned words
│   ├── shared/
│   │   ├── sources.yaml          # state and national sources (UP Information Dept, UPSSSC, UPPSC, RBI, PIB…)
│   │   ├── scoring.yaml          # attention score weights (Feature004)
│   │   ├── required-fields.yaml  # publish gate field map (Feature004/005)
│   │   └── audiences.yaml        # audience chips (Feature004/006)
│   └── cities/
│       └── kanpur/
│           ├── city.yaml         # slug, names, state, centre lat/lng, status, promise line
│           ├── sources.yaml      # city sources (district, Nagar Nigam, KDA…)
│           ├── checklist.yaml    # editor morning checklist for this city
│           └── areas.seed.csv    # wards/zones/tehsils (seeded later)
├── apps/
│   ├── api/
│   │   ├── prisma/schema.prisma
│   │   ├── prisma/migrations/
│   │   ├── prompts/              # versioned prompt files (Feature004)
│   │   └── src/
│   │       ├── main.ts           # HTTP
│   │       ├── worker.ts         # job consumer
│   │       ├── scheduler.ts      # job producer (cron)
│   │       ├── app.module.ts
│   │       ├── core/
│   │       │   ├── config/       # typed config (only place reading process.env)
│   │       │   ├── logging/      # structured JSON logger
│   │       │   ├── context/      # request/job context (requestId, traceId, userId)
│   │       │   ├── database/     # PrismaService, BaseRepository (soft delete)
│   │       │   ├── exceptions/   # AppException + codes
│   │       │   ├── filters/      # global exception filter → envelope
│   │       │   ├── interceptors/ # response envelope, audit
│   │       │   ├── events/       # DomainEvent base, EventEmitter setup
│   │       │   ├── queue/        # pg-boss module and job base class
│   │       │   ├── storage/      # S3 client wrapper
│   │       │   ├── i18n/         # hi/en catalogues, Indian number/date formatter
│   │       │   ├── auth/         # guards, @Public, @Roles, @CurrentUser (Feature002 fills)
│   │       │   └── decorators/
│   │       ├── shared/
│   │       │   ├── dto/          # pagination, base DTOs
│   │       │   └── utils/        # hindi (NFC, slug transliteration), dates (IST)
│   │       └── modules/
│   │           ├── health/       # Feature001 (ping)
│   │           ├── identity/     # Feature002
│   │           ├── audit/        # Feature002
│   │           ├── collection/   # Feature003 (sources, fetch runs, documents, adapters)
│   │           ├── processing/   # Feature004 (intake, render, triage, extract, pii, dedupe, score)
│   │           ├── records/      # Feature004 (records, evidence, areas, audiences)
│   │           ├── review/       # Feature005 (review, publish gate, versions, corrections, checklist)
│   │           ├── cities/       # Feature001 (City model, config sync)
│           ├── editions/     # Feature001 (Edition model, config sync)
│           ├── public/       # Feature006 (public read API, tips)
│   │           └── monitoring/   # Feature007
│   │       test/                 # e2e (Supertest)
│   └── web/
│       ├── proxy.ts              # (Next 16 name for middleware.ts) resolves the edition from the host (ADR-0010)
│       ├── themes/               # jaankar (Feature006), signal (Feature008)
│       ├── app/(public)/[city]/  # Feature006/008 (city-scoped pages; components switch by edition)
│       ├── app/(public)/settings/ # Feature006 (cities, language, audiences)
│       ├── app/admin/            # Feature002 (login), Feature005 (review), Feature007 (health)
│       ├── components/{public,admin,ui}/
│       ├── lib/                  # api client, formatters
│       ├── i18n/{hi,en}.json
│       ├── styles/tokens.css     # the ONLY place raw colours live
│       ├── tailwind.config.ts    # theme reads CSS variables from tokens.css
│       ├── public/fonts/         # self-hosted Mukta + Noto Sans Devanagari
│       └── tests/                # Vitest + Playwright
├── eval/
│   ├── documents/                # eval docs (Feature004; PII-flagged ones by storage key only)
│   └── expected/                 # hand-labelled expected fields
├── scripts/
│   ├── reachability.ts           # Feature003
│   └── eval-extraction.ts        # Feature004
├── tests/fixtures/<source_key>/  # saved pages and PDFs per adapter (Feature003)
└── docs/
    ├── Implement.md  ARCHITECTURE.md  DATA_MODEL.md  API_SPEC.md  ROADMAP.md
    ├── ADR/  status/status.md
    └── features/Feature001..007.md (+ _IMPLEMENTATION_STATUS.md files)
```

## 6. What this feature builds

Feature001 is the platform skeleton, with no business modules.

1. **Workspace:** root `package.json` with every script in section 4, `pnpm-workspace.yaml`, `tsconfig.base.json`, ESLint and Prettier configs, `.editorconfig`, `.gitignore`.
2. **Local development without Docker (ADR-0011):** `DATABASE_URL` and `TEST_DATABASE_URL` point to a Postgres database (Neon free tier in dev); `STORAGE_DRIVER=local` with `STORAGE_LOCAL_DIR=.data/storage` (git-ignored). `pnpm db:migrate` applies migrations; tests reset only the test database. CI uses a Postgres service in GitHub Actions.
3. **apps/api core:**
   - **config:** typed, validated at boot; fail fast on a missing variable.
   - **logging:** JSON lines with timestamp, level, message, requestId, traceId, userId and jobName.
   - **context:** AsyncLocalStorage-backed `RequestContextService`; also used inside jobs.
   - **database:**
     - `PrismaService` with graceful shutdown
     - `BaseRepository<T>` with `findById`, `findByIdOrThrow`, `findMany` (paginated) and `softDelete`; all finders exclude `deletedAt`
   - **exceptions + filter:** `AppException(code, message, httpStatus, details?)`; the global filter maps every error to the envelope in `docs/API_SPEC.md`.
   - **interceptor:** the success envelope with `meta.requestId` and `meta.traceId`.
   - **events:** `DomainEvent` base (eventId, occurredAt, actorId, traceId) and the global EventEmitter.
   - **queue:** pg-boss module; `BaseJob` with name, retry policy, idempotency key and structured logging. `worker.ts` boots and registers handlers (none yet); `scheduler.ts` boots and reads schedules (none yet).
   - **storage:** put, get, signed URL and exists.
   - **i18n:**
     - `TranslationService` with `hi` (default) and `en` catalogues, fallback to `hi`, and a warning on missing keys in dev
     - `LocaleFormatter`: Indian grouping (`₹1,20,000`), dates in Hindi (`15 जनवरी 2027`), countdown (`6 दिन बाकी`, `आज आखिरी दिन`)
   - **shared utils:** NFC normalisation, Hindi→Latin slug transliteration, IST helpers.
   - **auth placeholders:** `@Public()` decorator, and a global guard that allows only `@Public()` routes until Feature002.
   - **health module:** `GET /api/v1/health`, public; returns DB and queue status (200 when all are ok, 503 when any is down).
   - **cities module:** the `City` model, synced on boot from `config/cities/*/city.yaml`.
     - Fields: slug (unique), nameHi, nameEn, stateCode, centreLat, centreLng, status (`live`/`coming_soon`), promiseLineHi, sortOrder, plus audit fields and soft delete.
     - `GET /api/v1/public/cities` (public).
     - A missing or invalid city.yaml fails boot with the file name.
   - **editions module:** the `Edition` model, synced on boot from `config/editions/*.yaml`.
     - Fields: slug (unique), name, nameLatin, domains string[], defaultLanguage, languages string[], theme, tagline, footerLine, parentLine, voice, contentTypeWeights json, bannedWords string[], status (`live`/`planned`), plus audit fields.
     - `GET /api/v1/public/editions/resolve?host=` (public) returns the edition for a host; unknown hosts get `DEFAULT_EDITION`.
     - `apps/web` `proxy.ts` (the Next 16 name for middleware) resolves the edition once per request and sends `X-Edition` to the API.
     - Requests on `ADMIN_HOST` serve only `/admin` (and its API calls); `/admin` on a public domain returns 404.
     - With `EDITION_LOCK` set, the app serves only that edition and returns 404 for any other host except `ADMIN_HOST`.
     - Public API endpoints reject requests without a valid `X-Edition` (`EDITION_REQUIRED`, 400).
   - OpenAPI at `/api/docs` (non-production).
4. **apps/web skeleton:**
   - Next.js app with `styles/tokens.css` (tokens listed in Feature006 §5.2)
   - Tailwind theme reading those CSS variables
   - self-hosted fonts
   - root layout with `lang="hi"`
   - a placeholder home page using the tokens
   - i18n setup with `hi.json` and `en.json`
5. **CI:** install → lint → typecheck → format-check → test (api + web) → build. No live external calls.
6. **README:** setup and run, in under 15 lines of commands.
7. **`.env.example`:**
   ```
   NODE_ENV, PORT, PUBLIC_BASE_URL, BRAND_NAME, BOT_CONTACT_URL,
   DATABASE_URL, S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY,
   ANTHROPIC_API_KEY, MODEL_TRIAGE, MODEL_EXTRACT,
   SESSION_SECRET, ADMIN_BOOTSTRAP_EMAIL, ADMIN_BOOTSTRAP_PASSWORD,
   ALERT_EMAIL_TO, SMTP_URL, ALERT_TELEGRAM_TOKEN, ALERT_TELEGRAM_CHAT_ID,
   ELECTION_SILENCE=false, TZ_DISPLAY=Asia/Kolkata, DEFAULT_CITY=kanpur, DEFAULT_EDITION= (empty: the edition file with `isDefault: true`), EDITION_OVERRIDE= (dev only), EDITION_LOCK= (optional, locks a deployment to one edition), ADMIN_HOST=ops.xfoundry.co.in, API_BASE_URL=http://localhost:3001 (web app only: where it asks the API for the edition)
   ```

## 7. Endpoints

| Method | Path | Auth | Min role | Description |
|---|---|---|---|---|
| GET | /api/v1/health | Public | — | Liveness plus DB and queue status; 200 when all are ok, 503 with the same body when any is down |
| GET | /api/v1/public/cities | Public | — | Cities with status (live / coming soon) and centre points; needs `X-Edition` |
| GET | /api/v1/public/editions/resolve?host= | Public | — | The edition of a host; unknown hosts get the default. No `X-Edition` needed |

## 8. Events
None.

## 9. Acceptance criteria
- [x] With only Node, pnpm and a `DATABASE_URL`, `pnpm install && pnpm db:migrate && pnpm dev` starts api, worker, scheduler and web locally with no errors; no Docker is required.
- [x] `StorageService` passes the same tests with the `local` driver and a mocked `s3` driver.
- [x] `GET /api/v1/health` returns the success envelope with `db: "ok"` and `queue: "ok"`; when either is down it returns the same body with status 503.
- [x] An unknown route returns the error envelope with code `NOT_FOUND`; a thrown `AppException` returns its code and status.
- [x] Every log line is JSON and includes the `requestId` of the request that produced it.
- [x] `BaseRepository` excludes soft-deleted rows in all finders (unit-tested with a fake model).
- [x] The app refuses to boot when a required environment variable is missing, and names the variable.
- [x] `LocaleFormatter` formats `120000` as `₹1,20,000`, `2027-01-15` as `15 जनवरी 2027`, and gives `6 दिन बाकी` and `आज आखिरी दिन` correctly (unit tests).
- [x] The slug transliteration produces stable ASCII slugs for Hindi titles (unit tests with 5 examples).
- [x] The web home page renders with `lang="hi"`, the token colours and the self-hosted fonts; there are no raw hex colours outside `tokens.css` (enforced by a lint rule or test).
- [x] CI is green on the first push: lint, typecheck, format-check, tests and build.
- [x] `/admin` on `jaankarbano.com` and `growthsignalx.com` returns 404 and works on `ADMIN_HOST`; with `EDITION_LOCK=growthsignalx`, `jaankarbano.com` is refused (tests).
- [x] Both edition files sync into Edition rows; `jaankarbano.com` resolves to jaankar-bano and `growthsignalx.com` to growthsignalx; an unknown host gets the default.
- [x] `config/cities/kanpur/city.yaml` syncs into one live City row; adding a second folder adds a second city with no code change (test with a fixture city).
- [x] The pinned versions table (section 3) is filled.

## 10. Tests required
- Unit tests: config validation, exception filter mapping, response interceptor, BaseRepository, LocaleFormatter, slug.
- E2E: health endpoint and the 404 envelope.
- Web: home page smoke test (Vitest), plus Playwright loading the home page.
