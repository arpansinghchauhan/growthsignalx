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
| **Object storage** (S3-compatible) | Archived originals, rendered page images, screenshots, uploads | S3 / MinIO in dev |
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

## 5a. Environments
- **dev:** docker-compose with postgres and minio; the Claude API is mocked unless a key is set.
- **prod:** a server in India (ADR-0008), docker-compose prod file, managed backups.

## 6. Living conventions
Implement.md Step 7 updates this section after every feature. It is the project's memory: reference files to copy, patterns, gotchas.

### Reference implementations
_(empty until Feature001 ships)_

### Patterns
_(empty)_

### Gotchas
- Many UP government PDFs use the legacy DevLys010 Hindi font; embedded text is garbage. Always read via page images (ADR-0005).
- UPSSSC/UPPSC notices disappear after their "visible upto" date; their fetch must run daily.
- Some official sites fail TLS (pensions, KESCO on 14 Dec 2026); treat them as unavailable, never disable verification (ADR-0004).
